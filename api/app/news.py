"""News of the day: fresh headlines that match the learner's interests.

Sources (both free, no key):
- GDELT DOC 2.0 API (artlist mode), one English query per interest, mildly negative tone and worse
  filtered out so practice isn't about tragedies.
- Hacker News top stories, only for the "technology" interest.

We store headline + domain + link only. The tutor knows only the headline and is told not to invent
details, so no article text is ever copied. Topics are fetched lazily when someone asks for news and
at most every REFRESH; failures are remembered for a shorter time so a blocked source isn't hammered.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Callable, Iterable
from urllib.parse import urlparse

import httpx
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from .models import NewsFetch, NewsItem

log = logging.getLogger(__name__)

GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc"
HN_TOP = "https://hacker-news.firebaseio.com/v0/topstories.json"
HN_ITEM = "https://hacker-news.firebaseio.com/v0/item/{id}.json"

REFRESH = timedelta(hours=3)
RETRY_AFTER_FAILURE = timedelta(minutes=30)
MAX_AGE = timedelta(hours=48)
PER_TOPIC = 3
# GDELT answers 429 to more than one request every 5 s, and we fetch several topics in a row.
GDELT_GAP_S = 5.5
_gdelt_last = 0.0

# Keywords per interest id (catalog.INTERESTS). GDELT OR blocks can't nest; keep them flat.
QUERIES: dict[str, str] = {
    "technology": '(technology OR software OR "artificial intelligence" OR startup OR smartphone)',
    "business": '(company OR business OR CEO OR startup OR "small business")',
    "economy": '(economy OR inflation OR "interest rates" OR jobs OR trade)',
    "science": '(science OR scientists OR research OR space OR NASA)',
    "health": '(health OR medicine OR hospital OR nutrition OR fitness)',
    "sports": '(football OR soccer OR basketball OR baseball OR tennis OR olympics)',
    "culture": '(movie OR music OR series OR festival OR album OR museum)',
    "design": '(design OR architecture OR designer OR fashion)',
    "education": '(education OR school OR university OR students OR teachers)',
    "environment": '(climate OR environment OR energy OR renewable OR wildlife)',
    "politics": '(election OR government OR congress OR policy OR president)',
    "travel": '(travel OR tourism OR airline OR destination OR flights)',
}

Fetcher = Callable[[str], list[dict]]
_lock = threading.Lock()


def gdelt_query(topic: str) -> str:
    return f"{QUERIES[topic]} sourcelang:english tone>-2"


def fetch_gdelt(topic: str, client: httpx.Client | None = None) -> list[dict]:
    """Returns [{title, url, domain, published_at}] for one interest."""
    global _gdelt_last
    time.sleep(max(0.0, _gdelt_last + GDELT_GAP_S - time.monotonic()))
    _gdelt_last = time.monotonic()
    params = {
        "query": gdelt_query(topic),
        "mode": "artlist",
        "format": "json",
        "maxrecords": "30",
        "timespan": "1d",
        "sort": "hybridrel",
    }
    c = client or httpx.Client(timeout=15, headers={"User-Agent": "ingleis/0.1 (open-source English practice)"})
    r = c.get(GDELT_URL, params=params)
    r.raise_for_status()
    # GDELT answers an empty result with an empty body or "{}".
    data = r.json() if r.content.strip() else {}
    out = []
    for a in data.get("articles", []):
        try:
            published = datetime.strptime(a["seendate"], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
        except (KeyError, ValueError):
            continue
        out.append({"title": a.get("title", ""), "url": a.get("url", ""), "domain": a.get("domain", ""), "published_at": published})
    return out


# HN links that aren't news a learner can talk about: code repos and Show/Ask/Launch posts.
CODE_HOSTS = ("github.com", "gitlab.com", "codeberg.org", "sr.ht", "bitbucket.org", "huggingface.co")
HN_PREFIXES = ("show hn", "ask hn", "launch hn", "tell hn")


def is_hn_article(title: str, domain: str) -> bool:
    return not (domain.endswith(CODE_HOSTS) or title.lower().startswith(HN_PREFIXES))


def fetch_hn(_topic: str, client: httpx.Client | None = None, limit: int = 15) -> list[dict]:
    c = client or httpx.Client(timeout=10)
    ids = c.get(HN_TOP).json()[:limit]
    out = []
    for i in ids:
        it = c.get(HN_ITEM.format(id=i)).json() or {}
        url = it.get("url")
        domain = urlparse(url or "").netloc.removeprefix("www.")
        if it.get("type") != "story" or not url or not is_hn_article(it.get("title", ""), domain):
            continue
        out.append({
            "title": it.get("title", ""),
            "url": url,
            "domain": domain,
            "published_at": datetime.fromtimestamp(it.get("time", 0), tz=timezone.utc),
        })
    return out


_WS = re.compile(r"\s+")


def clean_title(t: str) -> str | None:
    """GDELT titles are scraped: drop a trailing " | Site" or " - Site", fix spacing, skip junk.
    None when the headline isn't usable."""
    t = _WS.sub(" ", (t or "").replace("<", "").replace(">", "")).strip()
    for sep in (" | ", " - ", " – ", " — "):
        head, _, tail = t.rpartition(sep)
        if head and len(tail) <= 40:
            t = head.strip()
    t = t.replace(" ' ", "'").replace(" , ", ", ").replace(" .", ".")
    if not (25 <= len(t) <= 160) or t.isupper():
        return None
    if sum(ch.isascii() for ch in t) < len(t) * 0.95:  # mis-tagged non-English pages
        return None
    return t


def _key(title: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", title.lower())[:60]


def select_items(raw: Iterable[dict], limit: int) -> list[dict]:
    seen: set[str] = set()
    out = []
    for a in raw:
        title = clean_title(a.get("title", ""))
        url = a.get("url") or ""
        if not title or not url.startswith("http"):
            continue
        k = _key(title)
        if k in seen:
            continue
        seen.add(k)
        out.append({**a, "title": title})
        if len(out) >= limit:
            break
    return out


def refresh_topic(db: Session, topic: str, fetchers: list[tuple[str, Fetcher]], now: datetime) -> None:
    ok = False
    for source, fetch in fetchers:
        try:
            items = select_items(fetch(topic), PER_TOPIC * 2)
        except Exception as e:  # network, JSON, rate limit: news is optional, never fail the request
            log.warning("news fetch failed: %s %s: %s", source, topic, e)
            continue
        ok = True
        for it in items:
            db.execute(
                insert(NewsItem)
                .values(source=source, topic=topic, title=it["title"], url=it["url"], domain=it["domain"][:255], published_at=it["published_at"])
                .on_conflict_do_nothing(index_elements=["url"])
            )
    db.merge(NewsFetch(topic=topic, fetched_at=now, ok=ok))
    db.commit()


def default_fetchers(topic: str) -> list[tuple[str, Fetcher]]:
    f: list[tuple[str, Fetcher]] = [("gdelt", fetch_gdelt)]
    if topic == "technology":
        f.append(("hn", fetch_hn))
    return f


def headlines_for(
    db: Session,
    interests: list[str],
    *,
    limit: int = 6,
    fetchers_for: Callable[[str], list[tuple[str, Fetcher]]] | None = None,
    now: datetime | None = None,
) -> list[NewsItem]:
    """Fresh headlines for these interests, refreshing stale topics first. Round-robin across topics
    so one busy topic doesn't fill the list."""
    now = now or datetime.now(timezone.utc)
    fetchers_for = fetchers_for or default_fetchers
    topics = [t for t in interests if t in QUERIES] or ["technology", "business"]
    with _lock:  # one fetch at a time: GDELT asks for gentle request rates
        for t in topics:
            f = db.get(NewsFetch, t)
            wait = REFRESH if (f and f.ok) else RETRY_AFTER_FAILURE
            if f is None or now - f.fetched_at > wait:
                refresh_topic(db, t, fetchers_for(t), now)
    per: dict[str, list[NewsItem]] = {}
    for t in topics:
        per[t] = list(
            db.scalars(
                select(NewsItem)
                .where(NewsItem.topic == t, NewsItem.published_at > now - MAX_AGE)
                .order_by(NewsItem.published_at.desc())
                .limit(PER_TOPIC)
            )
        )
    out: list[NewsItem] = []
    for i in range(PER_TOPIC):
        for t in topics:
            if i < len(per[t]):
                out.append(per[t][i])
    return out[:limit]

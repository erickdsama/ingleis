"""News of the day: fresh headlines that match the learner's interests.

Sources (both free, no key):
- GDELT DOC 2.0 API (artlist mode), one English query per interest, mildly negative tone and worse
  filtered out so practice isn't about tragedies.
- Hacker News top stories, only for the "technology" interest.
- RSS/Atom feeds each learner picks (feeds.py). They come first; the general news above can be
  turned off per learner.

We store headline + domain + link only. The tutor knows only the headline and is told not to invent
details, so no article text is ever copied. Topics are fetched lazily when someone asks for news and
at most every REFRESH; failures are remembered for a shorter time so a blocked source isn't hammered.
"""

from __future__ import annotations

import logging
import re
import threading
from datetime import datetime, timedelta, timezone
from concurrent.futures import ThreadPoolExecutor
from typing import Callable, Iterable
from urllib.parse import urlparse

import httpx
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from . import feeds as feeds_mod
from .models import NewsFetch, NewsItem

log = logging.getLogger(__name__)

GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc"
HN_TOP = "https://hacker-news.firebaseio.com/v0/topstories.json"
HN_ITEM = "https://hacker-news.firebaseio.com/v0/item/{id}.json"

REFRESH = timedelta(hours=3)
RETRY_AFTER_FAILURE = timedelta(minutes=30)
MAX_AGE = timedelta(hours=48)
# The learner chose these sources; a blog that posts weekly is still worth talking about.
FEED_MAX_AGE = timedelta(days=5)
PER_TOPIC = 3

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


def fetch_hn(_topic: str, client: httpx.Client | None = None, limit: int = 15) -> list[dict]:
    c = client or httpx.Client(timeout=10)
    ids = c.get(HN_TOP).json()[:limit]
    out = []
    for i in ids:
        it = c.get(HN_ITEM.format(id=i)).json() or {}
        url = it.get("url")
        if it.get("type") != "story" or not url:
            continue
        out.append({
            "title": it.get("title", ""),
            "url": url,
            "domain": urlparse(url).netloc.removeprefix("www."),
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


def clean_feed_title(t: str) -> str | None:
    """Feed titles are written by the site: keep them as they are (no suffix trimming), only skip
    unusable ones."""
    t = _WS.sub(" ", (t or "").replace("<", "").replace(">", "")).strip()
    if not (15 <= len(t) <= 200) or t.isupper():
        return None
    if sum(ch.isascii() for ch in t) < len(t) * 0.9:
        return None
    return t


def select_items(raw: Iterable[dict], limit: int, *, feed: bool = False) -> list[dict]:
    seen: set[str] = set()
    out = []
    for a in raw:
        title = (clean_feed_title if feed else clean_title)(a.get("title", ""))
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


def _fetch_topic(topic: str, fetchers: list[tuple[str, Fetcher]]) -> list[tuple[str, list[dict]]]:
    """Runs off the request's DB session (in a thread). Sources that fail are left out."""
    got = []
    for source, fetch in fetchers:
        try:
            got.append((source, select_items(fetch(topic), PER_TOPIC * 2, feed=source == "rss")))
        except Exception as e:  # network, XML, rate limit: news is optional, never fail the request
            log.warning("news fetch failed: %s %s: %s", source, topic, e)
    return got


def store_items(db: Session, topic: str, got: list[tuple[str, list[dict]]], now: datetime) -> None:
    for source, items in got:
        for it in items:
            db.execute(
                insert(NewsItem)
                .values(source=source, topic=topic, title=it["title"], url=it["url"], domain=(it["domain"] or "")[:255], published_at=it["published_at"])
                .on_conflict_do_nothing(index_elements=["url"])
            )
    db.merge(NewsFetch(topic=topic, fetched_at=now, ok=bool(got)))
    db.commit()


def refresh_topic(db: Session, topic: str, fetchers: list[tuple[str, Fetcher]], now: datetime) -> None:
    store_items(db, topic, _fetch_topic(topic, fetchers), now)


def default_fetchers(topic: str) -> list[tuple[str, Fetcher]]:
    f: list[tuple[str, Fetcher]] = [("gdelt", fetch_gdelt)]
    if topic == "technology":
        f.append(("hn", fetch_hn))
    return f


def _stale(db: Session, topic: str, now: datetime) -> bool:
    f = db.get(NewsFetch, topic)
    wait = REFRESH if (f and f.ok) else RETRY_AFTER_FAILURE
    return f is None or now - f.fetched_at > wait


def _round_robin(per: list[list[NewsItem]]) -> list[NewsItem]:
    out: list[NewsItem] = []
    for i in range(max((len(p) for p in per), default=0)):
        level = [p[i] for p in per if i < len(p)]
        out += sorted(level, key=lambda n: n.published_at, reverse=True)
    return out


def headlines_for(
    db: Session,
    interests: list[str],
    *,
    feeds: list[str] | None = None,
    general: bool = True,
    limit: int = 6,
    fetchers_for: Callable[[str], list[tuple[str, Fetcher]]] | None = None,
    feed_fetcher: Callable[[str], list[dict]] | None = None,
    now: datetime | None = None,
) -> list[NewsItem]:
    """Fresh headlines: first from the learner's own feeds, then general news for their interests
    (unless they turned it off and their feeds have something). Stale sources are refreshed first,
    feeds in parallel; round-robin so one busy source doesn't fill the list."""
    now = now or datetime.now(timezone.utc)
    fetchers_for = fetchers_for or default_fetchers
    feed_fetcher = feed_fetcher or feeds_mod.fetch_items
    feed_topics = {feeds_mod.topic_for(u): u for u in dict.fromkeys(feeds or [])}
    topics = [t for t in interests if t in QUERIES] or ["technology", "business"]

    def general_items() -> list[NewsItem]:
        per = [
            list(db.scalars(
                select(NewsItem)
                .where(NewsItem.topic == t, NewsItem.published_at > now - MAX_AGE)
                .order_by(NewsItem.published_at.desc())
                .limit(PER_TOPIC)
            ))
            for t in topics
        ]
        return _round_robin(per)

    def refresh(jobs: list[tuple[str, list[tuple[str, Fetcher]]]], general_topics: list[str]) -> None:
        if not jobs and not general_topics:
            return
        with ThreadPoolExecutor(max_workers=8) as pool:
            futures = [pool.submit(_fetch_topic, t, f) for t, f in jobs]
            # General topics stay sequential within one job (GDELT rate limits).
            gen = pool.submit(lambda: [(t, _fetch_topic(t, fetchers_for(t))) for t in general_topics])
            for (t, _), fut in zip(jobs, futures):
                store_items(db, t, fut.result(), now)
            for t, got in gen.result():
                store_items(db, t, got, now)

    def feed_items() -> list[NewsItem]:
        return _round_robin([
            list(db.scalars(
                select(NewsItem)
                .where(NewsItem.topic == t, NewsItem.published_at > now - FEED_MAX_AGE)
                .order_by(NewsItem.published_at.desc())
                .limit(PER_TOPIC)
            ))
            for t in feed_topics
        ])

    with _lock:  # one refresh at a time: GDELT asks for gentle request rates
        refresh(
            [(t, [("rss", lambda _t, u=u: feed_fetcher(u))]) for t, u in feed_topics.items() if _stale(db, t, now)],
            [t for t in topics if (general or not feed_topics) and _stale(db, t, now)],
        )
        mine = feed_items()
        if not general and feed_topics and not mine:  # their feeds have nothing: don't leave it empty
            refresh([], [t for t in topics if _stale(db, t, now)])
    out = mine + (general_items() if general or not mine else [])
    seen: set[str] = set()
    uniq = []
    for n in out:
        k = _key(n.title)
        if k not in seen:
            seen.add(k)
            uniq.append(n)
    return uniq[:limit]

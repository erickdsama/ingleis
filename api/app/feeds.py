"""RSS / Atom news sources each learner chooses.

Every learner starts with a few suggested feeds picked from their job and news topics (a software
developer gets Hacker News, GitHub and The Pragmatic Engineer; a nurse gets health and science). They
can remove those, add more suggestions, or paste any site or feed address. Headlines from their own
feeds come before the general news (GDELT), which they can also turn off.

Feeds are fetched on the server, so a pasted address is treated as untrusted: http(s) only, every
address the host resolves to must be public, redirects are checked the same way, bodies are capped and
XML with entity declarations is refused. We keep only headline, link and site, like the other sources.
"""

from __future__ import annotations

import hashlib
import html
import ipaddress
import re
import socket
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urljoin, urlparse

import httpx

MAX_FEEDS = 15
MAX_BYTES = 2_000_000
MAX_REDIRECTS = 3
TIMEOUT = 10
HEADERS = {
    "User-Agent": "ingleis/0.1 (open-source English practice; RSS reader)",
    "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8",
}
DEFAULTS = 3  # suggested feeds a learner starts with

# A small, hand-picked list of free English feeds with good headlines to talk about. `roles` are
# words matched against the learner's role (free text), `interests` are catalog.INTERESTS ids.
SUGGESTED: list[dict] = [
    # Software and tech
    {"url": "https://hnrss.org/frontpage?points=150", "title": "Hacker News (top)", "site": "news.ycombinator.com",
     "roles": ["develop", "engineer", "programmer", "software", "devops", "data", "qa", "tester"], "interests": ["technology"]},
    {"url": "https://github.blog/feed/", "title": "The GitHub Blog", "site": "github.blog",
     "roles": ["develop", "engineer", "programmer", "software", "devops"], "interests": []},
    {"url": "https://newsletter.pragmaticengineer.com/feed", "title": "The Pragmatic Engineer", "site": "pragmaticengineer.com",
     "roles": ["develop", "engineer", "programmer", "software", "manager", "lead", "cto"], "interests": []},
    {"url": "https://stackoverflow.blog/feed/", "title": "Stack Overflow Blog", "site": "stackoverflow.blog",
     "roles": ["develop", "engineer", "programmer", "software"], "interests": []},
    {"url": "https://feed.infoq.com/", "title": "InfoQ", "site": "infoq.com",
     "roles": ["develop", "engineer", "architect", "software", "devops"], "interests": []},
    {"url": "https://simonwillison.net/atom/everything/", "title": "Simon Willison (AI and dev tools)", "site": "simonwillison.net",
     "roles": ["develop", "engineer", "programmer", "software", "data"], "interests": []},
    {"url": "https://feeds.arstechnica.com/arstechnica/index", "title": "Ars Technica", "site": "arstechnica.com",
     "roles": [], "interests": ["technology", "science"]},
    {"url": "https://www.theverge.com/rss/index.xml", "title": "The Verge", "site": "theverge.com",
     "roles": [], "interests": ["technology", "culture"]},
    {"url": "https://techcrunch.com/feed/", "title": "TechCrunch", "site": "techcrunch.com",
     "roles": ["founder", "product"], "interests": ["technology", "business"]},
    # Design
    {"url": "https://www.smashingmagazine.com/feed/", "title": "Smashing Magazine", "site": "smashingmagazine.com",
     "roles": ["design", "frontend", "ux", "ui"], "interests": ["design"]},
    {"url": "https://www.dezeen.com/feed/", "title": "Dezeen", "site": "dezeen.com",
     "roles": ["architect", "design"], "interests": ["design"]},
    # Business, economy, general (NPR and BBC: clear, everyday English)
    {"url": "https://feeds.npr.org/1006/rss.xml", "title": "NPR Business", "site": "npr.org",
     "roles": ["sales", "market", "manager", "finance", "account"], "interests": ["business"]},
    {"url": "https://feeds.bbci.co.uk/news/business/rss.xml", "title": "BBC Business", "site": "bbc.co.uk",
     "roles": ["sales", "finance", "analyst"], "interests": ["business", "economy"]},
    {"url": "https://feeds.npr.org/1017/rss.xml", "title": "NPR Economy", "site": "npr.org",
     "roles": ["finance", "analyst", "account", "econom"], "interests": ["economy"]},
    {"url": "https://feeds.bbci.co.uk/news/technology/rss.xml", "title": "BBC Technology", "site": "bbc.co.uk",
     "roles": ["support"], "interests": ["technology"]},
    {"url": "https://feeds.npr.org/1007/rss.xml", "title": "NPR Science", "site": "npr.org",
     "roles": ["research", "scien", "teach"], "interests": ["science"]},
    {"url": "https://www.sciencedaily.com/rss/top/science.xml", "title": "ScienceDaily", "site": "sciencedaily.com",
     "roles": ["research", "scien"], "interests": ["science"]},
    {"url": "https://feeds.npr.org/1128/rss.xml", "title": "NPR Health", "site": "npr.org",
     "roles": ["nurse", "doctor", "health", "medic", "pharm", "therap"], "interests": ["health"]},
    {"url": "https://feeds.npr.org/1013/rss.xml", "title": "NPR Education", "site": "npr.org",
     "roles": ["teach", "professor", "tutor", "educat"], "interests": ["education"]},
    {"url": "https://feeds.npr.org/1167/rss.xml", "title": "NPR Climate", "site": "npr.org",
     "roles": ["environment", "energy"], "interests": ["environment"]},
    {"url": "https://feeds.npr.org/1008/rss.xml", "title": "NPR Arts & Life", "site": "npr.org",
     "roles": ["market", "content", "writer"], "interests": ["culture"]},
    {"url": "https://feeds.npr.org/1014/rss.xml", "title": "NPR Politics", "site": "npr.org",
     "roles": ["policy", "lawyer", "government"], "interests": ["politics"]},
    {"url": "https://www.espn.com/espn/rss/news", "title": "ESPN", "site": "espn.com",
     "roles": ["coach", "sport"], "interests": ["sports"]},
    {"url": "https://skift.com/feed/", "title": "Skift (travel industry)", "site": "skift.com",
     "roles": ["travel", "hotel", "tourism", "flight"], "interests": ["travel"]},
]


class FeedError(Exception):
    """Shown to the learner (in Spanish): why an address can't be used as a news source."""


def topic_for(url: str) -> str:
    """Key in news_items.topic / news_fetches.topic for one feed (fits the 40-char column)."""
    return "feed:" + hashlib.sha1(url.encode()).hexdigest()[:16]


def site_of(url: str) -> str:
    """The site a feed belongs to, for display (hnrss.org shows as news.ycombinator.com)."""
    for f in SUGGESTED:
        if f["url"] == url:
            return f["site"]
    return (urlparse(url).hostname or "").removeprefix("www.")


def suggested_for(role: str | None, interests: list[str]) -> list[dict]:
    """Suggestions ranked for this learner: role match first, then interest match (in the order the
    learner picked their topics), then the rest. Works for any job: unknown roles fall back to topics."""
    role_l = (role or "").lower()
    order = {t: i for i, t in enumerate(interests)}

    def score(i_f: tuple[int, dict]) -> tuple:
        i, f = i_f
        by_role = any(w in role_l for w in f["roles"])
        by_topic = min((order[t] for t in f["interests"] if t in order), default=99)
        return (not by_role, by_topic, i)

    ranked = sorted(enumerate(SUGGESTED), key=score)
    return [{k: f[k] for k in ("url", "title", "site")} for _, f in ranked]


def defaults_for(role: str | None, interests: list[str]) -> list[dict]:
    return [{"url": f["url"], "title": f["title"]} for f in suggested_for(role, interests)[:DEFAULTS]]


def feeds_of(profile) -> list[dict]:
    """The learner's feeds: what they chose, or the suggested defaults until they change anything."""
    if profile is None:
        return []
    if profile.news_feeds is not None:
        return list(profile.news_feeds)
    return defaults_for(profile.role, profile.interests or [])


# --- Fetching untrusted addresses -------------------------------------------------------------


def normalize_url(raw: str) -> str:
    raw = (raw or "").strip()
    if not raw:
        raise FeedError("Escribe una dirección.")
    if "://" not in raw:
        raw = "https://" + raw
    p = urlparse(raw)
    if p.scheme not in ("http", "https") or not p.hostname or len(raw) > 500:
        raise FeedError("Esa dirección no parece válida.")
    if p.username or p.password:
        raise FeedError("Esa dirección no parece válida.")
    return raw


def _check_public(url: str) -> None:
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise FeedError("Esa dirección no parece válida.")
    try:
        infos = socket.getaddrinfo(p.hostname, p.port or (443 if p.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except OSError:
        raise FeedError("No encontré ese sitio.") from None
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if not ip.is_global:
            raise FeedError("Solo se pueden usar sitios públicos de internet.")


def safe_get(url: str, client: httpx.Client | None = None) -> tuple[str, bytes]:
    """GET a public URL, following up to MAX_REDIRECTS redirects that also stay public.
    Returns (final_url, body)."""
    if client is None:
        with httpx.Client(timeout=TIMEOUT, follow_redirects=False, headers=HEADERS) as c:
            return safe_get(url, c)
    c = client
    for _ in range(MAX_REDIRECTS + 1):
        _check_public(url)
        with c.stream("GET", url) as r:
            if r.is_redirect:
                url = urljoin(url, r.headers.get("location", ""))
                continue
            if r.status_code >= 400:
                raise FeedError(f"El sitio respondió con error {r.status_code}.")
            body = bytearray()
            for chunk in r.iter_bytes():
                body += chunk
                if len(body) > MAX_BYTES:
                    raise FeedError("La página es demasiado grande para leerla como noticias.")
            return url, bytes(body)
    raise FeedError("El sitio redirige demasiadas veces.")


# --- Parsing ------------------------------------------------------------------------------------

_DISCOVER = re.compile(r"<link\b[^>]*>", re.I)
_ATTR = re.compile(r'(\w+)\s*=\s*["\']([^"\']*)["\']')


def discover(base_url: str, body: bytes) -> str | None:
    """The RSS/Atom address an HTML page advertises in <link rel="alternate">."""
    text = body[:300_000].decode("utf-8", "replace")
    for tag in _DISCOVER.findall(text):
        a = {k.lower(): v for k, v in _ATTR.findall(tag)}
        if "alternate" in a.get("rel", "").lower() and a.get("type", "").lower() in (
            "application/rss+xml", "application/atom+xml", "application/feed+json+xml"
        ) and a.get("href"):
            return urljoin(base_url, html.unescape(a["href"]))
    return None


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def _child(el: ET.Element, name: str) -> ET.Element | None:
    for c in el:
        if _local(c.tag) == name:
            return c
    return None


def _text(el: ET.Element | None) -> str:
    return "".join(el.itertext()).strip() if el is not None else ""


def _date(s: str) -> datetime | None:
    s = s.strip()
    if not s:
        return None
    try:
        d = parsedate_to_datetime(s)
    except (TypeError, ValueError, IndexError):
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _strip_html(s: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def parse_feed(body: bytes, now: datetime | None = None) -> tuple[str, list[dict]] | None:
    """(feed title, [{title, url, domain, published_at}]) or None when the body isn't RSS/Atom.
    Items without a date get `now`, so a feed's newest items still show."""
    now = now or datetime.now(timezone.utc)
    head = body[:2048].lower()
    if b"<!entity" in body[:65536].lower() or b"<!doctype html" in head or b"<html" in head:
        return None
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        return None
    kind = _local(root.tag)
    if kind not in ("rss", "feed", "rdf"):
        return None
    if kind == "rss":
        chan = _child(root, "channel")
        if chan is None:
            return None
        title, entries = _text(_child(chan, "title")), [c for c in chan if _local(c.tag) == "item"]
    elif kind == "rdf":
        chan = _child(root, "channel")
        title, entries = _text(_child(chan, "title")) if chan is not None else "", [c for c in root if _local(c.tag) == "item"]
    else:
        title, entries = _text(_child(root, "title")), [c for c in root if _local(c.tag) == "entry"]
    items = []
    for e in entries[:40]:
        link = ""
        if kind == "feed":
            for c in e:
                if _local(c.tag) == "link" and c.get("rel", "alternate") == "alternate" and c.get("href"):
                    link = c.get("href", "")
                    break
        else:
            link = _text(_child(e, "link"))
            if not link:
                g = _child(e, "guid")
                if g is not None and g.get("isPermaLink", "true") != "false":
                    link = _text(g)
        link = link.strip()
        published = None
        for name in ("pubdate", "published", "updated", "date"):
            published = _date(_text(_child(e, name)))
            if published:
                break
        items.append({
            "title": _strip_html(_text(_child(e, "title"))),
            "url": link,
            "domain": site_of(link),
            "published_at": min(published or now, now),
        })
    return _strip_html(title)[:120], items


def read(url: str, client: httpx.Client | None = None) -> tuple[str, str, list[dict]]:
    """(feed url, title, items) for an address the learner pasted: a feed, or a page that
    advertises one."""
    final, body = safe_get(url, client)
    parsed = parse_feed(body)
    if parsed is None:
        found = discover(final, body)
        if not found:
            raise FeedError("Esa página no tiene un feed RSS. Busca el enlace RSS del sitio y pégalo aquí.")
        final, body = safe_get(found, client)
        parsed = parse_feed(body)
        if parsed is None:
            raise FeedError("Encontré un feed pero no lo pude leer.")
    title, items = parsed
    if not items:
        raise FeedError("Ese feed no tiene noticias ahora.")
    return final, title or site_of(final), items


def fetch_items(url: str) -> list[dict]:
    """Items of a saved feed (for the news refresh)."""
    final, body = safe_get(url)
    parsed = parse_feed(body)
    if parsed is None:
        raise FeedError(f"not a feed: {final}")
    return parsed[1]

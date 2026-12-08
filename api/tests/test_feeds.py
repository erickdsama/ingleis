import socket
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app import feeds, news
from app.feeds import FeedError, discover, parse_feed, suggested_for

NOW = datetime.now(timezone.utc)

RSS = b"""<?xml version="1.0"?><rss version="2.0"><channel><title>Dev Blog</title>
<item><title>Postgres 18 - what is new for application developers</title><link>https://dev.example.com/pg18</link>
<pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate></item>
<item><title>No link here so it is skipped later</title></item>
</channel></rss>"""

ATOM = b"""<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Atom &amp; Co</title>
<entry><title type="html">Shipping &lt;b&gt;faster&lt;/b&gt; with small pull requests</title>
<link rel="alternate" href="https://atom.example.com/a"/><updated>2026-12-08T09:00:00Z</updated></entry></feed>"""

RDF = b"""<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/"
xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>RDF news</title></channel>
<item><title>An old style feed still has fine headlines</title><link>https://rdf.example.com/1</link><dc:date>2026-12-08T08:00:00Z</dc:date></item></rdf:RDF>"""


def test_parse_rss_atom_rdf():
    title, items = parse_feed(RSS, now=NOW)
    assert title == "Dev Blog"
    assert items[0]["title"] == "Postgres 18 - what is new for application developers"  # no suffix trimming
    assert items[0]["domain"] == "dev.example.com"
    assert items[0]["published_at"].year == 2026
    title, items = parse_feed(ATOM, now=NOW)
    assert title == "Atom & Co"
    assert items[0]["title"] == "Shipping faster with small pull requests"
    assert items[0]["url"] == "https://atom.example.com/a"
    title, items = parse_feed(RDF, now=NOW)
    assert items[0]["url"] == "https://rdf.example.com/1"


def test_parse_refuses_html_and_entities():
    assert parse_feed(b"<!doctype html><html><body>hi</body></html>") is None
    bomb = b'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaa">]><rss><channel><title>&a;</title></channel></rss>'
    assert parse_feed(bomb) is None
    assert parse_feed(b"not xml at all") is None


def test_discover_feed_link():
    page = b'<html><head><link rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml"></head></html>'
    assert discover("https://blog.example.com/post/1", page) == "https://blog.example.com/feed.xml"
    assert discover("https://x.com", b"<html></html>") is None


def test_suggestions_follow_role_and_topics():
    dev = suggested_for("Senior software developer", ["technology", "business"])
    assert dev[0]["site"] == "news.ycombinator.com"
    assert "github.blog" in {f["site"] for f in dev[:4]}
    nurse = suggested_for("nurse", ["health", "science"])
    assert nurse[0]["title"] == "NPR Health"
    # Any job works: unknown roles fall back to the learner's topics.
    chef = suggested_for("chef", ["travel", "culture"])
    assert chef[0]["site"] == "skift.com"
    assert len(chef) == len(feeds.SUGGESTED)


@pytest.mark.parametrize("url", ["http://127.0.0.1/x", "http://localhost:8010/v1", "http://169.254.169.254/latest", "http://10.0.0.5/", "http://[::1]/"])
def test_private_addresses_refused(url):
    with pytest.raises(FeedError):
        feeds.safe_get(url)


def test_redirect_to_private_refused(monkeypatch):
    real = socket.getaddrinfo

    def fake_dns(host, *a, **k):
        if host == "public.example.com":
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.215.14", 443))]
        return real(host, *a, **k)

    monkeypatch.setattr(socket, "getaddrinfo", fake_dns)
    client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(302, headers={"location": "http://127.0.0.1:5432/"})))
    with pytest.raises(FeedError):
        feeds.safe_get("https://public.example.com/feed", client)
    big = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b"x" * (feeds.MAX_BYTES + 10))))
    with pytest.raises(FeedError):
        feeds.safe_get("https://public.example.com/feed", big)


def test_normalize_url():
    assert feeds.normalize_url(" blog.example.com/feed ") == "https://blog.example.com/feed"
    for bad in ("", "ftp://x.com/f", "https://user:pw@x.com/f"):
        with pytest.raises(FeedError):
            feeds.normalize_url(bad)


# --- API --------------------------------------------------------------------------------------


def _item(title, url, hours=1):
    return {"title": title, "url": url, "domain": "ex.com", "published_at": NOW - timedelta(hours=hours)}


@pytest.fixture
def offline(monkeypatch):
    """General news has one item per topic; each feed has one item named after its address."""
    fetched: list[str] = []

    def gdelt(topic):
        return [_item(f"General {topic} headline from a wire service today", f"https://wire.com/{topic}")]

    def feed(url):
        fetched.append(url)
        return [_item(f"Feed story from {feeds.site_of(url)} about something useful", url + "#1", hours=30)]

    monkeypatch.setattr(news, "default_fetchers", lambda t: [("gdelt", gdelt)])
    monkeypatch.setattr(news.feeds_mod, "fetch_items", feed)
    return fetched


def test_sources_defaults_add_remove(api, auth, offline, monkeypatch):
    api.patch("/v1/profile", json={"role": "software developer", "interests": ["technology"]}, headers=auth)
    s = api.get("/v1/news/sources", headers=auth).json()
    assert s["custom"] is False and s["general"] is True
    assert [f["site"] for f in s["feeds"]][0] == "news.ycombinator.com"
    assert len(s["feeds"]) == feeds.DEFAULTS
    assert not {f["url"] for f in s["feeds"]} & {f["url"] for f in s["suggested"]}

    # Feeds come before general news.
    items = api.get("/v1/news", headers=auth).json()
    assert items[0]["source"] == "rss" and items[0]["title"].startswith("Feed story")
    assert any(i["source"] == "gdelt" for i in items)

    # Remove one default: the list becomes the learner's own.
    hn = s["feeds"][0]["url"]
    s = api.request("DELETE", "/v1/news/sources", params={"url": hn}, headers=auth).json()
    assert s["custom"] is True and hn not in {f["url"] for f in s["feeds"]}
    assert hn in {f["url"] for f in s["suggested"]}

    # Add a pasted address: it's read first.
    monkeypatch.setattr(feeds, "read", lambda url: ("https://my.blog/rss", "My blog", [_item("My own blog post about clean code", "https://my.blog/p1")]))
    s = api.post("/v1/news/sources", json={"url": "my.blog"}, headers=auth).json()
    assert s["feeds"][-1] == {"url": "https://my.blog/rss", "title": "My blog", "site": "my.blog"}

    # General news off: only feeds.
    s = api.patch("/v1/news/sources", json={"general": False}, headers=auth).json()
    assert s["general"] is False
    items = api.get("/v1/news", headers=auth).json()
    assert items and all(i["source"] == "rss" for i in items)
    assert "My own blog post about clean code" in {i["title"] for i in items}


def test_bad_feed_message(api, auth, monkeypatch):
    def nope(url):
        raise FeedError("Esa página no tiene un feed RSS.")

    monkeypatch.setattr(feeds, "read", nope)
    r = api.post("/v1/news/sources", json={"url": "https://example.com"}, headers=auth)
    assert r.status_code == 422
    assert "feed RSS" in r.text


def test_general_off_but_feeds_empty_falls_back(api, auth, monkeypatch):
    monkeypatch.setattr(news, "default_fetchers", lambda t: [("gdelt", lambda _t: [_item("General news still shows when feeds have nothing", "https://wire.com/x")])])
    monkeypatch.setattr(news.feeds_mod, "fetch_items", lambda url: [])
    api.patch("/v1/news/sources", json={"general": False}, headers=auth)
    items = api.get("/v1/news", headers=auth).json()
    assert [i["source"] for i in items] == ["gdelt"]


def test_max_feeds(api, auth, offline):
    for f in feeds.SUGGESTED[: feeds.MAX_FEEDS]:
        api.post("/v1/news/sources", json={"url": f["url"]}, headers=auth)
    r = api.post("/v1/news/sources", json={"url": feeds.SUGGESTED[feeds.MAX_FEEDS]["url"]}, headers=auth)
    assert r.status_code == 422


def test_news_session_uses_feed_headline(api, auth, offline):
    api.patch("/v1/profile", json={"role": "nurse", "interests": ["health"]}, headers=auth)
    s = api.post("/v1/sessions", json={"mode": "news"}, headers=auth).json()
    assert s["mode"] == "news"
    assert s["plan"]["headline"].startswith("Feed story from")

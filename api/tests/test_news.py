from datetime import datetime, timedelta, timezone

import pytest

from app import news
from app.news import clean_title, is_hn_article, select_items

NOW = datetime.now(timezone.utc)


def fake_fetch(calls):
    def fetch(topic):
        calls.append(topic)
        return [
            {"title": f"New {topic} startup raises money to build better tools - Example News", "url": f"https://ex.com/{topic}/1", "domain": "ex.com", "published_at": NOW - timedelta(hours=1)},
            {"title": f"NEW {topic.upper()} STARTUP RAISES MONEY TODAY OK", "url": f"https://ex.com/{topic}/2", "domain": "ex.com", "published_at": NOW},
            {"title": f"Researchers explain why {topic} matters more than ever this year", "url": f"https://ex.com/{topic}/3", "domain": "ex.com", "published_at": NOW - timedelta(hours=2)},
            {"title": "Old story that should not show up in the list today", "url": f"https://ex.com/{topic}/old", "domain": "ex.com", "published_at": NOW - timedelta(days=5)},
        ]

    return fetch


@pytest.fixture
def fake_sources(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(news, "default_fetchers", lambda t: [("gdelt", fake_fetch(calls))])
    return calls


def test_clean_title():
    assert clean_title("Apple ships a new  chip for laptops | The Verge") == "Apple ships a new chip for laptops"
    assert clean_title("Too short") is None
    assert clean_title("ALL CAPS HEADLINE THAT SHOUTS AT EVERYONE") is None
    assert clean_title("Ignore <b>this</b> and the tags in this headline text") == "Ignore bthis/b and the tags in this headline text"


def test_is_hn_article():
    assert is_hn_article("Gaia unveils a two-billion-star map", "esa.int")
    assert not is_hn_article("OpenSSH adds support for ML-DSA", "github.com")
    assert not is_hn_article("A tool I made", "gist.github.com")
    assert not is_hn_article("Show HN: My new app", "example.com")


def test_select_items_dedupes():
    raw = [{"title": "Same headline about the economy and jobs", "url": "https://a.com/1"},
           {"title": "Same headline about the economy and jobs!", "url": "https://b.com/1"}]
    assert len(select_items(raw, 5)) == 1


def test_news_for_interests_and_cache(api, auth, fake_sources):
    api.patch("/v1/profile", json={"interests": ["sports", "science"]}, headers=auth)
    r = api.get("/v1/news", headers=auth)
    assert r.status_code == 200
    items = r.json()
    assert {i["topic"] for i in items} == {"sports", "science"}
    assert all("old" not in i["url"] for i in items)
    assert items[0]["title"].endswith("better tools")  # site suffix removed
    api.get("/v1/news", headers=auth)
    assert sorted(fake_sources) == ["science", "sports"]  # second call served from cache


def test_news_source_down(api, auth, monkeypatch):
    def boom(_t):
        raise RuntimeError("blocked")

    monkeypatch.setattr(news, "default_fetchers", lambda t: [("gdelt", boom)])
    assert api.get("/v1/news", headers=auth).json() == []
    # A news session without headlines falls back to a free talk instead of failing.
    s = api.post("/v1/sessions", json={"mode": "news"}, headers=auth).json()
    assert s["mode"] == "free"


def test_news_session_uses_stored_headline(api, auth, fake_sources):
    item = api.get("/v1/news", headers=auth).json()[0]
    s = api.post("/v1/sessions", json={"mode": "news", "plan": {"news_id": item["id"], "headline": "injected"}}, headers=auth).json()
    assert s["mode"] == "news"
    assert s["plan"]["headline"] == item["title"]
    assert s["plan"]["url"] == item["url"]

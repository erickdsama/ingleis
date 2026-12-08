import uuid
from datetime import datetime, timezone

from fastapi import APIRouter
from pydantic import BaseModel, Field

from .. import feeds
from ..deps import DB, CurrentUser, api_error
from ..models import NewsItem, Profile
from ..news import headlines_for, select_items, store_items

router = APIRouter(tags=["news"])


class NewsOut(BaseModel):
    id: uuid.UUID
    topic: str
    title: str
    url: str
    domain: str
    source: str
    published_at: datetime


def headlines_for_profile(db, profile: Profile | None, *, limit: int = 6) -> list[NewsItem]:
    """The learner's feeds first, then general news for their topics (if they keep it on)."""
    return headlines_for(
        db,
        profile.interests if profile else [],
        feeds=[f["url"] for f in feeds.feeds_of(profile)],
        general=profile.news_general if profile else True,
        limit=limit,
    )


@router.get("/news", response_model=list[NewsOut])
def news(user: CurrentUser, db: DB):
    """Today's headlines from the learner's sources (Perfil > Fuentes de noticias)."""
    profile = db.get(Profile, user.id)
    return [NewsOut.model_validate(n, from_attributes=True) for n in headlines_for_profile(db, profile)]


# --- Sources -------------------------------------------------------------------------------------


class FeedOut(BaseModel):
    url: str
    title: str
    site: str


class SourcesOut(BaseModel):
    general: bool
    # False while the learner still has the suggested defaults (they never changed the list).
    custom: bool
    max_feeds: int = feeds.MAX_FEEDS
    feeds: list[FeedOut]
    suggested: list[FeedOut]


class SourceIn(BaseModel):
    url: str = Field(min_length=3, max_length=500)


class SourcesPatch(BaseModel):
    general: bool


def _profile(db, user) -> Profile:
    p = db.get(Profile, user.id)
    if p is None:
        p = Profile(user_id=user.id, interests=[])
        db.add(p)
        db.flush()
    return p


def _sources(p: Profile) -> SourcesOut:
    mine = feeds.feeds_of(p)
    have = {f["url"] for f in mine}
    return SourcesOut(
        general=p.news_general,
        custom=p.news_feeds is not None,
        feeds=[FeedOut(url=f["url"], title=f["title"], site=feeds.site_of(f["url"])) for f in mine],
        suggested=[FeedOut(**s) for s in feeds.suggested_for(p.role, p.interests or []) if s["url"] not in have],
    )


@router.get("/news/sources", response_model=SourcesOut)
def get_sources(user: CurrentUser, db: DB):
    p = _profile(db, user)
    db.commit()
    return _sources(p)


@router.post("/news/sources", response_model=SourcesOut)
def add_source(body: SourceIn, user: CurrentUser, db: DB):
    """Adds a feed. A suggested one is added as is; any other address is read first (it can be a
    page that links its feed) so the learner knows right away whether it works."""
    p = _profile(db, user)
    mine = feeds.feeds_of(p)
    if len(mine) >= feeds.MAX_FEEDS:
        raise api_error(422, "too_many_feeds", f"Puedes tener hasta {feeds.MAX_FEEDS} fuentes. Quita una primero.")
    known = {s["url"]: s for s in feeds.SUGGESTED}
    if body.url in known:
        url, title = body.url, known[body.url]["title"]
    else:
        try:
            url, title, items = feeds.read(feeds.normalize_url(body.url))
        except feeds.FeedError as e:
            raise api_error(422, "bad_feed", str(e))
        except Exception:
            raise api_error(422, "bad_feed", "No pude abrir esa dirección. Revisa que esté bien escrita.")
        # Keep what we just read so the headlines show up without fetching again.
        store_items(db, feeds.topic_for(url), [("rss", select_items(items, 6, feed=True))], datetime.now(timezone.utc))
    if url not in {f["url"] for f in mine}:
        mine.append({"url": url, "title": title})
    p.news_feeds = mine
    db.commit()
    return _sources(p)


@router.delete("/news/sources", response_model=SourcesOut)
def remove_source(url: str, user: CurrentUser, db: DB):
    p = _profile(db, user)
    p.news_feeds = [f for f in feeds.feeds_of(p) if f["url"] != url]
    db.commit()
    return _sources(p)


@router.patch("/news/sources", response_model=SourcesOut)
def patch_sources(body: SourcesPatch, user: CurrentUser, db: DB):
    p = _profile(db, user)
    p.news_general = body.general
    db.commit()
    return _sources(p)


def news_plan(db, profile: Profile | None, interests: list[str], news_id: str | None) -> dict | None:
    """The plan for a news session, built only from our own stored headline (never from client text)."""
    item = None
    if news_id:
        try:
            item = db.get(NewsItem, uuid.UUID(str(news_id)))
        except ValueError:
            item = None
    if item is None:
        picks = headlines_for_profile(db, profile, limit=1) if profile else headlines_for(db, interests, limit=1)
        item = picks[0] if picks else None
    if item is None:
        return None
    return {
        "title": item.title if len(item.title) <= 70 else item.title[:67].rstrip() + "…",
        "news_id": str(item.id),
        "headline": item.title,
        "domain": item.domain,
        "url": item.url,
        "topic": item.topic,
    }

import uuid
from datetime import datetime

from pydantic import BaseModel

from fastapi import APIRouter

from ..deps import DB, CurrentUser
from ..models import NewsItem, Profile
from ..news import headlines_for

router = APIRouter(tags=["news"])


class NewsOut(BaseModel):
    id: uuid.UUID
    topic: str
    title: str
    url: str
    domain: str
    source: str
    published_at: datetime


@router.get("/news", response_model=list[NewsOut])
def news(user: CurrentUser, db: DB):
    """Today's headlines for the learner's interests (Profile > "Your news topics")."""
    profile = db.get(Profile, user.id)
    return [NewsOut.model_validate(n, from_attributes=True) for n in headlines_for(db, profile.interests if profile else [])]


def news_plan(db, user, interests: list[str], news_id: str | None) -> dict | None:
    """The plan for a news session, built only from our own stored headline (never from client text)."""
    item = None
    if news_id:
        try:
            item = db.get(NewsItem, uuid.UUID(str(news_id)))
        except ValueError:
            item = None
    if item is None:
        picks = headlines_for(db, interests, limit=1)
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

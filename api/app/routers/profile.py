from fastapi import APIRouter

from .. import catalog, planner
from ..deps import DB, CurrentUser
from ..models import Profile, User, utcnow
from ..schemas import ProfileIn, ProfileOut, TodayOut

router = APIRouter(tags=["profile"])


def _profile(db, user: User) -> Profile:
    p = db.get(Profile, user.id)
    if p is None:  # accounts created before profiles existed
        p = Profile(user_id=user.id, interests=[])
        db.add(p)
        db.flush()
    return p


def _out(p: Profile) -> ProfileOut:
    return ProfileOut.model_validate(p, from_attributes=True).model_copy(update={"onboarded": p.onboarded_at is not None})


@router.get("/onboarding/options")
def onboarding_options():
    return catalog.options()


@router.get("/profile", response_model=ProfileOut)
def get_profile(user: CurrentUser, db: DB):
    p = _profile(db, user)
    db.commit()
    return _out(p)


@router.patch("/profile", response_model=ProfileOut)
def update_profile(body: ProfileIn, user: CurrentUser, db: DB):
    p = _profile(db, user)
    for field, value in body.model_dump(exclude_unset=True, exclude={"finish_onboarding"}).items():
        setattr(p, field, value)
    if body.goal and body.goal != "other":
        p.goal_detail = None
    if body.finish_onboarding and p.onboarded_at is None:
        p.onboarded_at = utcnow()
    db.commit()
    return _out(p)


@router.get("/today", response_model=TodayOut)
def today(user: CurrentUser, db: DB):
    from .. import personal

    p = _profile(db, user)
    db.commit()
    personal.maybe_request(db, user)
    out = planner.today(db, p)
    db.commit()  # the study plan may have opened a week
    return out


@router.get("/situations")
def situations(user: CurrentUser, db: DB):
    """Work situations to pick from, worded for the learner's role."""
    from ..scenarios import SITUATIONS

    from .. import personal

    role = _profile(db, user).role or "professional"
    db.commit()
    queued = personal.maybe_request(db, user)
    mine = personal.fresh(db, user)
    return {
        "role": role,
        # Written by Claude for this learner; empty until the first batch arrives.
        "personal": [{"id": f"personal:{p.id}", "title": p.title, "who": p.who_es, "minutes": p.minutes} for p in mine],
        "writing": not mine and (queued or personal.pending(db, user)),
        "items": [{"id": s["id"], "title": s["title"], "who": s["who_es"], "minutes": s["minutes"]} for s in SITUATIONS],
    }


@router.get("/setup")
def setup(user: CurrentUser):
    """Which keys the server has, without revealing them. Keys live in the server's .env: this is
    a self-hosted app, so they never pass through the browser."""
    from .. import voice
    from ..config import get_settings

    s = get_settings()
    active = voice.choose(s)
    return {
        "keys": [
            {"id": "openai", "name": "OpenAI", "env": "OPENAI_API_KEY", "use": "Voz de tu compañero (GPT-Live)", "ok": bool(s.openai_api_key)},
            {"id": "gemini", "name": "Google Gemini", "env": "GEMINI_API_KEY", "use": "Voz alternativa, más barata", "ok": bool(s.gemini_api_key)},
            {"id": "anthropic", "name": "Anthropic", "env": "ANTHROPIC_API_KEY", "use": "Tus correcciones después de cada sesión", "ok": bool(s.anthropic_api_key)},
        ],
        "voice": {"id": active.id, "label": active.label},
        "monthly_budget_usd": s.monthly_budget_usd,
    }

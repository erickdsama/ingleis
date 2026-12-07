from fastapi import APIRouter

from .. import catalog, i18n, planner, study_plan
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


def _sync_language(db, p: Profile) -> str | None:
    """Applies the language mode and returns the measured level. Auto only ever moves es -> en."""
    measured = study_plan.measured_level(db, p.user_id)
    if p.ui_language_mode in ("es", "en"):
        p.ui_language = p.ui_language_mode
    elif p.ui_language != "en" and measured and study_plan.level_at_least(measured, i18n.ENGLISH_FROM):
        p.ui_language = "en"
    return measured


def _out(db, p: Profile) -> ProfileOut:
    measured = _sync_language(db, p)
    return ProfileOut.model_validate(p, from_attributes=True).model_copy(
        update={"onboarded": p.onboarded_at is not None, "measured_level": measured, "english_from": i18n.ENGLISH_FROM}
    )


@router.get("/onboarding/options")
def onboarding_options():
    return catalog.options()


@router.get("/profile", response_model=ProfileOut)
def get_profile(user: CurrentUser, db: DB):
    p = _profile(db, user)
    out = _out(db, p)
    db.commit()
    return out


@router.patch("/profile", response_model=ProfileOut)
def update_profile(body: ProfileIn, user: CurrentUser, db: DB):
    p = _profile(db, user)
    for field, value in body.model_dump(exclude_unset=True, exclude={"finish_onboarding"}).items():
        setattr(p, field, value)
    if body.goal and body.goal != "other":
        p.goal_detail = None
    if body.finish_onboarding and p.onboarded_at is None:
        p.onboarded_at = utcnow()
    if body.ui_language_mode == "auto":
        p.ui_language = "es"  # back to auto: the measured level decides again
    out = _out(db, p)
    db.commit()
    return out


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
        "items": [{"id": s["id"], "title": s["title"], "who": s["who_en"] if i18n.current() == "en" else s["who_es"], "minutes": s["minutes"]} for s in SITUATIONS],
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
            {"id": "openai", "name": "OpenAI", "env": "OPENAI_API_KEY", "use": i18n.tr("Voz de tu compañero (GPT-Live)", "Your partner's voice (GPT-Live)"), "ok": bool(s.openai_api_key)},
            {"id": "gemini", "name": "Google Gemini", "env": "GEMINI_API_KEY", "use": i18n.tr("Voz alternativa, más barata", "Backup voice, cheaper"), "ok": bool(s.gemini_api_key)},
            {"id": "anthropic", "name": "Anthropic", "env": "ANTHROPIC_API_KEY", "use": i18n.tr("Tus correcciones después de cada sesión", "Your corrections after each session"), "ok": bool(s.anthropic_api_key)},
        ],
        "voice": {"id": active.id, "label": active.label},
        "monthly_budget_usd": s.monthly_budget_usd,
    }

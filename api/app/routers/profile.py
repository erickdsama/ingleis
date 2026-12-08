from fastapi import APIRouter
from pydantic import BaseModel, Field

from .. import catalog, i18n, planner, study_plan
from ..deps import DB, CurrentUser, api_error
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
    sent = body.model_dump(exclude_unset=True, exclude={"finish_onboarding"})
    # A legacy single answer was turned into the list by the validator.
    for field in ("goals", "comforts"):
        if getattr(body, field) is not None:
            sent[field] = getattr(body, field)
    for field, value in sent.items():
        setattr(p, field, value)
    if body.goals is not None and "other" not in body.goals:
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
    from ..scenarios import for_goals

    from .. import personal, shared_situations

    prof = _profile(db, user)
    role = prof.role or "professional"
    db.commit()
    queued = personal.maybe_request(db, user)
    mine = personal.fresh(db, user)
    return {
        "role": role,
        # Written by Claude for this learner; empty until the first batch arrives.
        "personal": [{"id": f"personal:{p.id}", "title": p.title, "who": p.who_es, "minutes": p.minutes} for p in mine],
        "writing": not mine and (queued or personal.pending(db, user)),
        "items": [{"id": s["id"], "title": s["title"], "who": s["who_en"] if i18n.current() == "en" else s["who_es"], "minutes": s["minutes"]} for s in for_goals(prof.goals)],
        # Saved from the picker or imported from someone else's file (shared_situations.py).
        "saved": [
            {"id": f"personal:{p.id}", "title": p.title, "who": p.who_es, "minutes": p.minutes, "kind": p.model}
            for p in shared_situations.saved(db, user)
        ],
        # Shipped in the repo under api/community/situations/.
        "community": [
            {"id": f"community:{slug}", "title": t.title, "who": t.who_es, "minutes": t.minutes}
            for slug, t in shared_situations.community().items()
        ],
    }


KEY_INFO = {
    "openai": {"name": "OpenAI", "env": "OPENAI_API_KEY", "use": "La voz de tu compañero", "use_en": "Your partner's voice", "url": "https://platform.openai.com/api-keys", "hint": "sk-"},
    "anthropic": {"name": "Anthropic", "env": "ANTHROPIC_API_KEY", "use": "Tus correcciones después de cada sesión", "use_en": "Your corrections after each session", "url": "https://console.anthropic.com/settings/keys", "hint": "sk-ant-"},
    "gemini": {"name": "Google Gemini", "env": "GEMINI_API_KEY", "use": "Voz alternativa, más barata (opcional)", "use_en": "Backup voice, cheaper (optional)", "url": "https://aistudio.google.com/apikey", "hint": "AIza"},
}


def _setup(db, user: User) -> dict:
    from .. import keys, voice
    from ..config import get_settings

    s = get_settings()
    eff = keys.effective(db, user, s)
    mine = keys.own_keys(db, user.id)
    src = keys.source(db, user, s)
    ready = keys.voice_ready(eff, s)
    active = voice.choose(eff)
    return {
        "keys": [
            {
                "id": p,
                **{k: v for k, v in KEY_INFO[p].items() if k != "use_en"},
                "use": i18n.pick(KEY_INFO[p], "use"),
                "source": src[p],
                "last4": mine[p].last4 if p in mine else None,
                "verified": bool(mine[p].verified_at) if p in mine else None,
                # Saved but unreadable: the server secret changed.
                "broken": p in mine and src[p] != "own",
            }
            for p in keys.PROVIDERS
        ],
        "server_keys": user.server_keys,
        "voice_ready": ready,
        "evaluation_ready": src["anthropic"] != "none" or s.llm_provider == "local" or not keys.server_has_keys(s),
        # Free mode: voice and/or evaluation run on this server's own models, no keys needed.
        "local": {"voice": s.local_voice, "evaluation": s.llm_provider == "local"},
        "voice": {"id": active.id if ready else "none", "label": active.label if ready else ""},
        "monthly_budget_usd": s.monthly_budget_usd,
    }


@router.get("/setup")
def setup(user: CurrentUser, db: DB):
    """Which keys this learner's practice uses (their own or, for the owner, the server's),
    without revealing them."""
    return _setup(db, user)


class KeyIn(BaseModel):
    key: str = Field(min_length=10, max_length=400)


@router.put("/keys/{provider}")
def put_key(provider: str, body: KeyIn, user: CurrentUser, db: DB):
    """Saves the learner's own key, encrypted. The provider is asked first whether it works."""
    from .. import keys
    from ..config import get_settings

    if provider not in keys.PROVIDERS:
        raise api_error(404, "unknown_provider", "Unknown provider")
    key = body.key.strip()
    if any(c.isspace() for c in key):
        raise api_error(422, "key_invalid", "Keys have no spaces")
    ok = keys.check(provider, key)
    if ok is False:
        raise api_error(400, "key_rejected", "The provider rejected this key")
    keys.save(db, user, get_settings(), provider, key, verified=bool(ok))
    db.commit()
    return _setup(db, user)


@router.delete("/keys/{provider}")
def delete_key(provider: str, user: CurrentUser, db: DB):
    from ..models import UserApiKey

    row = db.get(UserApiKey, (user.id, provider))
    if row is not None:
        db.delete(row)
        db.commit()
    return _setup(db, user)

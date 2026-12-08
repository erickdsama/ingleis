"""Personal scenarios: work situations Claude writes for each learner from their job, interests
and recent mistakes. The Go worker writes them in batches (job plan_scenarios, with the cheap
model); the API decides when a new batch is worth it and serves them, with the fixed list in
scenarios.py as the fallback.

Spend: one call (~$0.02 with Sonnet) per batch of 5, at most every REFRESH_AFTER_EVAL after new
evaluations and every STALE_AFTER otherwise, never while a request is pending, and never once
the month's budget is used up."""

from datetime import timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import keys
from .budget import month_spend
from .config import get_settings
from .models import Evaluation, PersonalScenario, ScenarioRequest, User
from .queue import PlanScenariosArgs, enqueue
from .session_state import now

BATCH = 5
STALE_AFTER = timedelta(days=3)
REFRESH_AFTER_EVAL = timedelta(hours=6)
PENDING_FOR = timedelta(minutes=15)
KEEP_UNUSED = 10
# Rows saved or imported by the learner (shared_situations.py) share the table but aren't Claude's.
_WRITTEN = or_(PersonalScenario.model.is_(None), PersonalScenario.model.notin_(("mine", "import")))


def fresh(db: Session, user: User, limit: int = BATCH) -> list[PersonalScenario]:
    """Newest unused scenarios first."""
    return list(
        db.scalars(
            select(PersonalScenario)
            .where(PersonalScenario.user_id == user.id, PersonalScenario.used_at.is_(None), _WRITTEN)
            .order_by(PersonalScenario.created_at.desc())
            .limit(limit)
        )
    )


def maybe_request(db: Session, user: User) -> bool:
    """Queues a new batch when it's worth it. Commits. Returns whether a job was queued."""
    s = get_settings()
    if not keys.evaluator_ready(keys.effective(db, user, s), s):
        return False  # without Claude (or the local model) there's nothing to write them; the fixed list is used
    t = now()
    req = db.get(ScenarioRequest, user.id)
    if req and t - req.requested_at < PENDING_FOR:
        return False
    latest = db.scalar(select(func.max(PersonalScenario.created_at)).where(PersonalScenario.user_id == user.id, _WRITTEN))
    unused = db.scalar(
        select(func.count()).select_from(PersonalScenario).where(PersonalScenario.user_id == user.id, PersonalScenario.used_at.is_(None), _WRITTEN)
    ) or 0
    if latest is not None and unused >= 2:
        last_eval = db.scalar(select(func.max(Evaluation.updated_at)).where(Evaluation.user_id == user.id, Evaluation.status == "done"))
        newer_mistakes = last_eval is not None and last_eval > latest and t - latest > REFRESH_AFTER_EVAL
        if not newer_mistakes and t - latest < STALE_AFTER:
            return False
    spend = month_spend(db, user.id, s)
    if spend.budget > 0 and spend.total >= spend.budget:
        return False
    if req is None:
        db.add(ScenarioRequest(user_id=user.id, requested_at=t))
    else:
        req.requested_at = t
    enqueue(db, PlanScenariosArgs(user_id=str(user.id)))
    db.commit()
    return True


def pending(db: Session, user: User) -> bool:
    req = db.get(ScenarioRequest, user.id)
    s = get_settings()
    return keys.evaluator_ready(keys.effective(db, user, s), s) and req is not None and now() - req.requested_at < PENDING_FOR


def plan_from(p: PersonalScenario) -> dict:
    return {"title": p.title, "situation": f"personal:{p.id}", "scenario": p.scenario, "skills": p.skills, "personal_id": str(p.id)}

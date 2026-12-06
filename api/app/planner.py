"""Decides what "Sesión de hoy" proposes.

1. The 5-minute diagnostic until one is done.
2. A drill on the weakest grammar skill that has one (from the evaluator's skill scores), unless
   the last session already was a drill: alternating keeps practice varied.
3. Otherwise a work situation built from the profile.
Due reviews are counted on top; the home screen offers them before the session.
"""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import catalog, scenarios
from .models import PersonalScenario, PracticeSession, Profile, ReviewItem, Skill, SkillScore
from .personal import plan_from
from .schemas import TodayOut
from .session_state import now

WEAK_SCORE = 65
DONE = ["finished", "evaluating", "evaluated", "failed"]


def due_reviews(db: Session, user_id) -> int:
    return db.scalar(
        select(func.count()).select_from(ReviewItem).where(
            ReviewItem.user_id == user_id, ReviewItem.status == "active", ReviewItem.due_at <= now()
        )
    ) or 0


def today(db: Session, profile: Profile) -> TodayOut:
    reviews = due_reviews(db, profile.user_id)
    diagnosed = db.scalar(
        select(PracticeSession.id).where(
            PracticeSession.user_id == profile.user_id,
            PracticeSession.mode == "diagnostic",
            PracticeSession.status.in_(DONE),
        )
    )
    if not diagnosed:
        return TodayOut(
            mode="diagnostic",
            minutes=5,
            title="Plática de diagnóstico",
            detail="5 minutos sobre tu trabajo. De aquí salen tu nivel y tus primeras metas.",
            reviews=reviews,
        )

    last_mode = db.scalar(
        select(PracticeSession.mode)
        .where(PracticeSession.user_id == profile.user_id, PracticeSession.status.in_(DONE))
        .order_by(PracticeSession.created_at.desc())
        .limit(1)
    )
    if last_mode != "structures":
        weak = db.execute(
            select(SkillScore.skill_key, SkillScore.score, Skill.name_es)
            .join(Skill, Skill.key == SkillScore.skill_key)
            .where(
                SkillScore.user_id == profile.user_id,
                SkillScore.score < WEAK_SCORE,
                SkillScore.skill_key.in_(scenarios.STRUCTURE_IDS),
            )
            .order_by(SkillScore.score)
            .limit(1)
        ).first()
        if weak:
            plan = scenarios.plan_for("structures", role=profile.role or "professional", interests=profile.interests or [], structure=weak.skill_key)
            return TodayOut(
                mode="structures",
                minutes=profile.daily_minutes,
                title=weak.name_es,
                detail=f"Tu punto más débil ahora. Una plática donde lo vas a necesitar mucho ({plan['structure']}).",
                reviews=reviews,
                plan=plan,
            )

    mine = db.scalars(
        select(PersonalScenario)
        .where(PersonalScenario.user_id == profile.user_id, PersonalScenario.used_at.is_(None))
        .order_by(PersonalScenario.created_at.desc())
        .limit(1)
    ).first()
    if mine:
        return TodayOut(
            mode="situation",
            minutes=profile.daily_minutes,
            title=mine.title,
            detail=f"Escrita para ti: {mine.who_es}.",
            reviews=reviews,
            plan=plan_from(mine),
        )

    goal = next((g["label"].lower() for g in catalog.GOALS if g["id"] == profile.goal), profile.goal_detail or "tu trabajo")
    return TodayOut(
        mode="situation",
        minutes=profile.daily_minutes,
        title="Situación de trabajo",
        detail=f"Un role-play de {goal} como {profile.role or 'profesional'}.",
        reviews=reviews,
    )

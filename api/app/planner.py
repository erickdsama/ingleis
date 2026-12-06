"""Decides what "Sesión de hoy" proposes. For now: the 5-minute diagnostic until one is done, then
a work situation built from the profile. The adaptive planner (target skills, due reviews, 4/3/2 vs
drills) replaces this once sessions are evaluated."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import catalog
from .models import PracticeSession, Profile
from .schemas import TodayOut


def today(db: Session, profile: Profile) -> TodayOut:
    diagnosed = db.scalar(
        select(PracticeSession.id).where(
            PracticeSession.user_id == profile.user_id,
            PracticeSession.mode == "diagnostic",
            PracticeSession.status.in_(["finished", "evaluated"]),
        )
    )
    if not diagnosed:
        return TodayOut(
            mode="diagnostic",
            minutes=5,
            title="Plática de diagnóstico",
            detail="5 minutos sobre tu trabajo. De aquí salen tu nivel y tus primeras metas.",
        )
    goal = next((g["label"].lower() for g in catalog.GOALS if g["id"] == profile.goal), profile.goal_detail or "tu trabajo")
    return TodayOut(
        mode="situation",
        minutes=profile.daily_minutes,
        title="Situación de trabajo",
        detail=f"Un role-play de {goal} como {profile.role or 'profesional'}.",
    )

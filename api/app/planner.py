"""Decides what "Sesión de hoy" proposes.

1. The 5-minute diagnostic until one is done.
2. Then the study plan: the next session of the week (app/study_plan.py).
Due reviews are counted on top; the home screen offers them before the session.
"""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import study_plan
from .i18n import tr
from .models import PracticeSession, Profile, ReviewItem
from .schemas import TodayOut
from .session_state import now
from .skills import skill_name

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
            title=tr("Plática de diagnóstico", "Diagnostic talk"),
            detail=tr("5 minutos sobre tu trabajo. De aquí salen tu nivel y tus primeras metas.", "5 minutes about your work. This sets your level and your first goals."),
            reviews=reviews,
        )

    # After the diagnostic, the study plan decides: the week's next session (see study_plan.py).
    cycle, week, st = study_plan.current(db, profile)
    mode, slot = study_plan.next_mode(db, st)
    plan = study_plan.slot_plan(db, profile, week, mode)
    plan = {**plan, "week_id": str(week.id), **({"plan_slot": slot} if slot is not None else {})}
    focus = skill_name(week.focus)
    minutes = 5 if mode == "check" else max(profile.daily_minutes, 12) if mode == "story" else profile.daily_minutes
    title = str(plan.get("title") or study_plan.slot_label(mode))
    if mode == "check":
        detail = tr(f"Cierra la semana {week.index}. 5 minutos para medir cómo vas y elegir el foco de la siguiente.", f"Close week {week.index}. 5 minutes to see how you are doing and pick next week's focus.")
    elif mode == "structures":
        detail = tr("El foco de tu semana. Una plática donde lo vas a necesitar mucho.", "Your focus this week. A talk where you will need it a lot.")
    elif mode == "story" and study_plan.fillers_high(db, profile.user_id):
        detail = tr("Se colaron muchas muletillas la última vez: contar la misma historia 3 veces te da fluidez.", "Lots of filler words last time: telling the same story 3 times builds fluency.")
    elif focus:
        detail = tr(f"Con el foco de la semana: {focus}.", f"With this week's focus: {focus}.")
    else:
        detail = study_plan.slot_label(mode)
    if plan.get("personal_id"):
        detail = tr("Escrita para ti. ", "Written for you. ") + detail
    return TodayOut(mode=mode, minutes=minutes, title=title, detail=detail, reviews=reviews, plan=plan)

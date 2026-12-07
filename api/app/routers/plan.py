"""GET /v1/plan: the study plan as the learner sees it (Inicio "Tu semana" and the plan page)."""

from typing import Any

from fastapi import APIRouter
from sqlalchemy import select

from .. import study_plan
from ..deps import DB, CurrentUser
from ..models import PracticeSession, Profile, StudyWeek
from ..shadowing import ROUND
from ..skills import BY_KEY
from .shadowing import due_pronunciation, today_count

router = APIRouter(tags=["plan"])


@router.get("/plan")
def get_plan(user: CurrentUser, db: DB) -> dict[str, Any]:
    profile = db.get(Profile, user.id)
    diagnosed = profile is not None and db.scalar(
        select(PracticeSession.id).where(
            PracticeSession.user_id == user.id, PracticeSession.mode == "diagnostic", PracticeSession.status.in_(study_plan.DONE)
        ).limit(1)
    )
    if not diagnosed:
        return {"ready": False}
    cycle, week, st = study_plan.current(db, profile)
    weeks = list(db.scalars(select(StudyWeek).where(StudyWeek.cycle_id == cycle.id).order_by(StudyWeek.index)))
    goal = study_plan.goal_progress(db, cycle)
    d = study_plan.difficulty(db, cycle, profile)
    all_weeks = list(db.scalars(select(StudyWeek).where(StudyWeek.user_id == user.id).order_by(StudyWeek.started_at.desc()).limit(8)))
    out = {
        "ready": True,
        "cycle": {
            "number": cycle.number,
            "start_level": cycle.start_level,
            "target_level": cycle.target_level,
            "week": week.index,
            "weeks": study_plan.CYCLE_WEEKS,
            "goal": goal,
        },
        "week": {
            "index": week.index,
            "focus": week.focus,
            "focus_name": BY_KEY.get(week.focus or "", {}).get("name_es"),
            "slots": [{"mode": s.mode, "label": study_plan.SLOT_LABEL[s.mode], "status": s.status} for s in st.slots]
            + [{"mode": "check", "label": study_plan.SLOT_LABEL["check"], "status": st.check.status}],
            "done": st.done,
            "total": len(st.slots),
        },
        "difficulty": {"value": d, "label": study_plan.DIFFICULTY_LABEL[d]},
        "history": study_plan.weekly_numbers(db, user.id, list(reversed(all_weeks))),
        "cycle_weeks": [w.index for w in weeks],
        # A 3-minute shadowing warm-up before the day's session (phrases use the week's focus).
        "warmup": {"phrases": ROUND, "today": today_count(db, user.id), "due_words": due_pronunciation(db, user.id)},
    }
    db.commit()
    return out

import uuid

from fastapi import APIRouter, Query
from sqlalchemy import select

from ..deps import DB, CurrentUser, get_owned
from ..models import PracticeSession
from ..schemas import SessionIn, SessionOut

router = APIRouter(tags=["sessions"])


@router.post("/sessions", response_model=SessionOut, status_code=201)
def create_session(body: SessionIn, user: CurrentUser, db: DB):
    s = PracticeSession(user_id=user.id, mode=body.mode, planned_minutes=body.planned_minutes, plan=body.plan)
    db.add(s)
    db.commit()
    return s


@router.get("/sessions", response_model=list[SessionOut])
def list_sessions(user: CurrentUser, db: DB, limit: int = Query(30, ge=1, le=100), before: str | None = None):
    """History, newest first. Sessions that never started are left out."""
    stmt = (
        select(PracticeSession)
        .where(PracticeSession.user_id == user.id, PracticeSession.status != "created")
        .order_by(PracticeSession.created_at.desc())
        .limit(limit)
    )
    if before:
        stmt = stmt.where(PracticeSession.created_at < before)
    return db.scalars(stmt).all()


@router.get("/sessions/{session_id}", response_model=SessionOut)
def get_session(session_id: uuid.UUID, user: CurrentUser, db: DB):
    return get_owned(db, PracticeSession, session_id, user, "Session")

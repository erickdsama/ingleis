import uuid
from datetime import timedelta
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from .. import catalog, keys, queue, voice
from ..config import get_settings
from ..deps import DB, CurrentUser, api_error, get_owned
from ..budget import month_spend
from ..models import AudioChunk, Evaluation, PersonalScenario, PracticeSession, Profile, SessionEvent, UsageRecord
from ..prompts import SESSION_PROMPT_VERSION, session_prompt
from .. import personal, shared_situations, study_plan
from ..scenarios import custom_situation, plan_for
from .news import news_plan
from ..schemas import SessionIn, SessionOut
from ..session_state import OPEN, elapsed_ms, now, transition

router = APIRouter(tags=["sessions"])

# Keys only the server writes into a plan (app/study_plan.decorate).
PLAN_KEYS = ("focus", "difficulty", "warmup", "neglected")

WRAP_UP_MS = 60_000
OVERTIME_MS = 30_000
MAX_CHUNK_BYTES = 2 * 1024 * 1024


def _session(db, session_id: uuid.UUID, user) -> PracticeSession:
    return get_owned(db, PracticeSession, session_id, user, "Session")


def _require_client(s: PracticeSession, client_id: str) -> None:
    if s.active_client_id and s.active_client_id != client_id:
        raise api_error(409, "session_open_elsewhere", "This session is open on another device or tab")


def _personal(db, user, pid: str) -> PersonalScenario:
    try:
        return get_owned(db, PersonalScenario, uuid.UUID(pid), user, "Scenario")
    except ValueError:
        raise api_error(404, "not_found", "Scenario not found")


@router.post("/sessions", response_model=SessionOut, status_code=201)
def create_session(body: SessionIn, user: CurrentUser, db: DB):
    """Creates a session. Without a plan, the server picks one for the mode from the profile."""
    profile = db.get(Profile, user.id)
    role = (profile.role if profile else None) or "professional"
    interests = profile.interests if profile else []
    mode = body.mode
    # The study plan's tags travel with the plan; what they add is rebuilt here, never taken
    # from the client.
    body.plan = dict(body.plan)
    week_id = body.plan.pop("week_id", None)
    slot = body.plan.pop("plan_slot", None)
    for k in PLAN_KEYS:
        body.plan.pop(k, None)
    if mode == "news":
        # Headline comes from our own table; with no news available it becomes a free talk.
        plan = news_plan(db, profile, interests, body.plan.get("news_id"))
        if plan is None:
            mode, plan = "free", plan_for("free", role=role, interests=interests)
    elif mode == "situation" and set(body.plan) == {"situation"} and str(body.plan["situation"]).startswith("personal:"):
        ps = _personal(db, user, str(body.plan["situation"]).removeprefix("personal:"))
        plan = shared_situations.saved_plan(ps, role) if ps.model in shared_situations.SAVED_KINDS else personal.plan_from(ps)
        ps.used_at = now()
    elif mode == "situation" and set(body.plan) == {"situation"} and str(body.plan["situation"]).startswith("community:"):
        plan = shared_situations.community_plan(str(body.plan["situation"]).removeprefix("community:"), role)
        if plan is None:
            raise api_error(404, "not_found", "Template not found")
    elif mode == "situation" and set(body.plan) == {"situation"}:
        plan = plan_for(mode, role=role, interests=interests, situation=str(body.plan["situation"]))
    elif mode == "situation" and set(body.plan) == {"custom"}:
        text = str(body.plan["custom"]).strip()
        if len(text) < 8:
            raise api_error(422, "situation_too_short", "Describe the situation in a few words")
        plan = custom_situation(text, role=role)
    elif mode == "structures" and set(body.plan) == {"skill"}:
        # Drill one skill from the map: the server writes the plan.
        plan = plan_for(mode, role=role, interests=interests, structure=str(body.plan["skill"]))
    else:
        plan = body.plan or plan_for(mode, role=role, interests=interests, goals=profile.goals if profile else None)
        if mode == "situation" and plan.get("personal_id"):
            # Today's suggestion: rebuild from our row so the scene can't be edited client-side.
            ps = _personal(db, user, str(plan["personal_id"]))
            plan = shared_situations.saved_plan(ps, role) if ps.model in shared_situations.SAVED_KINDS else personal.plan_from(ps)
            ps.used_at = now()
    if profile and week_id:
        plan = study_plan.decorate(db, profile, plan, mode=mode, week_id=str(week_id), slot=slot if isinstance(slot, int) else None)
    minutes = 5 if mode in ("diagnostic", "check") else body.planned_minutes
    s = PracticeSession(user_id=user.id, mode=mode, planned_minutes=minutes, plan=plan)
    db.add(s)
    db.commit()
    return s


@router.get("/sessions", response_model=list[SessionOut])
def list_sessions(user: CurrentUser, db: DB, limit: int = Query(30, ge=1, le=100)):
    """History, newest first. Sessions that never connected are left out."""
    stmt = (
        select(PracticeSession)
        .where(PracticeSession.user_id == user.id, PracticeSession.status.notin_(["created", "connecting"]))
        .order_by(PracticeSession.created_at.desc())
        .limit(limit)
    )
    return db.scalars(stmt).all()


@router.get("/sessions/{session_id}", response_model=SessionOut)
def get_session(session_id: uuid.UUID, user: CurrentUser, db: DB):
    return _session(db, session_id, user)


class ClientIn(BaseModel):
    client_id: str = Field(min_length=4, max_length=80)


class StartIn(ClientIn):
    take_over: bool = False


class StartOut(BaseModel):
    session: SessionOut
    credential: dict[str, Any]
    segment: int
    remaining_ms: int


@router.post("/sessions/{session_id}/start", response_model=StartOut)
def start_session(session_id: uuid.UUID, body: StartIn, user: CurrentUser, db: DB):
    """Starts or resumes: builds the tutor prompt from the profile, mode and plan (plus the last
    tutor lines when resuming) and returns a short-lived voice credential."""
    settings = get_settings()
    s = _session(db, session_id, user)
    if not keys.voice_ready(keys.effective(db, user, settings), settings):
        raise api_error(409, "keys_needed", "Add your own voice key in Perfil > Tus llaves")
    if s.status in ("connecting", "live"):
        stale = not s.last_heartbeat_at or now() - s.last_heartbeat_at > timedelta(seconds=settings.heartbeat_timeout_seconds)
        if s.active_client_id != body.client_id and not (body.take_over or stale):
            raise api_error(409, "session_open_elsewhere", "This session is open on another device or tab")
        transition(db, s, "paused", reason="reconnect") if (s.status == "live" or s.active_ms) else transition(db, s, "created")
    elif s.status not in ("created", "paused"):
        raise api_error(409, "invalid_transition", f"Session is {s.status}")

    profile = db.get(Profile, user.id)
    previous = None
    if s.active_ms > 0:
        previous = [
            e.payload.get("text", "")
            for e in db.scalars(
                select(SessionEvent).where(SessionEvent.session_id == s.id, SessionEvent.type == "tutor_turn").order_by(SessionEvent.id)
            )
            if e.payload.get("text")
        ]
    remaining = max(0, s.planned_minutes * 60_000 - s.active_ms)
    instructions = session_prompt(
        role=(profile.role if profile else None) or "a professional",
        goal=catalog.goals_in_english(profile.goals if profile else None, profile.goal_detail if profile else None),
        level=(profile.level_declared if profile else None) or "B1",
        comforts=profile.comforts if profile else None,
        mode=s.mode,
        plan=s.plan,
        minutes=max(1, round(remaining / 60_000)),
        previous_turns=previous,
    )
    eff = keys.effective(db, user, settings)
    provider = voice.choose(eff, cheap=month_spend(db, user.id, settings).cheap)
    cred = voice.mint(
        eff, provider, instructions=instructions, relay_url=f"/v1/sessions/{s.id}/gpt-live", session_id=str(s.id), recasts=s.mode != "check"
    )
    s.provider, s.model, s.voice = provider.id, provider.model, provider.voice
    s.prompt_version = SESSION_PROMPT_VERSION
    s.instructions = instructions
    s.segments += 1
    s.active_client_id = body.client_id
    s.last_heartbeat_at = now()
    transition(db, s, "connecting")
    db.commit()
    return StartOut(session=SessionOut.model_validate(s), credential=cred.dict(), segment=s.segments, remaining_ms=remaining)


class SdpIn(ClientIn):
    sdp: str = Field(max_length=20_000)


@router.post("/sessions/{session_id}/gpt-live")
def gpt_live_offer(session_id: uuid.UUID, body: SdpIn, user: CurrentUser, db: DB):
    """GPT-Live sessions are created server side: relay the browser's SDP offer with the prompt
    built at start, and hand back the answer."""
    s = _session(db, session_id, user)
    _require_client(s, body.client_id)
    if s.status != "connecting" or s.provider != "gpt_live" or not s.instructions:
        raise api_error(409, "not_connecting", "Start the session first")
    out = voice.gpt_live_session(keys.effective(db, user, get_settings()), instructions=s.instructions, sdp=body.sdp)
    db.add(SessionEvent(session_id=s.id, type="provider_session", t_ms=s.active_ms, payload={"id": out["session_id"]}))
    db.commit()
    return {"sdp": out["sdp"]}


@router.post("/sessions/{session_id}/connected", response_model=SessionOut)
def mark_connected(session_id: uuid.UUID, body: ClientIn, user: CurrentUser, db: DB):
    s = _session(db, session_id, user)
    _require_client(s, body.client_id)
    if s.status != "live":
        transition(db, s, "live")
    s.last_heartbeat_at = now()
    db.commit()
    return s


@router.post("/sessions/{session_id}/connect-failed", response_model=SessionOut)
def mark_connect_failed(session_id: uuid.UUID, body: ClientIn, user: CurrentUser, db: DB):
    """First connection failed: back to created (nothing happened). A failed reconnection pauses."""
    s = _session(db, session_id, user)
    _require_client(s, body.client_id)
    if s.status == "connecting":
        transition(db, s, "paused" if s.active_ms else "created", reason="connect_failed")
        s.active_client_id = None
        db.commit()
    return s


class PauseIn(ClientIn):
    reason: str = Field("user", max_length=40)


@router.post("/sessions/{session_id}/pause", response_model=SessionOut)
def pause_session(session_id: uuid.UUID, body: PauseIn, user: CurrentUser, db: DB):
    s = _session(db, session_id, user)
    _require_client(s, body.client_id)
    if s.status == "live":
        transition(db, s, "paused", reason=body.reason)
        db.commit()
    return s


class HeartbeatOut(BaseModel):
    status: str
    elapsed_ms: int
    remaining_ms: int
    should_wrap_up: bool
    should_finish: bool


@router.post("/sessions/{session_id}/heartbeat", response_model=HeartbeatOut)
def heartbeat(session_id: uuid.UUID, body: ClientIn, user: CurrentUser, db: DB):
    s = _session(db, session_id, user)
    _require_client(s, body.client_id)
    if s.status not in OPEN:
        raise api_error(409, "session_closed", "Session is closed")
    s.last_heartbeat_at = now()
    db.commit()
    el, total = elapsed_ms(s), s.planned_minutes * 60_000
    return HeartbeatOut(
        status=s.status,
        elapsed_ms=el,
        remaining_ms=max(0, total - el),
        should_wrap_up=s.status == "live" and total - el <= WRAP_UP_MS,
        should_finish=s.status == "live" and el >= total + OVERTIME_MS,
    )


class EventIn(BaseModel):
    type: str = Field(max_length=40)
    t_ms: int = Field(ge=0)
    payload: dict[str, Any] = Field(default_factory=dict)


class EventsIn(ClientIn):
    events: list[EventIn] = Field(max_length=500)


@router.post("/sessions/{session_id}/events", status_code=204)
def add_events(session_id: uuid.UUID, body: EventsIn, user: CurrentUser, db: DB):
    s = _session(db, session_id, user)
    if s.status not in OPEN:
        raise api_error(409, "session_closed", "Session no longer accepts events")
    for ev in body.events:
        db.add(SessionEvent(session_id=s.id, type=ev.type, t_ms=ev.t_ms, payload=ev.payload))
    db.commit()


EXT = {"audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/wav": "wav"}


@router.put("/sessions/{session_id}/audio", status_code=204)
async def upload_audio_chunk(
    session_id: uuid.UUID,
    request: Request,
    user: CurrentUser,
    db: DB,
    segment: Annotated[int, Query(ge=1)],
    seq: Annotated[int, Query(ge=0)],
    segment_start_ms: Annotated[int, Query(ge=0)],
):
    """The learner's microphone arrives in ~10 s pieces during the session, so a crashed browser
    loses at most the last piece. It is the source of truth for evaluation, not the provider's audio.
    Re-sending the same (segment, seq) overwrites it."""
    s = _session(db, session_id, user)
    if s.status not in OPEN and s.status != "finished":
        raise api_error(409, "session_closed", "Session no longer accepts audio")
    data = await request.body()
    if not data:
        raise api_error(422, "empty_chunk", "Empty audio chunk")
    if len(data) > MAX_CHUNK_BYTES:
        raise api_error(413, "chunk_too_large", "Audio chunk too large")
    mime = (request.headers.get("content-type") or "audio/webm").split(";")[0].strip()[:80]
    folder = Path(get_settings().audio_dir) / str(user.id) / str(s.id)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{segment:03d}-{seq:05d}.{EXT.get(mime, 'bin')}"
    path.write_bytes(data)
    stmt = pg_insert(AudioChunk).values(
        id=uuid.uuid4(), session_id=s.id, segment=segment, seq=seq, segment_start_ms=segment_start_ms, path=str(path), bytes=len(data), mime=mime
    )
    db.execute(
        stmt.on_conflict_do_update(
            index_elements=["session_id", "segment", "seq"],
            set_={"path": str(path), "bytes": len(data), "mime": mime, "segment_start_ms": segment_start_ms},
        )
    )
    db.commit()


class FinishIn(ClientIn):
    # Measured in the browser from audio levels, like in the lab.
    user_speech_ms: int = Field(0, ge=0)
    tutor_speech_ms: int = Field(0, ge=0)


def start_evaluation(db, s: PracticeSession) -> None:
    """Hands the session to the worker. Same transaction as the state change, so a session is
    never left "evaluating" without a job."""
    transition(db, s, "evaluating")
    ev = db.get(Evaluation, s.id)
    if ev is None:
        db.add(Evaluation(session_id=s.id, user_id=s.user_id, status="queued"))
    else:
        ev.status, ev.error = "queued", None
    db.flush()
    cheap = month_spend(db, s.user_id, get_settings()).cheap
    queue.enqueue(db, queue.EvaluateSessionArgs(session_id=str(s.id), cheap=cheap))


@router.post("/sessions/{session_id}/finish", response_model=SessionOut)
def finish_session(session_id: uuid.UUID, body: FinishIn, user: CurrentUser, db: DB):
    s = _session(db, session_id, user)
    if s.status in ("finished", "evaluating", "evaluated", "failed"):
        return s
    _require_client(s, body.client_id)
    if s.status == "connecting":
        transition(db, s, "paused", reason="finish_while_connecting")
    if s.status == "created":
        raise api_error(409, "not_started", "Session never started")
    transition(db, s, "finished")
    s.user_speech_ms += body.user_speech_ms
    s.tutor_speech_ms += body.tutor_speech_ms
    s.active_client_id = None
    s.instructions = None
    if s.active_ms > 0 and s.provider:
        db.add(UsageRecord(user_id=s.user_id, session_id=s.id, provider=s.provider, kind="voice_minutes", quantity=s.active_ms / 60_000))
    start_evaluation(db, s)
    db.commit()
    return s

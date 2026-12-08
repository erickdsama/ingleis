"""A real meeting the learner took part in, uploaded as a recording and evaluated like a practice
session: same corrections, review cards and skill map.

Flow: upload (POST /meetings) -> the worker transcribes it and splits it into voices
(transcribing) -> the learner listens to a sample of each voice and says which is theirs
(choose_speaker) -> only their lines are evaluated (evaluating -> evaluated).

Other people's voices are in the recording, so it is kept only until the learner picks their
voice (at most MEETING_KEEP_HOURS); then the file is deleted and only the learner's lines, plus a
short piece of the line said before each of them as context, are kept.
"""

import uuid
from datetime import timedelta
from pathlib import Path
from typing import Any

import anyio
import httpx
from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select

from .. import queue
from ..config import get_settings
from ..deps import DB, CurrentUser, api_error, get_owned
from ..models import Meeting, PracticeSession, SessionEvent
from ..session_state import now, transition
from .sessions import start_evaluation

router = APIRouter(tags=["meetings"])

EXT = {
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/m4a": "m4a",
    "audio/aac": "aac",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
}

# Context kept (and sent to the evaluator) from the line said right before each of the learner's.
CONTEXT_WORDS = 40
SAMPLE_MS = 10_000


class LineOut(BaseModel):
    i: int
    start_ms: int
    end_ms: int
    text: str
    speaker: int


class SpeakerOut(BaseModel):
    id: int
    talk_ms: int
    lines: int
    sample_text: str | None = None


class MeetingOut(BaseModel):
    session_id: uuid.UUID
    status: str
    title: str
    duration_ms: int
    bytes: int
    created_at: Any
    # While the learner picks their voice.
    speakers: list[SpeakerOut] = Field(default_factory=list)
    guess: int | None = None
    confident: bool = False
    lines: list[LineOut] = Field(default_factory=list)
    # Samples can be played (the recording is still on the server).
    audio: bool = False
    chosen: list[int] | None = None
    error: str | None = None


def _audio_path(key: str) -> Path:
    return Path(get_settings().audio_dir) / key


def delete_audio(m: Meeting) -> None:
    if m.file_key:
        _audio_path(m.file_key).unlink(missing_ok=True)
        m.file_key = None
        m.audio_deleted_at = now()


def purge_expired(db, user_id: uuid.UUID) -> None:
    """Recordings nobody picked a voice for are deleted after MEETING_KEEP_HOURS (the learner can
    still pick from the text). Never while the worker is transcribing one."""
    limit = now() - timedelta(hours=get_settings().meeting_keep_hours)
    rows = db.execute(
        select(Meeting, PracticeSession.status)
        .join(PracticeSession, PracticeSession.id == Meeting.session_id)
        .where(Meeting.user_id == user_id, Meeting.file_key.is_not(None), Meeting.created_at < limit)
    ).all()
    for m, status in rows:
        if status != "transcribing":
            delete_audio(m)
    if rows:
        db.commit()


def _out(s: PracticeSession, m: Meeting) -> MeetingOut:
    choosing = s.status == "choose_speaker"
    return MeetingOut(
        session_id=s.id,
        status=s.status,
        title=str((s.plan or {}).get("title", "Junta")),
        duration_ms=m.duration_ms,
        bytes=m.bytes,
        created_at=m.created_at,
        speakers=[
            SpeakerOut(id=sp["id"], talk_ms=sp["talk_ms"], lines=sp["lines"], sample_text=sp.get("sample_text") if choosing else None)
            for sp in (m.speakers or [])
        ],
        guess=m.guess if choosing else None,
        confident=m.confident,
        lines=[
            LineOut(i=i, start_ms=ln["start_ms"], end_ms=ln["end_ms"], text=ln["text"], speaker=ln["speaker"])
            for i, ln in enumerate(m.lines or [])
        ]
        if choosing
        else [],
        audio=bool(m.file_key) and choosing,
        chosen=m.chosen,
        # Internal errors stay in the server log; the learner only needs the kind.
        error=m.error.split(":", 1)[0] if m.error else None,
    )


def _owned(db, session_id: uuid.UUID, user) -> tuple[PracticeSession, Meeting]:
    s = get_owned(db, PracticeSession, session_id, user, "Meeting")
    m = db.get(Meeting, s.id)
    if m is None:
        raise api_error(404, "not_found", "Meeting not found")
    return s, m


@router.post("/meetings", response_model=MeetingOut, status_code=201)
async def upload_meeting(
    request: Request,
    user: CurrentUser,
    db: DB,
    title: str = Query("", max_length=80),
):
    """The recording comes as the raw request body (audio or video, as the meeting app saved it).
    It is streamed to disk, never held in memory."""
    settings = get_settings()
    purge_expired(db, user.id)
    mime = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
    if not mime.startswith(("audio/", "video/")):
        raise api_error(415, "not_audio", "Upload an audio or video file")
    limit = settings.meeting_max_mb * 1024 * 1024
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise api_error(413, "too_large", f"Up to {settings.meeting_max_mb} MB")

    sid = uuid.uuid4()
    key = f"{user.id}/meetings/{sid}.{EXT.get(mime, 'bin')}"
    path = _audio_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    size = 0
    try:
        async with await anyio.open_file(tmp, "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise api_error(413, "too_large", f"Up to {settings.meeting_max_mb} MB")
                await f.write(chunk)
        if size == 0:
            raise api_error(422, "empty", "Empty file")
        tmp.rename(path)
    finally:
        tmp.unlink(missing_ok=True)

    s = PracticeSession(
        id=sid,
        user_id=user.id,
        mode="meeting",
        status="transcribing",
        planned_minutes=0,
        plan={"title": title.strip() or "Junta real", "source": "upload"},
    )
    db.add(s)
    db.flush()
    db.add(SessionEvent(session_id=s.id, type="state", t_ms=0, payload={"from": None, "to": "transcribing", "reason": "upload"}))
    m = Meeting(session_id=s.id, user_id=user.id, file_key=key, bytes=size, mime=mime)
    db.add(m)
    queue.enqueue(db, queue.TranscribeMeetingArgs(session_id=str(s.id)))
    db.commit()
    return _out(s, m)


@router.get("/meetings/{session_id}", response_model=MeetingOut)
def get_meeting(session_id: uuid.UUID, user: CurrentUser, db: DB):
    purge_expired(db, user.id)
    return _out(*_owned(db, session_id, user))


def fetch_sample(key: str, offset_ms: int, duration_ms: int) -> bytes:
    """A WAV piece of the meeting from the audio service. Split out for tests."""
    r = httpx.post(
        f"{get_settings().audio_url}/v1/clip",
        json={"files": [key], "offset_ms": offset_ms, "duration_ms": duration_ms},
        timeout=60,
    )
    r.raise_for_status()
    return r.content


@router.get("/meetings/{session_id}/speakers/{speaker}/audio")
def speaker_sample(session_id: uuid.UUID, speaker: int, user: CurrentUser, db: DB):
    """~10 s of one voice, so the learner can recognize their own."""
    s, m = _owned(db, session_id, user)
    sp = next((x for x in m.speakers or [] if x["id"] == speaker), None)
    if s.status != "choose_speaker" or sp is None:
        raise api_error(404, "not_found", "No such voice")
    if not m.file_key:
        raise api_error(410, "audio_deleted", "The recording was already deleted")
    start = max(0, sp["sample_start_ms"] - 200)
    length = min(SAMPLE_MS, sp["sample_end_ms"] - start + 300)
    try:
        data = fetch_sample(m.file_key, start, length)
    except httpx.HTTPError:
        raise api_error(503, "audio_unavailable", "Could not cut the sample right now")
    return Response(content=data, media_type="audio/wav", headers={"Cache-Control": "private, max-age=600"})


class ChooseIn(BaseModel):
    # The voices that are the learner (a person can be split into two voices).
    speakers: list[int] = Field(min_length=1, max_length=8)
    # Lines of those voices that were someone else after all.
    exclude: list[int] = Field(default_factory=list, max_length=5000)


def keep_learner_lines(lines: list[dict], mine: set[int], exclude: set[int]) -> tuple[list[dict], int, int]:
    """The learner's lines (with word timings) and, before each, a short piece of what was said
    just before by someone else. Returns (kept lines, learner ms, others ms)."""
    out: list[dict] = []
    learner_ms = others_ms = 0
    for i, ln in enumerate(lines):
        dur = max(0, ln["end_ms"] - ln["start_ms"])
        if ln["speaker"] in mine and i not in exclude:
            learner_ms += dur
            prev = lines[i - 1] if i > 0 else None
            prev_is_other = prev is not None and not (prev["speaker"] in mine and (i - 1) not in exclude)
            if prev_is_other and (not out or out[-1]["start_ms"] != prev["start_ms"]):
                words = prev["text"].split()
                text = " ".join(words[-CONTEXT_WORDS:])
                out.append({"who": "other", "start_ms": prev["start_ms"], "end_ms": prev["end_ms"], "text": ("… " if len(words) > CONTEXT_WORDS else "") + text})
            out.append({"who": "learner", "start_ms": ln["start_ms"], "end_ms": ln["end_ms"], "text": ln["text"], "words": ln.get("words", [])})
        else:
            others_ms += dur
    return out, learner_ms, others_ms


@router.post("/meetings/{session_id}/choose", response_model=MeetingOut)
def choose_speaker(session_id: uuid.UUID, body: ChooseIn, user: CurrentUser, db: DB):
    """The learner says which voice is theirs: everything else is dropped, the recording is
    deleted and their lines go to the evaluator."""
    s, m = _owned(db, session_id, user)
    if s.status != "choose_speaker":
        raise api_error(409, "invalid_transition", f"Meeting is {s.status}")
    ids = {sp["id"] for sp in m.speakers or []}
    mine = set(body.speakers)
    if not mine <= ids:
        raise api_error(422, "unknown_speaker", "Unknown voice")
    kept, learner_ms, others_ms = keep_learner_lines(m.lines or [], mine, set(body.exclude))
    if not any(k["who"] == "learner" for k in kept):
        raise api_error(422, "no_lines", "No lines left to evaluate")
    m.lines = kept
    m.chosen = sorted(mine)
    # Only numbers stay about the other voices (no samples of what they said).
    m.speakers = [{"id": sp["id"], "talk_ms": sp["talk_ms"], "lines": sp["lines"]} for sp in m.speakers or []]
    m.guess = None
    delete_audio(m)
    s.user_speech_ms, s.tutor_speech_ms = learner_ms, others_ms
    s.active_ms = learner_ms
    s.ended_at = now()
    start_evaluation(db, s)
    db.commit()
    return _out(s, m)


@router.post("/meetings/{session_id}/retry", response_model=MeetingOut)
def retry_meeting(session_id: uuid.UUID, user: CurrentUser, db: DB):
    """Transcription failed: try again while the recording is still here."""
    s, m = _owned(db, session_id, user)
    if s.status != "failed" or m.chosen is not None:
        raise api_error(409, "invalid_transition", f"Meeting is {s.status}")
    if not m.file_key:
        raise api_error(410, "audio_deleted", "The recording was already deleted; upload it again")
    m.error = None
    transition(db, s, "transcribing", reason="retry")
    queue.enqueue(db, queue.TranscribeMeetingArgs(session_id=str(s.id)))
    db.commit()
    return _out(s, m)


@router.delete("/meetings/{session_id}", status_code=204)
def delete_meeting(session_id: uuid.UUID, user: CurrentUser, db: DB):
    """Deletes the recording, the transcript and the evaluation. Review cards already made from it
    stay in the deck."""
    s, m = _owned(db, session_id, user)
    if s.status in ("transcribing", "evaluating"):
        raise api_error(409, "busy", "Wait until it finishes")
    delete_audio(m)
    db.delete(s)
    db.commit()

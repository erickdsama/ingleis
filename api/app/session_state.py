"""Practice session state machine. The state lives in the API, never only in the browser, so a
closed tab or a dropped network never loses the session.

created -> connecting -> live <-> paused
connecting -> created (first connection failed) | paused (a reconnection failed)
live | paused -> finished -> evaluating -> evaluated | failed
failed -> evaluating               (retry; the audio is kept)

Uploaded meetings (mode "meeting") skip the live part:
transcribing -> choose_speaker -> evaluating -> ...   (the learner says which voice is theirs)
transcribing -> failed -> transcribing                (retry)
"""

from datetime import datetime, timezone

from .deps import api_error
from .models import PracticeSession, SessionEvent

TRANSITIONS: dict[str, set[str]] = {
    "created": {"connecting"},
    "connecting": {"live", "created", "paused"},
    "live": {"paused", "finished"},
    "paused": {"connecting", "finished"},
    "finished": {"evaluating"},
    "evaluating": {"evaluated", "failed"},
    "failed": {"evaluating", "transcribing"},
    "transcribing": {"choose_speaker", "failed"},
    "choose_speaker": {"evaluating"},
    "evaluated": {"evaluating"},
}

OPEN = {"connecting", "live", "paused"}


def now() -> datetime:
    return datetime.now(timezone.utc)


def elapsed_ms(s: PracticeSession, at: datetime | None = None) -> int:
    """Active practice time: the clock only runs while live."""
    if s.status == "live" and s.live_since:
        return s.active_ms + int(((at or now()) - s.live_since).total_seconds() * 1000)
    return s.active_ms


def transition(db, s: PracticeSession, to: str, *, reason: str | None = None) -> None:
    if to not in TRANSITIONS.get(s.status, set()):
        raise api_error(409, "invalid_transition", f"Cannot go from {s.status} to {to}")
    at = now()
    if s.status == "live":
        s.active_ms = elapsed_ms(s, at)
        s.live_since = None
    if to == "live":
        s.live_since = at
        s.started_at = s.started_at or at
    if to == "paused":
        s.pause_reason = reason
    if to == "finished":
        s.ended_at = at
    prev, s.status = s.status, to
    db.add(SessionEvent(session_id=s.id, type="state", t_ms=s.active_ms, payload={"from": prev, "to": to, "reason": reason}))

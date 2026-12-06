"""Database schema.

Conventions (same as Cracker):
- UUID primary keys, timestamps in UTC (timestamptz).
- Every user-owned row carries user_id, so authorization is always "owner only".
- Enumerated values are text validated in Python, so adding a value needs no migration.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def created_at() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), default=utcnow, server_default=func.now())


def owner() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)


class User(Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = uuid_pk()
    email: Mapped[str] = mapped_column(String(320), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    name: Mapped[str | None] = mapped_column(String(120))
    created_at: Mapped[datetime] = created_at()


class Profile(Base):
    """Everything the app knows about the learner that they told it. Professional context only:
    no personal life. Every field is editable from Perfil, and changing it changes the next sessions."""

    __tablename__ = "profiles"
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str | None] = mapped_column(String(120))
    industry: Mapped[str | None] = mapped_column(String(120))
    # Chip id (meetings, interviews, ...) or "other" with goal_detail.
    goal: Mapped[str | None] = mapped_column(String(40))
    goal_detail: Mapped[str | None] = mapped_column(String(200))
    # How speaking English feels today (chip id); shapes tone and pace of the first sessions.
    comfort: Mapped[str | None] = mapped_column(String(40))
    # CEFR level the learner declared (A2..C1). The estimated level comes later from sessions.
    level_declared: Mapped[str | None] = mapped_column(String(4))
    # News topics: drive the GDELT query and the suggested topics.
    interests: Mapped[list[str]] = mapped_column(JSONB, default=list)
    ui_language: Mapped[str] = mapped_column(String(2), default="es")
    daily_minutes: Mapped[int] = mapped_column(Integer, default=15)
    onboarded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class PracticeSession(Base):
    """One conversation. The voice part (start, heartbeat, finish) arrives in the next PR; here the
    row exists so history, planning and the diagnostic have something to hang on."""

    __tablename__ = "practice_sessions"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = owner()
    # diagnostic, today, news, situation, structures, story, free
    mode: Mapped[str] = mapped_column(String(20))
    # See session_state.py: created -> connecting -> live <-> paused -> finished (-> evaluated)
    status: Mapped[str] = mapped_column(String(20), default="created")
    pause_reason: Mapped[str | None] = mapped_column(String(40))
    planned_minutes: Mapped[int] = mapped_column(Integer)
    # What the session is about: topic title, scenario, target structures. Free-form by mode.
    plan: Mapped[dict] = mapped_column(JSONB, default=dict)
    provider: Mapped[str | None] = mapped_column(String(32))
    model: Mapped[str | None] = mapped_column(String(64))
    voice: Mapped[str | None] = mapped_column(String(64))
    prompt_version: Mapped[str | None] = mapped_column(String(40))
    # The prompt of the current connection; GPT-Live needs it when the SDP offer arrives.
    instructions: Mapped[str | None] = mapped_column(Text)
    # Each (re)connection is a segment; audio chunks are numbered within it.
    segments: Mapped[int] = mapped_column(Integer, default=0)
    active_client_id: Mapped[str | None] = mapped_column(String(80))
    last_heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    live_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    active_ms: Mapped[int] = mapped_column(Integer, default=0)
    user_speech_ms: Mapped[int] = mapped_column(Integer, default=0)
    tutor_speech_ms: Mapped[int] = mapped_column(Integer, default=0)
    summary: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at()


class SessionEvent(Base):
    """Everything that happened in a session, in order: state changes, tutor and learner lines,
    speech start/stop, reconnections. Evaluation reads it next to the audio."""

    __tablename__ = "session_events"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("practice_sessions.id", ondelete="CASCADE"), index=True
    )
    type: Mapped[str] = mapped_column(String(40))
    # Active session time (ms) when it happened.
    t_ms: Mapped[int] = mapped_column(Integer, default=0)
    payload: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = created_at()


class AudioChunk(Base):
    """~10 s pieces of the learner's microphone, uploaded during the session. Chunks of one segment
    concatenate into one playable file."""

    __tablename__ = "audio_chunks"
    __table_args__ = (UniqueConstraint("session_id", "segment", "seq"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("practice_sessions.id", ondelete="CASCADE"), index=True
    )
    segment: Mapped[int] = mapped_column(Integer)
    seq: Mapped[int] = mapped_column(Integer)
    segment_start_ms: Mapped[int] = mapped_column(Integer)
    path: Mapped[str] = mapped_column(String(400))
    bytes: Mapped[int] = mapped_column(Integer)
    mime: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = created_at()

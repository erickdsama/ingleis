"""Database schema.

Conventions (same as Cracker):
- UUID primary keys, timestamps in UTC (timestamptz).
- Every user-owned row carries user_id, so authorization is always "owner only".
- Enumerated values are text validated in Python, so adding a value needs no migration.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import BigInteger, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint, func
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
    # The server owner: may use the API keys in the server's .env. Everyone else brings their own
    # (user_api_keys). The first account on a server gets it.
    server_keys: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    created_at: Mapped[datetime] = created_at()


class UserApiKey(Base):
    """A learner's own provider key, encrypted with the server secret (app/keys.py). The plain key
    is never returned to the browser: only the last 4 characters."""

    __tablename__ = "user_api_keys"
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    # openai | anthropic | gemini
    provider: Mapped[str] = mapped_column(String(20), primary_key=True)
    ciphertext: Mapped[str] = mapped_column(Text)
    last4: Mapped[str] = mapped_column(String(8))
    # When the provider last accepted it (None: couldn't check when it was saved).
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at()
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, server_default=func.now())


class Profile(Base):
    """Everything the app knows about the learner that they told it. Professional context only:
    no personal life. Every field is editable from Perfil, and changing it changes the next sessions."""

    __tablename__ = "profiles"
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str | None] = mapped_column(String(120))
    industry: Mapped[str | None] = mapped_column(String(120))
    # What they need English for: one or more chip ids (meetings, interviews, ...); "other" comes
    # with goal_detail in their words.
    goals: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    goal_detail: Mapped[str | None] = mapped_column(String(200))
    # How speaking English feels today: one or more chip ids (freeze, slow, ...). Their mix sets the
    # partner's patience and pace (prompts.comfort_style) and the first week's difficulty.
    comforts: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    # CEFR level the learner declared (A2..C1). The estimated level comes later from sessions.
    level_declared: Mapped[str | None] = mapped_column(String(4))
    # News topics: drive the GDELT query and the suggested topics.
    interests: Mapped[list[str]] = mapped_column(JSONB, default=list)
    # RSS/Atom feeds the learner reads news from: [{url, title}]. NULL = the suggested defaults for
    # their role and topics (feeds.py) until they change the list.
    news_feeds: Mapped[list[dict] | None] = mapped_column(JSONB, nullable=True)
    # Also show general news (GDELT, Hacker News) for their topics, after their own feeds.
    news_general: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    # The language the interface shows (es | en). With ui_language_mode "auto" it starts in Spanish
    # and switches to English once the evaluator measures B2 (app/i18n.py, ENGLISH_FROM); it never
    # switches back by itself. "es" or "en" pins it.
    ui_language: Mapped[str] = mapped_column(String(2), default="es")
    ui_language_mode: Mapped[str] = mapped_column(String(4), default="auto", server_default="auto")
    daily_minutes: Mapped[int] = mapped_column(Integer, default=15)
    # How many sessions a week the study plan counts on (3 to 6).
    sessions_per_week: Mapped[int] = mapped_column(Integer, default=4, server_default="4")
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


class Evaluation(Base):
    """What the evaluator made of one session: transcript (learner words from the recording, tutor
    lines from the provider), delivery metrics, and the model's corrections and skill scores."""

    __tablename__ = "evaluations"
    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("practice_sessions.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = owner()
    # queued | done | failed
    status: Mapped[str] = mapped_column(String(20), default="queued")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text)
    # Too little learner speech to judge fairly: metrics only, no corrections.
    insufficient: Mapped[bool] = mapped_column(Boolean, default=False)
    prompt_version: Mapped[str | None] = mapped_column(String(40))
    model: Mapped[str | None] = mapped_column(String(64))
    transcriber: Mapped[str | None] = mapped_column(String(40))
    transcript: Mapped[dict | None] = mapped_column(JSONB)
    delivery: Mapped[dict | None] = mapped_column(JSONB)
    # Complexity, accuracy, fluency numbers (AS-units counted by the model).
    caf: Mapped[dict | None] = mapped_column(JSONB)
    content: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = created_at()
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, server_default=func.now())


class Skill(Base):
    """Written from app/skills.py at startup; the worker reads the keys from here."""

    __tablename__ = "skills"
    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    kind: Mapped[str] = mapped_column(String(20))
    cefr: Mapped[str] = mapped_column(String(4))
    name_es: Mapped[str] = mapped_column(String(80))
    name_en: Mapped[str] = mapped_column(String(80))
    position: Mapped[int] = mapped_column(Integer, default=0)


class SkillScore(Base):
    """The learner's current level per skill, 0-100, smoothed over sessions."""

    __tablename__ = "skill_scores"
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    skill_key: Mapped[str] = mapped_column(String(40), ForeignKey("skills.key", ondelete="CASCADE"), primary_key=True)
    score: Mapped[float] = mapped_column(Float)
    samples: Mapped[int] = mapped_column(Integer, default=0)
    errors: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, server_default=func.now())


class ReviewItem(Base):
    """One correction to practice again: what the learner said, a better way, and why. Scheduled
    with growing intervals (spaced repetition); the learner can flag it when it wasn't an error."""

    __tablename__ = "review_items"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = owner()
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("practice_sessions.id", ondelete="SET NULL"), index=True
    )
    skill_key: Mapped[str | None] = mapped_column(String(40), ForeignKey("skills.key", ondelete="SET NULL"))
    category: Mapped[str] = mapped_column(String(20))
    said: Mapped[str] = mapped_column(Text)
    better: Mapped[str] = mapped_column(Text)
    why: Mapped[str] = mapped_column(Text)
    t_ms: Mapped[int] = mapped_column(Integer, default=0)
    severity: Mapped[int] = mapped_column(Integer, default=2)
    # active | mastered | flagged
    status: Mapped[str] = mapped_column(String(20), default="active", index=True)
    flag_reason: Mapped[str | None] = mapped_column(String(200))
    step: Mapped[int] = mapped_column(Integer, default=0)
    reps: Mapped[int] = mapped_column(Integer, default=0)
    lapses: Mapped[int] = mapped_column(Integer, default=0)
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, server_default=func.now(), index=True)
    last_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at()


class UsageRecord(Base):
    """Metered spend per session (voice minutes, LLM tokens, transcription minutes), for the
    monthly budget cap."""

    __tablename__ = "usage_records"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[uuid.UUID] = owner()
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("practice_sessions.id", ondelete="SET NULL"), index=True
    )
    provider: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(40))
    quantity: Mapped[float] = mapped_column(Float)
    created_at: Mapped[datetime] = created_at()


class NewsItem(Base):
    """A headline from a public source (GDELT, Hacker News). Shared by all users: we keep only the
    headline, source and link, never the article text."""

    __tablename__ = "news_items"
    id: Mapped[uuid.UUID] = uuid_pk()
    source: Mapped[str] = mapped_column(String(20))  # gdelt | hn | rss
    # An interest id (catalog.INTERESTS) or "feed:<hash>" for a learner's RSS feed.
    topic: Mapped[str] = mapped_column(String(40), index=True)
    title: Mapped[str] = mapped_column(Text)
    url: Mapped[str] = mapped_column(Text, unique=True)
    domain: Mapped[str] = mapped_column(String(255))
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = created_at()


class NewsFetch(Base):
    """When each topic was last fetched, so we ask the sources at most every few hours."""

    __tablename__ = "news_fetches"
    topic: Mapped[str] = mapped_column(String(40), primary_key=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ok: Mapped[bool] = mapped_column(Boolean, default=True)


class PersonalScenario(Base):
    """A work situation Claude wrote for this learner from their job, interests and recent mistakes.
    Written in batches by the worker (plan_scenarios); shown first in the situations list."""

    __tablename__ = "personal_scenarios"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = owner()
    title: Mapped[str] = mapped_column(String(80))
    who_es: Mapped[str] = mapped_column(String(80))
    minutes: Mapped[int] = mapped_column(Integer, default=15)
    # Instructions for the voice partner, in English.
    scenario: Mapped[str] = mapped_column(Text)
    # Skill keys the scene makes the learner use.
    skills: Mapped[list[str]] = mapped_column(JSONB, default=list)
    model: Mapped[str | None] = mapped_column(String(64))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at()


class ScenarioRequest(Base):
    """When a new batch of personal scenarios was last asked for, so opening the app doesn't
    queue a Claude call every time."""

    __tablename__ = "scenario_requests"
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class StudyCycle(Base):
    """Four weeks with one measurable goal: reach the next CEFR-J sub-level, measured by three focus
    skills reaching "mastered", fewer filler words and more fluent speech (see app/study_plan.py)."""

    __tablename__ = "study_cycles"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = owner()
    number: Mapped[int] = mapped_column(Integer, default=1)
    start_level: Mapped[str] = mapped_column(String(8))
    target_level: Mapped[str] = mapped_column(String(8))
    # [{"key": skill key, "start": score when the cycle began}]
    focus_skills: Mapped[list[dict]] = mapped_column(JSONB, default=list)
    # Averages before the cycle (or of its first sessions): wpm, filler_per_min, words_per_unit.
    baseline: Mapped[dict | None] = mapped_column(JSONB)
    # active | done
    status: Mapped[str] = mapped_column(String(20), default="active", index=True)
    result: Mapped[dict | None] = mapped_column(JSONB)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at()


class StudyWeek(Base):
    """One week of a cycle: a focus skill and a fixed set of sessions, closed by a 5-minute check.
    Counted in sessions, not calendar days: a week ends when its check is done."""

    __tablename__ = "study_weeks"
    __table_args__ = (UniqueConstraint("cycle_id", "index"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = owner()
    cycle_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("study_cycles.id", ondelete="CASCADE"), index=True)
    index: Mapped[int] = mapped_column(Integer)
    focus: Mapped[str | None] = mapped_column(String(40))
    # Modes in order; the check comes after them.
    slots: Mapped[list[str]] = mapped_column(JSONB, default=list)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at()


class Meeting(Base):
    """A recording of a real meeting the learner took part in, evaluated like a practice session
    (its practice_sessions row has mode "meeting"; the evaluation and review cards hang off it).

    Privacy: other people's voices are in the recording. The file is deleted as soon as the learner
    says which voice is theirs (or after MEETING_KEEP_HOURS), and from then on only the learner's
    lines and, as context, a short piece of the line said right before each of them are kept.
    """

    __tablename__ = "meetings"
    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("practice_sessions.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = owner()
    # Storage key under AUDIO_DIR (<user>/meetings/<session>.<ext>); NULL once deleted.
    file_key: Mapped[str | None] = mapped_column(String(400))
    bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    mime: Mapped[str] = mapped_column(String(80))
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    transcriber: Mapped[str | None] = mapped_column(String(40))
    # [{start_ms, end_ms, text, speaker, words?}] from the audio service; trimmed after the choice.
    lines: Mapped[list | None] = mapped_column(JSONB)
    # [{id, talk_ms, lines, sample_start_ms, sample_end_ms, sample_text, distance}]
    speakers: Mapped[list | None] = mapped_column(JSONB)
    guess: Mapped[int | None] = mapped_column(Integer)
    confident: Mapped[bool] = mapped_column(Boolean, default=False)
    # The voices the learner said are theirs.
    chosen: Mapped[list | None] = mapped_column(JSONB)
    error: Mapped[str | None] = mapped_column(Text)
    audio_deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at()


class ShadowAttempt(Base):
    """One try at a shadowing phrase: hear the model voice, say it the same way. Keeps the scores
    and which words didn't come through (never the recording)."""

    __tablename__ = "shadow_attempts"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = owner()
    # Bank phrase ("b-…") or a review card ("r-<review item id>").
    phrase_id: Mapped[str] = mapped_column(String(60), index=True)
    text: Mapped[str] = mapped_column(Text)
    overall: Mapped[int] = mapped_column(Integer)
    # {"words", "rhythm", "intonation", "overall"} 0-100 (rhythm/intonation null without a model voice)
    scores: Mapped[dict] = mapped_column(JSONB, default=dict)
    weak: Mapped[list[str]] = mapped_column(JSONB, default=list)
    heard: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = created_at()

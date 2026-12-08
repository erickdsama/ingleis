"""Results of practice: a session's evaluation, the review deck (spaced repetition of the learner's
own corrections), the skill map and progress over time."""

import uuid
from datetime import timedelta
from typing import Any, Literal

from pathlib import Path

import httpx
from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ..budget import CHEAP_FROM, month_spend
from ..config import get_settings
from .. import i18n
from ..deps import DB, CurrentUser, api_error, get_owned
from ..say_it import compare, words
from .sessions import EXT
from ..models import AudioChunk, Evaluation, Meeting, PracticeSession, ReviewItem, Skill, SkillScore
from ..session_state import now
from .sessions import start_evaluation

router = APIRouter(tags=["progress"])

# Days until the next review after each successful recall. A success after the last interval
# masters the card.
INTERVALS_DAYS = [1, 3, 7, 16, 35]
AGAIN_MINUTES = 10


class ReviewItemOut(BaseModel):
    id: uuid.UUID
    session_id: uuid.UUID | None
    skill_key: str | None
    skill_name: str | None = None
    category: str
    said: str
    better: str
    why: str
    t_ms: int
    severity: int
    status: str
    step: int
    reps: int
    due_at: Any
    # The learner's own recording of this moment can be replayed (GET /review/{id}/audio).
    has_audio: bool = False


def _item_out(it: ReviewItem, names: dict[str, str]) -> ReviewItemOut:
    return ReviewItemOut(
        id=it.id,
        session_id=it.session_id,
        skill_key=it.skill_key,
        skill_name=names.get(it.skill_key or ""),
        category=it.category,
        said=it.said,
        better=it.better,
        why=it.why,
        t_ms=it.t_ms,
        severity=it.severity,
        status=it.status,
        step=it.step,
        reps=it.reps,
        due_at=it.due_at,
    )


def _skill_names(db) -> dict[str, str]:
    col = Skill.name_en if i18n.current() == "en" else Skill.name_es
    return {k: n for k, n in db.execute(select(Skill.key, col))}


class EvaluationOut(BaseModel):
    status: str  # queued | done | failed
    session_status: str
    insufficient: bool = False
    error: str | None = None
    attempts: int = 0
    content: dict[str, Any] | None = None
    delivery: dict[str, Any] | None = None
    caf: dict[str, Any] | None = None
    turns: list[dict[str, Any]] = Field(default_factory=list)
    duration_ms: int = 0
    transcriber: str | None = None
    corrections: list[ReviewItemOut] = Field(default_factory=list)


@router.get("/sessions/{session_id}/evaluation", response_model=EvaluationOut)
def get_evaluation(session_id: uuid.UUID, user: CurrentUser, db: DB):
    s = get_owned(db, PracticeSession, session_id, user, "Session")
    ev = db.get(Evaluation, s.id)
    if ev is None:
        raise api_error(404, "not_evaluated", "This session has no evaluation")
    names = _skill_names(db)
    items = db.scalars(select(ReviewItem).where(ReviewItem.session_id == s.id).order_by(ReviewItem.t_ms))
    tr = ev.transcript or {}
    return EvaluationOut(
        status=ev.status,
        session_status=s.status,
        insufficient=ev.insufficient,
        # Internal errors stay in the server log; the learner only needs to know it failed.
        error=("no_key" if (ev.error or "").startswith("no_key") else "evaluation_failed") if ev.status == "failed" else None,
        attempts=ev.attempts,
        content=ev.content,
        delivery=ev.delivery,
        caf=ev.caf,
        turns=tr.get("turns", []),
        duration_ms=tr.get("duration_ms", 0),
        transcriber=ev.transcriber,
        corrections=[_item_out(i, names) for i in items],
    )


@router.post("/sessions/{session_id}/evaluate", response_model=EvaluationOut)
def evaluate_session(session_id: uuid.UUID, user: CurrentUser, db: DB):
    """Retry after a failure, or evaluate a session finished before the evaluator existed."""
    s = get_owned(db, PracticeSession, session_id, user, "Session")
    if s.status not in ("finished", "failed"):
        raise api_error(409, "not_evaluable", f"Session is {s.status}")
    if s.mode == "meeting" and (m := db.get(Meeting, s.id)) is not None and m.chosen is None:
        # Failed before the learner picked a voice: that retry is POST /meetings/{id}/retry.
        raise api_error(409, "not_evaluable", "Pick your voice first")
    start_evaluation(db, s)
    db.commit()
    return get_evaluation(session_id, user, db)


class ReviewDeckOut(BaseModel):
    due: int
    active: int
    mastered: int
    items: list[ReviewItemOut]


@router.get("/review", response_model=ReviewDeckOut)
def review_deck(user: CurrentUser, db: DB, limit: int = Query(20, ge=1, le=50)):
    """Due cards first (oldest due first). Counts let the home screen show "3 repasos"."""
    counts = dict(
        db.execute(select(ReviewItem.status, func.count()).where(ReviewItem.user_id == user.id).group_by(ReviewItem.status)).all()
    )
    due_q = select(ReviewItem).where(ReviewItem.user_id == user.id, ReviewItem.status == "active", ReviewItem.due_at <= now())
    due = db.scalar(select(func.count()).select_from(due_q.subquery())) or 0
    items = db.scalars(due_q.order_by(ReviewItem.due_at, ReviewItem.severity.desc()).limit(limit)).all()
    names = _skill_names(db)
    sids = {i.session_id for i in items if i.session_id}
    with_audio = set(db.scalars(select(AudioChunk.session_id).where(AudioChunk.session_id.in_(sids)).distinct())) if sids else set()
    out = [_item_out(i, names).model_copy(update={"has_audio": i.session_id in with_audio}) for i in items]
    return ReviewDeckOut(due=due, active=counts.get("active", 0), mastered=counts.get("mastered", 0), items=out)


CLIP_BEFORE_MS = 1200
CLIP_MS = 6500


def fetch_clip(files: list[str], offset_ms: int, duration_ms: int) -> bytes:
    """A WAV piece of the learner's recording from the audio service. Split out for tests."""
    r = httpx.post(
        f"{get_settings().audio_url}/v1/clip",
        json={"files": files, "offset_ms": offset_ms, "duration_ms": duration_ms},
        timeout=30,
    )
    r.raise_for_status()
    return r.content


@router.get("/review/{item_id}/audio")
def review_audio(item_id: uuid.UUID, user: CurrentUser, db: DB):
    """What the learner actually said: ~6 s of their own microphone around the correction."""
    it = get_owned(db, ReviewItem, item_id, user, "Review item")
    chunks = db.scalars(
        select(AudioChunk).where(AudioChunk.session_id == it.session_id).order_by(AudioChunk.segment, AudioChunk.seq)
    ).all() if it.session_id else []
    # The segment the moment falls in: the last one that started before it.
    starts = sorted({c.segment_start_ms: c.segment for c in chunks}.items())
    seg = next((sg for st, sg in reversed(starts) if st <= it.t_ms), None)
    if seg is None:
        raise api_error(404, "no_audio", "No recording for this correction")
    seg_chunks = [c for c in chunks if c.segment == seg]
    start = seg_chunks[0].segment_start_ms
    files = [f"{user.id}/{it.session_id}/{Path(c.path).name}" for c in seg_chunks]
    try:
        data = fetch_clip(files, max(0, it.t_ms - start - CLIP_BEFORE_MS), CLIP_MS)
    except httpx.HTTPStatusError as e:
        if e.response.status_code == 404:
            raise api_error(404, "no_audio", "Recording no longer available")
        raise api_error(503, "audio_unavailable", "Could not cut the clip right now")
    except httpx.HTTPError:
        raise api_error(503, "audio_unavailable", "Could not cut the clip right now")
    return Response(content=data, media_type="audio/wav", headers={"Cache-Control": "private, max-age=3600"})


class ReviewIn(BaseModel):
    # again: didn't get it, see it again in a few minutes. good: got it, wait longer next time.
    result: Literal["again", "good"]


def grade(it: ReviewItem, result: str) -> None:
    """Spaced repetition step: "again" comes back in minutes, "good" waits longer each time."""
    at = now()
    it.reps += 1
    it.last_reviewed_at = at
    if result == "again":
        it.step = 0
        it.lapses += 1
        it.due_at = at + timedelta(minutes=AGAIN_MINUTES)
    else:
        if it.step >= len(INTERVALS_DAYS):
            it.status = "mastered"
        else:
            it.due_at = at + timedelta(days=INTERVALS_DAYS[it.step])
            it.step += 1


@router.post("/review/{item_id}", response_model=ReviewItemOut)
def review_item(item_id: uuid.UUID, body: ReviewIn, user: CurrentUser, db: DB):
    it = get_owned(db, ReviewItem, item_id, user, "Review item")
    if it.status != "active":
        raise api_error(409, "not_active", "This card is not in the deck")
    grade(it, body.result)
    db.commit()
    return _item_out(it, _skill_names(db))


class FlagIn(BaseModel):
    reason: str = Field("not_an_error", max_length=200)


@router.post("/review/{item_id}/flag", response_model=ReviewItemOut)
def flag_item(item_id: uuid.UUID, body: FlagIn, user: CurrentUser, db: DB):
    """"That wasn't an error" (or a bad transcription): out of the deck, and kept for prompt tuning."""
    it = get_owned(db, ReviewItem, item_id, user, "Review item")
    it.status = "flagged"
    it.flag_reason = body.reason
    db.commit()
    return _item_out(it, _skill_names(db))


MASTERED_FROM = 75.0


def skill_level(score: float | None, samples: int, errors: int, active: int) -> str:
    """Where a skill sits on the map. unseen: never came up. new: came up once, cleanly.
    practicing: weak score or corrections still in review. mastered: strong and nothing pending."""
    if score is None or samples == 0:
        return "unseen"
    if active == 0 and score >= MASTERED_FROM:
        return "mastered"
    if samples == 1 and errors == 0 and active == 0:
        return "new"
    return "practicing"


class SkillOut(BaseModel):
    key: str
    kind: str
    cefr: str
    name: str
    name_en: str
    score: float | None
    samples: int
    errors: int
    due_reviews: int
    level: str = "unseen"  # unseen | new | practicing | mastered
    active_items: int = 0
    last_seen_at: Any = None
    last_said: str | None = None


@router.get("/skills", response_model=list[SkillOut])
def skills(user: CurrentUser, db: DB):
    """The whole map: skills never observed come back with score null and level "unseen"."""
    scores = {s.skill_key: s for s in db.scalars(select(SkillScore).where(SkillScore.user_id == user.id))}
    items = db.scalars(
        select(ReviewItem).where(ReviewItem.user_id == user.id, ReviewItem.status == "active").order_by(ReviewItem.created_at.desc())
    ).all()
    t = now()
    due: dict[str, int] = {}
    active: dict[str, int] = {}
    last_said: dict[str, str] = {}
    for it in items:
        if not it.skill_key:
            continue
        active[it.skill_key] = active.get(it.skill_key, 0) + 1
        last_said.setdefault(it.skill_key, it.said)
        if it.due_at <= t:
            due[it.skill_key] = due.get(it.skill_key, 0) + 1
    out = []
    for sk in db.scalars(select(Skill).order_by(Skill.position)):
        sc = scores.get(sk.key)
        score = round(sc.score, 1) if sc else None
        samples, errors = (sc.samples, sc.errors) if sc else (0, 0)
        out.append(
            SkillOut(
                key=sk.key,
                kind=sk.kind,
                cefr=sk.cefr,
                name=sk.name_en if i18n.current() == "en" else sk.name_es,
                name_en=sk.name_en,
                score=score,
                samples=samples,
                errors=errors,
                due_reviews=due.get(sk.key, 0),
                level=skill_level(score, samples, errors, active.get(sk.key, 0)),
                active_items=active.get(sk.key, 0),
                last_seen_at=sc.updated_at if sc else None,
                last_said=last_said.get(sk.key),
            )
        )
    return out


class SkillUse(BaseModel):
    session_id: uuid.UUID
    date: Any
    title: str
    score: int  # 1-5, as the evaluator gave it in that session
    evidence: str | None = None


class SkillSentence(BaseModel):
    id: uuid.UUID
    said: str
    better: str
    why: str
    status: str
    date: Any
    session_title: str | None = None


class SkillDetailOut(SkillOut):
    uses: list[SkillUse] = Field(default_factory=list)
    sentences: list[SkillSentence] = Field(default_factory=list)


@router.get("/skills/{key}", response_model=SkillDetailOut)
def skill_detail(key: str, user: CurrentUser, db: DB):
    """One skill: the last uses (score per evaluated session, oldest first) and the learner's own
    corrected sentences, newest first. Flagged corrections are left out."""
    base = next((s for s in skills(user, db) if s.key == key), None)
    if base is None:
        raise api_error(404, "not_found", "Skill not found")
    rows = db.execute(
        select(PracticeSession, Evaluation)
        .join(Evaluation, Evaluation.session_id == PracticeSession.id)
        .where(PracticeSession.user_id == user.id, Evaluation.status == "done")
        .order_by(PracticeSession.created_at.desc())
        .limit(100)
    ).all()
    uses: list[SkillUse] = []
    for s, ev in rows:
        hit = next((x for x in (ev.content or {}).get("skills") or [] if isinstance(x, dict) and x.get("key") == key), None)
        if hit is None:
            continue
        uses.append(
            SkillUse(
                session_id=s.id,
                date=s.ended_at or s.created_at,
                title=str((s.plan or {}).get("title", "")),
                score=max(1, min(5, int(hit.get("score") or 1))),
                evidence=hit.get("evidence_es"),
            )
        )
        if len(uses) == 8:
            break
    uses.reverse()
    found = db.execute(
        select(ReviewItem, PracticeSession)
        .outerjoin(PracticeSession, PracticeSession.id == ReviewItem.session_id)
        .where(ReviewItem.user_id == user.id, ReviewItem.skill_key == key, ReviewItem.status != "flagged")
        .order_by(ReviewItem.created_at.desc())
        .limit(20)
    ).all()
    sentences = [
        SkillSentence(
            id=it.id,
            said=it.said,
            better=it.better,
            why=it.why,
            status=it.status,
            date=it.created_at,
            session_title=str((s.plan or {}).get("title", "")) if s else None,
        )
        for it, s in found
    ]
    return SkillDetailOut(**base.model_dump(), uses=uses, sentences=sentences)


class ProgressPoint(BaseModel):
    session_id: uuid.UUID
    date: Any
    mode: str
    title: str
    minutes: float
    talk_share: float | None
    wpm: float | None
    filler_per_min: float | None
    accuracy: float | None
    words_per_unit: float | None
    level: str | None


class ProgressOut(BaseModel):
    sessions: int
    minutes_total: float
    minutes_week: float
    speaking_minutes_total: float
    level: str | None
    points: list[ProgressPoint]


@router.get("/progress", response_model=ProgressOut)
def progress(user: CurrentUser, db: DB, limit: int = Query(30, ge=1, le=100)):
    """Per evaluated session, oldest first, for the trend charts; plus totals."""
    rows = db.execute(
        select(PracticeSession, Evaluation)
        .join(Evaluation, Evaluation.session_id == PracticeSession.id)
        .where(PracticeSession.user_id == user.id, Evaluation.status == "done")
        .order_by(PracticeSession.created_at.desc())
        .limit(limit)
    ).all()
    points = []
    for s, ev in reversed(rows):
        d, caf, c = ev.delivery or {}, ev.caf or {}, ev.content or {}
        total = s.user_speech_ms + s.tutor_speech_ms
        points.append(
            ProgressPoint(
                session_id=s.id,
                date=s.ended_at or s.created_at,
                mode=s.mode,
                title=str((s.plan or {}).get("title", "")),
                minutes=round(s.active_ms / 60_000, 1),
                talk_share=round(s.user_speech_ms / total, 2) if total else None,
                wpm=d.get("wpm") if not ev.insufficient else None,
                filler_per_min=d.get("filler_per_min") if not ev.insufficient else None,
                accuracy=caf.get("accuracy"),
                words_per_unit=caf.get("words_per_unit"),
                level=c.get("level_estimate"),
            )
        )
    done = ["finished", "evaluating", "evaluated", "failed"]
    base = select(PracticeSession).where(PracticeSession.user_id == user.id, PracticeSession.status.in_(done))
    all_s = db.scalars(base).all()
    week_ago = now() - timedelta(days=7)
    return ProgressOut(
        sessions=len(all_s),
        minutes_total=round(sum(s.active_ms for s in all_s) / 60_000, 1),
        minutes_week=round(sum(s.active_ms for s in all_s if (s.ended_at or s.created_at) >= week_ago) / 60_000, 1),
        speaking_minutes_total=round(sum(s.user_speech_ms for s in all_s) / 60_000, 1),
        level=next((p.level for p in reversed(points) if p.level), None),
        points=points,
    )


MAX_SAY_BYTES = 1024 * 1024  # ~30 s of compressed speech; a sentence needs far less


class WordHit(BaseModel):
    w: str
    hit: bool
    fix: bool


class SayOut(BaseModel):
    heard: str
    score: float
    ok: bool
    words: list[WordHit]


def transcribe_clip(key: str) -> str:
    """Runs one short clip through the audio service. Split out so tests can replace it."""
    r = httpx.post(
        f"{get_settings().audio_url}/v1/analyze",
        json={"language": "en", "segments": [{"start_ms": 0, "files": [key]}]},
        timeout=60,
    )
    r.raise_for_status()
    return " ".join(w["text"].strip() for w in r.json().get("words", [])).strip()


async def _hear(request: Request, user, sub: str) -> str:
    """Saves one short recording, transcribes it with the local Whisper and deletes it."""
    data = await request.body()
    if not data:
        raise api_error(422, "empty_audio", "Empty recording")
    if len(data) > MAX_SAY_BYTES:
        raise api_error(413, "audio_too_large", "Recording too long")
    mime = (request.headers.get("content-type") or "audio/webm").split(";")[0].strip()
    folder = Path(get_settings().audio_dir) / str(user.id) / sub
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}.{EXT.get(mime, 'bin')}"
    (folder / name).write_bytes(data)
    try:
        return transcribe_clip(f"{user.id}/{sub}/{name}")
    except (httpx.HTTPError, ValueError, KeyError):
        raise api_error(503, "audio_unavailable", "Could not transcribe right now")
    finally:
        (folder / name).unlink(missing_ok=True)  # nothing kept: only the comparison matters


@router.post("/review/{item_id}/say", response_model=SayOut)
async def say_it(item_id: uuid.UUID, request: Request, user: CurrentUser, db: DB):
    """"Say it again": the learner records the better sentence; we transcribe it with the same
    local Whisper as evaluations and show which words came through. Grading stays with the learner."""
    it = get_owned(db, ReviewItem, item_id, user, "Review item")
    if it.category == "pronunciation":
        # Pronunciation cards: the watched words must come through clearly (no prompt, confidence).
        from ..pronounce import assess
        from .shadowing import hear_sentence

        res = assess(it.better, await hear_sentence(request, user, f"review-{it.id}"))
        watched = set(it.said.split(", "))
        hits = [
            WordHit(w=w["w"], hit=w["status"] == "good", fix=w["w"].strip(".,!?;:\"“”()") in watched) for w in res["words"]
        ]
        ok = all(h.hit for h in hits if h.fix)
        return SayOut(heard=res["heard"], score=round(res["scores"]["words"] / 100, 2), ok=ok, words=hits)
    heard = await _hear(request, user, f"review-{it.id}")
    return SayOut(heard=heard, **compare(it.better, heard, it.said))


class DrillOut(BaseModel):
    heard: str
    ok: bool
    targets: list[WordHit]


@router.post("/drill/check", response_model=DrillOut)
async def drill_check(request: Request, user: CurrentUser, targets: list[str] = Query(default_factory=list, max_length=6)):
    """Drill answer: free speech, so only the target words or phrases are checked (each one must be
    heard, in its own order). The tip's model answer stays on screen for the learner to compare."""
    heard = await _hear(request, user, "drill")
    said = words(heard)
    hits = []
    for t in targets[:6]:
        tw = words(t[:60])
        hit = bool(tw) and any(said[i : i + len(tw)] == tw for i in range(len(said) - len(tw) + 1))
        hits.append(WordHit(w=t[:60], hit=hit, fix=True))
    return DrillOut(heard=heard, ok=bool(hits) and all(h.hit for h in hits), targets=hits)


class UsageOut(BaseModel):
    month_usd: float
    voice_usd: float
    evaluation_usd: float
    budget_usd: float
    cheap: bool
    cheap_from_usd: float


@router.get("/usage", response_model=UsageOut)
def usage(user: CurrentUser, db: DB):
    """Estimated spend this calendar month and whether cheap mode is on."""
    sp = month_spend(db, user.id, get_settings())
    return UsageOut(
        month_usd=round(sp.total, 2),
        voice_usd=round(sp.voice, 2),
        evaluation_usd=round(sp.evaluation, 2),
        budget_usd=sp.budget,
        cheap=sp.cheap,
        cheap_from_usd=round(sp.budget * CHEAP_FROM, 2),
    )


class DayUsd(BaseModel):
    day: int
    usd: float


class MonthUsd(BaseModel):
    month: str
    usd: float


class AccountSpend(BaseModel):
    email: str
    month_usd: float
    own_keys: bool
    server_keys: bool


class UsageDetailOut(UsageOut):
    days: list[DayUsd]
    voice_minutes: float
    llm_tokens: int
    sessions: int
    previous: list[MonthUsd]
    # Who pays: "own" (the learner's key), "server" (the owner's .env) or "none", per provider.
    paid_by: dict[str, str]
    # Owner only: every account's spend this month, to see who uses what.
    accounts: list[AccountSpend] | None = None


@router.get("/usage/detail", response_model=UsageDetailOut)
def usage_detail(user: CurrentUser, db: DB):
    """The Gastos screen: this month by day and kind, the last 3 months, and who pays."""
    from .. import budget, keys
    from ..models import User, UserApiKey

    s = get_settings()
    base = usage(user, db)
    d = budget.detail(db, user.id, s)
    accounts = None
    if user.server_keys:
        spends = dict(budget.everyone(db, s))
        with_keys = set(db.scalars(select(UserApiKey.user_id).distinct()))
        users = db.scalars(select(User).order_by(User.created_at)).all()
        accounts = sorted(
            (
                AccountSpend(
                    email=u.email,
                    month_usd=round(spends[u.id].total, 2) if u.id in spends else 0.0,
                    own_keys=u.id in with_keys,
                    server_keys=u.server_keys,
                )
                for u in users
            ),
            key=lambda a: -a.month_usd,
        )
    return UsageDetailOut(**base.model_dump(), **d, paid_by=keys.source(db, user, s), accounts=accounts)

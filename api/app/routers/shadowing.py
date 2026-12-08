"""Shadowing and word-by-word pronunciation.

GET  /v1/shadowing                  today's round of phrases (see app/shadowing.py)
GET  /v1/shadowing/{id}/audio       the model voice for one phrase (WAV, cached)
POST /v1/shadowing/{id}/attempt     the learner's recording -> words, rhythm, intonation, tips

Words that don't come through become "pronunciation" cards in the review deck, which come back
first in later rounds until they're said clearly."""

from __future__ import annotations

import json
import uuid
from datetime import timedelta
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, Query, Request, Response
from sqlalchemy import func, select

from .. import keys, shadowing, tts
from ..budget import month_spend
from ..config import get_settings
from ..deps import DB, CurrentUser, api_error
from ..models import Profile, ReviewItem, ShadowAttempt, StudyWeek, UsageRecord
from ..pronounce import assess, word_times
from ..session_state import now
from ..i18n import tr
from ..skills import skill_name
from .progress import MAX_SAY_BYTES, grade
from .sessions import EXT

router = APIRouter(tags=["shadowing"])


def analyze(key: str) -> dict[str, Any]:
    """One short recording through the audio service (/v1/pronounce). Split out for tests."""
    r = httpx.post(f"{get_settings().audio_url}/v1/pronounce", json={"file": key, "language": "en"}, timeout=60)
    r.raise_for_status()
    return r.json()


def model_analysis(speech: tts.Speech) -> dict[str, Any] | None:
    """The model voice's own words and pitch, computed once per phrase and cached next to the WAV."""
    cache = speech.path.with_suffix(".json")
    if cache.exists():
        try:
            return json.loads(cache.read_text())
        except ValueError:
            pass
    try:
        a = analyze(speech.key)
    except (httpx.HTTPError, ValueError):
        return None
    cache.write_text(json.dumps(a))
    return a


async def save_recording(request: Request, user, sub: str) -> tuple[Path, str]:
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
    return folder / name, f"{user.id}/{sub}/{name}"


async def hear_sentence(request: Request, user, sub: str) -> dict[str, Any]:
    """Saves, analyzes and deletes one recording: nothing is kept but the result."""
    path, key = await save_recording(request, user, sub)
    try:
        return analyze(key)
    except (httpx.HTTPError, ValueError, KeyError):
        raise api_error(503, "audio_unavailable", "Could not analyze the recording right now")
    finally:
        path.unlink(missing_ok=True)


def _focus(db, user_id) -> str | None:
    return db.scalar(
        select(StudyWeek.focus).where(StudyWeek.user_id == user_id, StudyWeek.closed_at.is_(None)).order_by(StudyWeek.started_at.desc()).limit(1)
    )


def today_count(db, user_id) -> int:
    start = now().replace(hour=0, minute=0, second=0, microsecond=0)
    return db.scalar(
        select(func.count(func.distinct(ShadowAttempt.phrase_id))).where(ShadowAttempt.user_id == user_id, ShadowAttempt.created_at >= start)
    ) or 0


def due_pronunciation(db, user_id) -> int:
    return db.scalar(
        select(func.count()).select_from(ReviewItem).where(
            ReviewItem.user_id == user_id, ReviewItem.status == "active", ReviewItem.category == "pronunciation", ReviewItem.due_at <= now()
        )
    ) or 0


@router.get("/shadowing")
def round_(user: CurrentUser, db: DB, item: str | None = Query(None, max_length=60)) -> dict[str, Any]:
    profile = db.get(Profile, user.id)
    if profile is None:
        raise api_error(404, "no_profile", "Finish onboarding first")
    s = keys.effective(db, user, get_settings())  # the learner's own keys (or the server's for the owner)
    focus = _focus(db, user.id)
    items = shadowing.pick(db, profile, focus=focus, only=item)
    week_ago = now() - timedelta(days=7)
    avg = db.scalar(select(func.avg(ShadowAttempt.overall)).where(ShadowAttempt.user_id == user.id, ShadowAttempt.created_at >= week_ago))
    return {
        "voice": tts.provider(s),
        "focus": focus,
        "focus_name": skill_name(focus),
        "phrases": [i.dict() for i in items],
        "today": today_count(db, user.id),
        "due_words": due_pronunciation(db, user.id),
        "week_avg": round(avg) if avg is not None else None,
    }


@router.get("/shadowing/{phrase_id}/audio")
def phrase_audio(phrase_id: str, user: CurrentUser, db: DB):
    item = shadowing.resolve(db, user.id, phrase_id)
    if item is None:
        raise api_error(404, "not_found", "Phrase not found")
    s = keys.effective(db, user, get_settings())
    hit = tts.cached(item.text, s)
    if hit is None:
        if tts.provider(s) == "browser":
            raise api_error(409, "browser_voice", "No voice key: use the browser's voice")
        spend = month_spend(db, user.id, s)
        if spend.budget > 0 and spend.total >= spend.budget:
            raise api_error(409, "over_budget", "Monthly budget used up: use the browser's voice")
        try:
            hit = tts.speak(item.text, s)
        except tts.TtsUnavailable as e:
            raise api_error(503, "tts_unavailable", str(e))
        db.add(UsageRecord(user_id=user.id, provider=hit.provider, kind="tts_seconds", quantity=hit.seconds))
        db.commit()
    return Response(content=hit.path.read_bytes(), media_type="audio/wav", headers={"Cache-Control": "private, max-age=86400"})


def _card_for(db, user_id, text: str) -> ReviewItem | None:
    return db.scalar(
        select(ReviewItem).where(
            ReviewItem.user_id == user_id, ReviewItem.category == "pronunciation", ReviewItem.status == "active", ReviewItem.better == text
        ).limit(1)
    )


def _why(res: dict[str, Any]) -> str:
    parts = []
    for w in res["words"]:
        if w["status"] == "missed" and w["heard"]:
            parts.append(tr(f"“{w['w']}” sonó como “{w['heard']}”", f"“{w['w']}” sounded like “{w['heard']}”"))
        elif w["status"] == "missed":
            parts.append(tr(f"“{w['w']}” no se escuchó", f"“{w['w']}” wasn't heard"))
        elif w["status"] == "unclear":
            parts.append(tr(f"“{w['w']}” no quedó clara", f"“{w['w']}” wasn't clear"))
    return ("; ".join(parts[:3]) + ".")[:400] if parts else tr("Practica estas palabras.", "Practice these words.")


@router.post("/shadowing/{phrase_id}/attempt")
async def attempt(phrase_id: str, request: Request, user: CurrentUser, db: DB) -> dict[str, Any]:
    item = shadowing.resolve(db, user.id, phrase_id)
    if item is None:
        raise api_error(404, "not_found", "Phrase not found")
    mine = await hear_sentence(request, user, "shadow")
    s = get_settings()
    speech = tts.cached(item.text, s)
    model = model_analysis(speech) if speech else None
    res = assess(item.text, mine, model)
    res["model_times"] = word_times(item.text, model) if model else None
    sc = res["scores"]
    db.add(
        ShadowAttempt(
            user_id=user.id, phrase_id=phrase_id, text=item.text, overall=sc["overall"], scores=sc, weak=res["weak"], heard=res["heard"][:2000]
        )
    )

    # The review deck: a pronunciation card graded by this try, or a new one for words that
    # didn't come through. A card made minutes ago and fixed right away is dropped.
    card = db.get(ReviewItem, uuid.UUID(item.review_id)) if item.source == "pronunciation" and item.review_id else _card_for(db, user.id, item.text)
    watched = set(card.said.split(", ")) if card else set()
    ok_words = {w["w"].strip(".,!?;:\"“”()") for w in res["words"] if w["status"] == "good"}
    res["card"] = None
    if card is not None and card.status == "active":
        fixed = watched <= ok_words
        if card.reps == 0 and fixed and now() - card.created_at < timedelta(hours=2):
            db.delete(card)
            res["card"] = "fixed"
        elif card.due_at <= now() or item.source == "pronunciation":
            grade(card, "good" if fixed else "again")
            res["card"] = "good" if fixed else "again"
    elif res["weak"]:
        db.add(
            ReviewItem(
                user_id=user.id, category="pronunciation", said=", ".join(res["weak"][:3]), better=item.text,
                why=_why(res), severity=1, due_at=now() + timedelta(days=1),
            )
        )
        res["card"] = "added"
    db.commit()
    res["today"] = today_count(db, user.id)
    return res

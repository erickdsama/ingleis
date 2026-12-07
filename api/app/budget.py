"""Monthly spend per learner and the cheap mode it triggers.

Spend is estimated from usage_records with list prices: voice minutes (price per provider, see
voice.available) and evaluation tokens (Claude, priced by model id). Once a learner reaches
CHEAP_FROM of MONTHLY_BUDGET_USD in the calendar month (UTC), new sessions use the cheapest voice
and evaluations use EVAL_MODEL_CHEAP. Nothing is ever blocked: practice keeps working.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import Settings
from .models import UsageRecord

CHEAP_FROM = 0.8

# USD per million tokens (input, output). Claude list prices, Dec 2026.
LLM_PRICES: dict[str, tuple[float, float]] = {
    "claude-opus-5-5": (4.0, 20.0),
    "claude-sonnet-5-5": (2.0, 10.0),
    "claude-haiku-5-5": (1.0, 5.0),
}
LLM_DEFAULT = LLM_PRICES["claude-opus-5-5"]  # unknown Claude model: assume the dearest we use

# USD per active minute, measured in the lab (Dec 2026, 8-min sessions); mirrors voice.available().
VOICE_PRICES: dict[str, float] = {"gpt_live": 0.05, "realtime_mini": 0.025, "gemini_live": 0.045, "fake": 0.0}


def month_start(now: datetime | None = None) -> datetime:
    n = now or datetime.now(timezone.utc)
    return n.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


# USD per second of model voice for shadowing (text to speech); mirrors tts.PRICE_PER_SECOND.
TTS_PRICES: dict[str, float] = {"gemini_tts": 25 * 18 / 1_000_000, "openai_tts": 0.015 / 60}
VOICE_KINDS = ("voice_minutes", "tts_seconds")


def _price(provider: str, kind: str, qty: float) -> float:
    if kind == "tts_seconds":
        return qty * TTS_PRICES.get(provider, 0.0)
    if kind == "voice_minutes":
        return qty * VOICE_PRICES.get(provider, 0.05)
    if kind in ("llm_input_tokens", "llm_output_tokens"):
        if provider in ("fake", ""):
            return 0.0
        inp, out = LLM_PRICES.get(provider, LLM_DEFAULT)
        return qty / 1_000_000 * (inp if kind == "llm_input_tokens" else out)
    return 0.0


@dataclass
class Spend:
    voice: float
    evaluation: float
    budget: float

    @property
    def total(self) -> float:
        return self.voice + self.evaluation

    @property
    def cheap(self) -> bool:
        return self.budget > 0 and self.total >= self.budget * CHEAP_FROM


def month_spend(db: Session, user_id: uuid.UUID, settings: Settings, now: datetime | None = None) -> Spend:
    rows = db.execute(
        select(UsageRecord.provider, UsageRecord.kind, func.sum(UsageRecord.quantity))
        .where(UsageRecord.user_id == user_id, UsageRecord.created_at >= month_start(now))
        .group_by(UsageRecord.provider, UsageRecord.kind)
    ).all()
    voice = sum(_price(p, k, q or 0) for p, k, q in rows if k in VOICE_KINDS)
    ev = sum(_price(p, k, q or 0) for p, k, q in rows if k not in VOICE_KINDS)
    return Spend(voice=round(voice, 4), evaluation=round(ev, 4), budget=settings.monthly_budget_usd)

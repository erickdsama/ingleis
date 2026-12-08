import uuid

from app import queue, voice
from app.budget import _price
from app.config import Settings
from app.db import SessionLocal
from app.models import PracticeSession, UsageRecord

C = {"client_id": "web-test-1"}


def test_prices():
    assert _price("gpt_live", "voice_minutes", 10) == 0.5
    assert _price("claude-opus-5-5", "llm_input_tokens", 1_000_000) == 4.0
    assert _price("claude-sonnet-5-5", "llm_output_tokens", 100_000) == 1.0
    assert _price("fake", "llm_output_tokens", 100_000) == 0.0


def test_cheap_voice_is_the_cheapest_configured():
    s = Settings(openai_api_key="k", gemini_api_key="g", voice_provider="auto")
    assert voice.choose(s).id == "gpt_live"
    assert voice.choose(s, cheap=True).id == "realtime_mini"


def _add_usage(user_id, provider, kind, qty):
    with SessionLocal() as db:
        db.add(UsageRecord(user_id=user_id, provider=provider, kind=kind, quantity=qty))
        db.commit()


def test_usage_and_cheap_mode(api, auth):
    sid = api.post("/v1/sessions", json={"mode": "free"}, headers=auth).json()["id"]
    with SessionLocal() as db:
        user_id = db.get(PracticeSession, uuid.UUID(sid)).user_id

    u = api.get("/v1/usage", headers=auth).json()
    assert u == {"month_usd": 0.0, "voice_usd": 0.0, "evaluation_usd": 0.0, "budget_usd": 50.0, "cheap": False, "cheap_from_usd": 40.0}

    _add_usage(user_id, "gpt_live", "voice_minutes", 600)  # $30
    _add_usage(user_id, "claude-opus-5-5", "llm_output_tokens", 600_000)  # $12
    u = api.get("/v1/usage", headers=auth).json()
    assert u["voice_usd"] == 30.0 and u["evaluation_usd"] == 12.0 and u["cheap"] is True

    # The next evaluation is queued in cheap mode, and the voice minutes of the session are recorded.
    api.post(f"/v1/sessions/{sid}/start", json=C, headers=auth)
    api.post(f"/v1/sessions/{sid}/heartbeat", json=C | {"status": "live"}, headers=auth)
    api.post(f"/v1/sessions/{sid}/finish", json=C | {"user_speech_ms": 1000, "tutor_speech_ms": 1000}, headers=auth)
    jobs = [j for j in queue.memory_jobs if j["session_id"] == sid]
    assert jobs and jobs[-1]["cheap"] is True


def test_local_mode_is_free_and_cheap_mode_picks_it():
    assert _price("local", "voice_minutes", 60) == 0.0
    assert _price("local/qwen3.5:9b", "llm_input_tokens", 5_000_000) == 0.0
    s = Settings(_env_file=None, openai_api_key="k", local_voice=True)
    assert voice.choose(s).id == "gpt_live"  # keys still win with auto
    assert voice.choose(s, cheap=True).id == "local"
    only_local = Settings(_env_file=None, local_voice=True)
    assert [p.id for p in voice.available(only_local)] == ["local"]
    assert voice.choose(Settings(_env_file=None, openai_api_key="k", local_voice=True, voice_provider="local")).id == "local"

import pytest

from app.config import get_settings
from tests.conftest import signup

C = {"client_id": "web-test-1"}


@pytest.fixture(autouse=True)
def tmp_audio(tmp_path, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "audio_dir", str(tmp_path / "audio"))
    # No keys in tests: the fake voice, unless a test sets one.
    monkeypatch.setattr(s, "openai_api_key", None)
    monkeypatch.setattr(s, "gemini_api_key", None)
    monkeypatch.setattr(s, "voice_provider", "auto")


def onboarded(api, auth, **profile):
    body = {"role": "ER nurse", "goal": "other", "goal_detail": "explain treatments to patients", "comfort": "freeze",
            "level_declared": "A2", "interests": ["health"], "finish_onboarding": True} | profile
    assert api.patch("/v1/profile", json=body, headers=auth).status_code == 200


def test_server_picks_a_plan_from_the_profile(api, auth):
    onboarded(api, auth)
    for mode in ("situation", "structures", "story", "free"):
        s = api.post("/v1/sessions", json={"mode": mode, "planned_minutes": 15}, headers=auth).json()
        assert s["plan"]["title"], mode
    sit = api.post("/v1/sessions", json={"mode": "situation"}, headers=auth).json()
    assert "ER nurse" in sit["plan"]["scenario"]
    diag = api.post("/v1/sessions", json={"mode": "diagnostic", "planned_minutes": 30}, headers=auth).json()
    assert diag["planned_minutes"] == 5


def test_full_lifecycle_with_fake_voice(api, auth):
    onboarded(api, auth)
    sid = api.post("/v1/sessions", json={"mode": "structures", "planned_minutes": 10}, headers=auth).json()["id"]
    st = api.post(f"/v1/sessions/{sid}/start", json=C, headers=auth)
    assert st.status_code == 200, st.text
    out = st.json()
    assert out["credential"]["provider"] == "fake" and out["credential"]["extra"]["script"]
    assert out["segment"] == 1 and out["remaining_ms"] == 600_000
    assert out["session"]["status"] == "connecting"

    assert api.post(f"/v1/sessions/{sid}/connected", json=C, headers=auth).json()["status"] == "live"
    hb = api.post(f"/v1/sessions/{sid}/heartbeat", json=C, headers=auth).json()
    assert hb["status"] == "live" and not hb["should_finish"]

    ev = {"events": [{"type": "tutor_turn", "t_ms": 1000, "payload": {"text": "Hi! What would you suggest?"}}]}
    assert api.post(f"/v1/sessions/{sid}/events", json=C | ev, headers=auth).status_code == 204
    a = api.put(f"/v1/sessions/{sid}/audio?segment=1&seq=0&segment_start_ms=0", content=b"abc",
                headers=auth | {"Content-Type": "audio/webm;codecs=opus"})
    assert a.status_code == 204
    # Same piece again overwrites instead of duplicating.
    assert api.put(f"/v1/sessions/{sid}/audio?segment=1&seq=0&segment_start_ms=0", content=b"abcd",
                   headers=auth | {"Content-Type": "audio/webm"}).status_code == 204

    # Another tab can't drive it while this one is alive.
    other = {"client_id": "web-other"}
    assert api.post(f"/v1/sessions/{sid}/heartbeat", json=other, headers=auth).status_code == 409
    assert api.post(f"/v1/sessions/{sid}/start", json=other, headers=auth).status_code == 409

    # Network drop: pause, then resume with the last tutor lines in the prompt.
    assert api.post(f"/v1/sessions/{sid}/pause", json=C | {"reason": "network"}, headers=auth).json()["status"] == "paused"
    again = api.post(f"/v1/sessions/{sid}/start", json=C, headers=auth).json()
    assert again["segment"] == 2

    api.post(f"/v1/sessions/{sid}/connected", json=C, headers=auth)
    done = api.post(f"/v1/sessions/{sid}/finish", json=C | {"user_speech_ms": 300_000, "tutor_speech_ms": 120_000}, headers=auth).json()
    # Finishing hands the session to the evaluator (one job, even if finish is sent twice).
    from app import queue

    assert done["status"] == "evaluating" and done["user_speech_ms"] == 300_000 and done["ended_at"]
    assert api.post(f"/v1/sessions/{sid}/finish", json=C, headers=auth).json()["status"] == "evaluating"
    assert [j for j in queue.memory_jobs if j["session_id"] == sid] == [{"kind": "evaluate_session", "session_id": sid, "cheap": False}]
    assert api.get(f"/v1/sessions/{sid}/evaluation", headers=auth).json()["status"] == "queued"
    assert [s["id"] for s in api.get("/v1/sessions", headers=auth).json()] == [sid]
    # Closed sessions take no more events.
    assert api.post(f"/v1/sessions/{sid}/events", json=C | ev, headers=auth).status_code == 409


def test_resume_prompt_carries_last_tutor_lines(api, auth, monkeypatch):
    onboarded(api, auth)
    seen = {}

    def fake_mint(settings, provider, *, instructions, relay_url, **_):
        seen["instructions"] = instructions
        from app.voice import fake_credential
        return fake_credential()

    monkeypatch.setattr("app.routers.sessions.voice.mint", fake_mint)
    sid = api.post("/v1/sessions", json={"mode": "free"}, headers=auth).json()["id"]
    api.post(f"/v1/sessions/{sid}/start", json=C, headers=auth)
    assert "ER nurse" in seen["instructions"] and "simple, common words" in seen["instructions"]
    assert "resuming" not in seen["instructions"]
    api.post(f"/v1/sessions/{sid}/connected", json=C, headers=auth)
    ev = {"events": [{"type": "tutor_turn", "t_ms": 500, "payload": {"text": "So how was your shift?"}}]}
    api.post(f"/v1/sessions/{sid}/events", json=C | ev, headers=auth)
    import time

    time.sleep(0.01)
    api.post(f"/v1/sessions/{sid}/pause", json=C, headers=auth)
    api.post(f"/v1/sessions/{sid}/start", json=C, headers=auth)
    assert "resuming" in seen["instructions"] and "So how was your shift?" in seen["instructions"]


def test_first_connect_failure_goes_back_to_created(api, auth):
    sid = api.post("/v1/sessions", json={"mode": "free"}, headers=auth).json()["id"]
    api.post(f"/v1/sessions/{sid}/start", json=C, headers=auth)
    assert api.post(f"/v1/sessions/{sid}/connect-failed", json=C, headers=auth).json()["status"] == "created"
    assert api.post(f"/v1/sessions/{sid}/finish", json=C, headers=auth).status_code == 409
    assert api.get("/v1/sessions", headers=auth).json() == []


def test_gpt_live_relay_uses_prompt_from_start(api, auth, monkeypatch):
    onboarded(api, auth)
    monkeypatch.setattr(get_settings(), "openai_api_key", "sk-test")
    seen = {}

    def relay(settings, *, instructions, sdp):
        seen.update(instructions=instructions, sdp=sdp)
        return {"session_id": "ls_1", "sdp": "answer"}

    monkeypatch.setattr("app.routers.sessions.voice.gpt_live_session", relay)
    sid = api.post("/v1/sessions", json={"mode": "situation"}, headers=auth).json()["id"]
    # No relay before start.
    assert api.post(f"/v1/sessions/{sid}/gpt-live", json=C | {"sdp": "offer"}, headers=auth).status_code == 409
    cred = api.post(f"/v1/sessions/{sid}/start", json=C, headers=auth).json()["credential"]
    assert cred["provider"] == "gpt_live" and cred["connect_url"] == f"/v1/sessions/{sid}/gpt-live"
    r = api.post(f"/v1/sessions/{sid}/gpt-live", json=C | {"sdp": "offer"}, headers=auth)
    assert r.json() == {"sdp": "answer"}
    assert "ER nurse" in seen["instructions"] and seen["sdp"] == "offer"


def test_sessions_of_others_are_invisible(api, auth):
    sid = api.post("/v1/sessions", json={"mode": "free"}, headers=auth).json()["id"]
    other = signup(api)
    assert api.post(f"/v1/sessions/{sid}/start", json=C, headers=other).status_code == 404
    assert api.put(f"/v1/sessions/{sid}/audio?segment=1&seq=0&segment_start_ms=0", content=b"x", headers=other).status_code == 404

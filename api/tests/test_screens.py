"""Situations picker, custom situations, drill answers and the keys screen."""

from app.config import get_settings
from app.routers import progress
from tests.test_sessions import onboarded


def test_pick_a_situation_or_describe_your_own(api, auth):
    onboarded(api, auth, role="backend developer")
    out = api.get("/v1/situations", headers=auth).json()
    assert out["role"] == "backend developer"
    first = out["items"][0]
    assert first["who"] and first["minutes"] > 0

    s = api.post("/v1/sessions", json={"mode": "situation", "plan": {"situation": "delay"}}, headers=auth).json()
    assert s["plan"]["situation"] == "delay" and "backend developer" in s["plan"]["scenario"]

    s = api.post("/v1/sessions", json={"mode": "situation", "plan": {"custom": "Ask my manager for a raise after the launch"}}, headers=auth).json()
    assert s["plan"]["situation"] == "custom" and "<situation>Ask my manager" in s["plan"]["scenario"]
    assert api.post("/v1/sessions", json={"mode": "situation", "plan": {"custom": "hi"}}, headers=auth).status_code == 422


def test_drill_checks_target_words(api, auth, monkeypatch, tmp_path):
    onboarded(api, auth)
    monkeypatch.setattr(get_settings(), "audio_dir", str(tmp_path))
    monkeypatch.setattr(progress, "transcribe_clip", lambda key: "I've been using Go since 2022.")
    r = api.post("/v1/drill/check?targets=since&targets=I have been", content=b"audio", headers=auth | {"Content-Type": "audio/webm"}).json()
    assert r["ok"] and [t["hit"] for t in r["targets"]] == [True, True]
    r = api.post("/v1/drill/check?targets=for", content=b"audio", headers=auth | {"Content-Type": "audio/webm"}).json()
    assert not r["ok"] and r["heard"].startswith("I've")
    assert list(tmp_path.rglob("*.webm")) == []


def test_setup_shows_keys_without_values(api, auth, monkeypatch):
    onboarded(api, auth)
    monkeypatch.setattr(get_settings(), "anthropic_api_key", "sk-ant-secret")
    r = api.get("/v1/setup", headers=auth)
    keys = {k["id"]: k["ok"] for k in r.json()["keys"]}
    assert keys["anthropic"] is True
    assert "sk-ant-secret" not in r.text
    assert r.json()["voice"]["id"]

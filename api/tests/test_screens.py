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


def test_review_replays_own_audio(api, auth, monkeypatch, tmp_path):
    from tests.test_progress import worker_done
    from tests.test_sessions import C

    onboarded(api, auth)
    monkeypatch.setattr(get_settings(), "audio_dir", str(tmp_path))
    sid = api.post("/v1/sessions", json={"mode": "free"}, headers=auth).json()["id"]
    api.post(f"/v1/sessions/{sid}/start", json=C, headers=auth)
    api.post(f"/v1/sessions/{sid}/connected", json=C, headers=auth)
    for seg, seq, start in [(1, 0, 0), (1, 1, 0), (2, 0, 30_000)]:
        r = api.put(f"/v1/sessions/{sid}/audio?segment={seg}&seq={seq}&segment_start_ms={start}", content=b"x", headers=auth | {"Content-Type": "audio/webm"})
        assert r.status_code == 204
    api.post(f"/v1/sessions/{sid}/finish", json=C | {"user_speech_ms": 200_000, "tutor_speech_ms": 100_000}, headers=auth)
    worker_done(sid, corrections=[("past_simple", "Yesterday I go.", "Yesterday I went.")])
    item = api.get("/v1/review", headers=auth).json()["items"][0]
    assert item["has_audio"] is True

    calls = []
    monkeypatch.setattr(progress, "fetch_clip", lambda files, off, dur: calls.append((files, off, dur)) or b"RIFFwav")
    r = api.get(f"/v1/review/{item['id']}/audio", headers=auth)
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav" and r.content == b"RIFFwav"
    files, off, _ = calls[0]
    # t_ms 2000 falls in segment 1 (both chunks, in order), starting a bit before the moment.
    assert [f.split("/")[-1] for f in files] == ["001-00000.webm", "001-00001.webm"] and off == 800

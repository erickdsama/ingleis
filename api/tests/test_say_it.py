import pytest

from app.routers import progress
from app.say_it import compare
from tests.test_progress import finished_session, worker_done
from tests.test_sessions import onboarded


def test_compare_is_forgiving():
    r = compare("I'm working on the new release.", "i am working on the new release")
    assert r["ok"] and r["score"] == 1.0
    # 5 of 6 words, but the missed one is the correction itself.
    r = compare("Yesterday I went to the office.", "yesterday I go to the office", said="Yesterday I go to the office.")
    assert r["score"] == 0.83 and not r["ok"]
    assert [w["w"] for w in r["words"] if not w["hit"]] == ["went"]
    assert [w["w"] for w in r["words"] if w["fix"]] == ["went"]
    # A slip outside the fix is fine.
    assert compare("Yesterday I went to the office.", "yesterday I went to office", said="Yesterday I go to the office.")["ok"]
    assert compare("Hello there friend.", "")["score"] == 0.0


@pytest.fixture
def card(api, auth):
    onboarded(api, auth)
    sid = finished_session(api, auth)
    worker_done(sid, corrections=[("past_simple", "Yesterday I go to work.", "Yesterday I went to work.")])
    return api.get("/v1/review", headers=auth).json()["items"][0]


def test_say_it_again(api, auth, card, monkeypatch, tmp_path):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "audio_dir", str(tmp_path))
    seen = {}

    def fake(key):
        seen["key"] = key
        assert (tmp_path / key).exists()  # the clip is on disk while the audio service reads it
        return "Yesterday I went to work"

    monkeypatch.setattr(progress, "transcribe_clip", fake)
    r = api.post(f"/v1/review/{card['id']}/say", content=b"\x1a\x45audio", headers=auth | {"Content-Type": "audio/webm"})
    assert r.status_code == 200, r.text
    assert r.json()["ok"] is True and r.json()["heard"] == "Yesterday I went to work"
    assert seen["key"].endswith(".webm") and not (tmp_path / seen["key"]).exists()  # not kept


def test_say_it_audio_down(api, auth, card, monkeypatch, tmp_path):
    import httpx

    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "audio_dir", str(tmp_path))

    def down(_key):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(progress, "transcribe_clip", down)
    r = api.post(f"/v1/review/{card['id']}/say", content=b"x", headers=auth | {"Content-Type": "audio/mp4"})
    assert r.status_code == 503 and r.json()["detail"]["code"] == "audio_unavailable"
    assert api.post(f"/v1/review/{card['id']}/say", content=b"", headers=auth).status_code == 422

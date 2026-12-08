"""Uploaded meetings: upload, voices to pick from, the choice (which deletes the recording and keeps
only the learner's lines), retry and delete. The Go worker's part is simulated by writing the rows
it would write."""

import uuid
from datetime import timedelta
from pathlib import Path

import pytest

from app import queue
from app.config import get_settings
from app.db import SessionLocal
from app.models import Evaluation, Meeting, PracticeSession
from app.routers import meetings as meetings_router
from app.routers.meetings import keep_learner_lines
from app.session_state import now
from tests.conftest import signup


@pytest.fixture(autouse=True)
def audio_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), "audio_dir", str(tmp_path))
    queue.memory_jobs.clear()
    return tmp_path


def upload(api, auth, data=b"fake m4a bytes", mime="audio/mp4", title="Standup"):
    return api.post(f"/v1/meetings?title={title}", content=data, headers=auth | {"Content-Type": mime})


LINES = [
    {"start_ms": 0, "end_ms": 4000, "text": "So, what is the status of the release?", "speaker": 0, "words": []},
    {"start_ms": 4500, "end_ms": 9000, "text": "Yesterday we finish the tests", "speaker": 1, "words": [{"text": "Yesterday", "start_ms": 4500, "end_ms": 5000, "prob": 1}]},
    {"start_ms": 9200, "end_ms": 10000, "text": "and we deploy today", "speaker": 1, "words": []},
    {"start_ms": 11000, "end_ms": 15000, "text": "Great. Any risk?", "speaker": 0, "words": []},
    {"start_ms": 15500, "end_ms": 16000, "text": "Mm-hm", "speaker": 2, "words": []},
    {"start_ms": 16500, "end_ms": 20000, "text": "I think no, the risk is small", "speaker": 1, "words": []},
]
SPEAKERS = [
    {"id": 0, "talk_ms": 8000, "lines": 2, "sample_start_ms": 0, "sample_end_ms": 4000, "sample_text": "So, what is the status of the release?", "distance": 1.9},
    {"id": 1, "talk_ms": 9800, "lines": 3, "sample_start_ms": 4500, "sample_end_ms": 9000, "sample_text": "Yesterday we finish the tests", "distance": 0.3},
    {"id": 2, "talk_ms": 500, "lines": 1, "sample_start_ms": 15500, "sample_end_ms": 16000, "sample_text": "Mm-hm", "distance": 1.5},
]


def worker_transcribed(sid: str) -> None:
    with SessionLocal() as db:
        s = db.get(PracticeSession, uuid.UUID(sid))
        m = db.get(Meeting, s.id)
        m.duration_ms, m.transcriber, m.lines, m.speakers, m.guess, m.confident = 600_000, "whisper", LINES, SPEAKERS, 1, True
        s.status = "choose_speaker"
        db.commit()


def test_upload_pick_voice_and_evaluate(api, auth, audio_dir):
    r = upload(api, auth)
    assert r.status_code == 201, r.text
    m = r.json()
    sid = m["session_id"]
    assert m["status"] == "transcribing" and m["title"] == "Standup" and m["bytes"] == 14
    files = list(audio_dir.rglob("*.m4a"))
    assert len(files) == 1 and files[0].read_bytes() == b"fake m4a bytes"
    assert queue.memory_jobs == [{"kind": "transcribe_meeting", "session_id": sid}]
    # It shows in the history like any session.
    assert api.get("/v1/sessions", headers=auth).json()[0]["mode"] == "meeting"

    worker_transcribed(sid)
    m = api.get(f"/v1/meetings/{sid}", headers=auth).json()
    assert m["status"] == "choose_speaker" and m["guess"] == 1 and m["confident"] and m["audio"]
    assert [s["sample_text"] for s in m["speakers"]][1] == "Yesterday we finish the tests"
    assert len(m["lines"]) == 6 and "words" not in m["lines"][0]

    # Unknown voices are refused.
    assert api.post(f"/v1/meetings/{sid}/choose", json={"speakers": [7]}, headers=auth).status_code == 422
    # Voice 1 is the learner; their last line was someone else after all.
    r = api.post(f"/v1/meetings/{sid}/choose", json={"speakers": [1], "exclude": [5]}, headers=auth)
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["status"] == "evaluating" and m["chosen"] == [1] and not m["audio"] and m["lines"] == [] and m["guess"] is None
    assert all(s["sample_text"] is None for s in m["speakers"])
    assert not list(audio_dir.rglob("*.m4a")), "the recording is deleted once the voice is picked"
    assert queue.memory_jobs[-1] == {"kind": "evaluate_session", "session_id": sid, "cheap": False}

    with SessionLocal() as db:
        mt = db.get(Meeting, uuid.UUID(sid))
        s = db.get(PracticeSession, uuid.UUID(sid))
        assert mt.file_key is None and mt.audio_deleted_at is not None
        # Learner lines plus one context line before them; other voices' samples are gone.
        assert [(ln["who"], ln["text"]) for ln in mt.lines] == [
            ("other", "So, what is the status of the release?"),
            ("learner", "Yesterday we finish the tests"),
            ("learner", "and we deploy today"),
        ]
        assert mt.lines[1]["words"][0]["text"] == "Yesterday"
        assert all("sample_text" not in sp for sp in mt.speakers)
        assert s.user_speech_ms == 5300 and s.tutor_speech_ms == 4000 + 4000 + 500 + 3500
        assert db.get(Evaluation, s.id).status == "queued"

    # Choosing twice is refused.
    assert api.post(f"/v1/meetings/{sid}/choose", json={"speakers": [1]}, headers=auth).status_code == 409


def test_keep_learner_lines_context_is_short():
    long = {"start_ms": 0, "end_ms": 60_000, "text": " ".join(f"w{i}" for i in range(100)), "speaker": 0}
    mine = {"start_ms": 61_000, "end_ms": 63_000, "text": "Okay, I agree", "speaker": 1, "words": []}
    kept, learner_ms, others_ms = keep_learner_lines([long, mine, long | {"start_ms": 64_000, "end_ms": 70_000}], {1}, set())
    assert kept[0]["who"] == "other" and kept[0]["text"].startswith("… w60 ") and kept[0]["text"].endswith("w99")
    assert len(kept) == 2 and learner_ms == 2000 and others_ms == 66_000


def test_samples_while_choosing(api, auth, monkeypatch):
    sid = upload(api, auth).json()["session_id"]
    calls = []
    monkeypatch.setattr(meetings_router, "fetch_sample", lambda key, off, dur: calls.append((key, off, dur)) or b"RIFFwav")
    assert api.get(f"/v1/meetings/{sid}/speakers/1/audio", headers=auth).status_code == 404  # not transcribed yet
    worker_transcribed(sid)
    r = api.get(f"/v1/meetings/{sid}/speakers/1/audio", headers=auth)
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    key, off, dur = calls[0]
    assert key.endswith(f"/meetings/{sid}.m4a") and off == 4300 and dur == 5000
    # Other people can't hear it.
    assert api.get(f"/v1/meetings/{sid}/speakers/1/audio", headers=signup(api)).status_code == 404


def test_recording_is_deleted_after_keep_hours_even_without_a_choice(api, auth, audio_dir):
    sid = upload(api, auth).json()["session_id"]
    worker_transcribed(sid)
    with SessionLocal() as db:
        db.get(Meeting, uuid.UUID(sid)).created_at = now() - timedelta(hours=25)
        db.commit()
    m = api.get(f"/v1/meetings/{sid}", headers=auth).json()
    assert not m["audio"] and not list(audio_dir.rglob("*.m4a"))
    # The learner can still pick from the text.
    assert m["speakers"][1]["sample_text"]
    assert api.get(f"/v1/meetings/{sid}/speakers/1/audio", headers=auth).status_code == 410


def test_never_purged_while_transcribing(api, auth, audio_dir):
    sid = upload(api, auth).json()["session_id"]
    with SessionLocal() as db:
        db.get(Meeting, uuid.UUID(sid)).created_at = now() - timedelta(hours=30)
        db.commit()
    api.get(f"/v1/meetings/{sid}", headers=auth)
    assert list(audio_dir.rglob("*.m4a"))


def test_upload_limits(api, auth, monkeypatch):
    assert upload(api, auth, mime="text/plain").status_code == 415
    assert upload(api, auth, data=b"").status_code == 422
    monkeypatch.setattr(get_settings(), "meeting_max_mb", 0)
    assert upload(api, auth).status_code == 413
    with SessionLocal() as db:
        assert db.query(PracticeSession).count() == 0


def test_retry_after_failed_transcription_and_delete(api, auth, audio_dir):
    sid = upload(api, auth).json()["session_id"]
    with SessionLocal() as db:
        s = db.get(PracticeSession, uuid.UUID(sid))
        s.status = "failed"
        db.get(Meeting, s.id).error = "unreadable: ffmpeg says no"
        db.commit()
    m = api.get(f"/v1/meetings/{sid}", headers=auth).json()
    assert m["error"] == "unreadable"
    # The generic evaluation retry doesn't apply before a voice was picked.
    assert api.post(f"/v1/sessions/{sid}/evaluate", headers=auth).status_code == 409
    r = api.post(f"/v1/meetings/{sid}/retry", headers=auth)
    assert r.status_code == 200 and r.json()["status"] == "transcribing" and r.json()["error"] is None
    assert queue.memory_jobs[-1]["kind"] == "transcribe_meeting"
    # Busy while transcribing; deletable once done.
    assert api.delete(f"/v1/meetings/{sid}", headers=auth).status_code == 409
    worker_transcribed(sid)
    assert api.delete(f"/v1/meetings/{sid}", headers=auth).status_code == 204
    assert not list(audio_dir.rglob("*.m4a"))
    assert api.get(f"/v1/meetings/{sid}", headers=auth).status_code == 404
    assert Path(audio_dir).exists()

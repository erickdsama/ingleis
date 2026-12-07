import base64
import math

import pytest

from app import shadowing, tts
from app.config import get_settings
from app.pronounce import align, assess, substitutions, word_times
from app.routers import shadowing as shadow_router
from tests.test_sessions import onboarded


def words(*spec, gap=80, dur=300, start=200):
    """[(text, prob)] -> audio-service words laid out in time."""
    out, t = [], start
    for text, prob in spec:
        out.append({"text": text, "start_ms": t, "end_ms": t + dur, "prob": prob})
        t += dur + gap
    return out


def pitch_for(ws, contour, hop=10):
    """A pitch track (Hz) where word i sits at contour[i] semitones above 150 Hz."""
    end = ws[-1]["end_ms"] + 200
    hz = [0.0] * (end // hop)
    for w, st in zip(ws, contour):
        for f in range(w["start_ms"] // hop, w["end_ms"] // hop):
            hz[f] = 150 * 2 ** (st / 12)
    return hz


def analysis(ws, contour=None):
    return {"words": ws, "pitch_hz": pitch_for(ws, contour) if contour else [], "hop_ms": 10, "duration_ms": ws[-1]["end_ms"] + 200}


TARGET = "Let me check with the team and get back to you."


def test_clear_sentence_is_all_good():
    a = analysis(words(*[(w, 0.9) for w in "let me check with the team and get back to you".split()]))
    r = assess(TARGET, a)
    assert {w["status"] for w in r["words"]} == {"good"}
    assert r["scores"]["words"] == 100 and r["weak"] == [] and r["scores"]["rhythm"] is None


def test_misheard_and_unclear_words():
    # "check" heard as "chick", "team" heard but Whisper unsure, "back" dropped.
    spec = [("let", .9), ("me", .9), ("chick", .8), ("with", .9), ("the", .9), ("team", .2), ("and", .9), ("get", .9), ("to", .9), ("you", .9)]
    r = assess(TARGET, analysis(words(*spec)))
    by = {w["w"]: w for w in r["words"]}
    assert by["check"]["status"] == "missed" and by["check"]["heard"] == "chick"
    assert by["team"]["status"] == "unclear"
    assert by["back"]["status"] == "missed" and by["back"]["heard"] is None
    assert r["weak"] == ["check", "team", "back"]
    assert 40 < r["scores"]["words"] < 80


def test_function_words_count_half_and_never_become_cards():
    spec = [(w, .9) for w in "let me check with team and get back to you".split()]  # "the" reduced away
    r = assess(TARGET, analysis(words(*spec)))
    assert r["weak"] == [] and r["scores"]["words"] >= 90


def test_rhythm_and_intonation_against_the_model():
    toks = "let me check with the team and get back to you".split()
    contour = [0, 1, 4, 0, -1, 5, 0, 1, 2, 0, -3]
    model = analysis(words(*[(w, .95) for w in toks], gap=40, dur=200), contour)
    same = analysis(words(*[(w, .9) for w in toks], gap=40, dur=210), contour)
    good = assess(TARGET, same, model)
    assert good["scores"]["rhythm"] >= 90 and good["scores"]["intonation"] >= 90
    assert good["pace"]["ratio"] == pytest.approx(1.04, abs=0.05)

    # Twice as slow, a stop after "check", and flat.
    slow_ws = words(*[(w, .9) for w in toks], gap=150, dur=400)
    for w in slow_ws[3:]:
        w["start_ms"] += 700
        w["end_ms"] += 700
    flat = analysis(slow_ws, [0.2 * math.sin(i) for i in range(len(toks))])
    bad = assess(TARGET, flat, model)
    assert bad["scores"]["rhythm"] < 70 and bad["scores"]["intonation"] < 60
    tips = " ".join(bad["tips"])
    assert "lento" in tips and "check" in tips
    assert bad["scores"]["overall"] < good["scores"]["overall"]


def test_nothing_heard():
    r = assess(TARGET, {"words": [], "pitch_hz": []})
    assert r["scores"]["overall"] == 0 and r["tips"]


def test_substitutions_spread_over_the_gap():
    m = align(["a", "x", "y", "b"], ["a", "p", "q", "b"])
    assert substitutions(m, 4) == {1: [1], 2: [2]}


def test_word_times_map_to_displayed_words():
    ws = words(("I'm", .9), ("ready", .9))
    assert word_times("I am ready.", analysis(ws)) == [[200, 500], [200, 500], [580, 880]]


def test_gemini_audio_is_found_and_wrapped():
    pcm = b"\x00\x01" * 24_000  # 1 s at 24 kHz
    resp = {"steps": [{"type": "model_output", "content": [{"type": "audio", "mime_type": "audio/l16", "data": base64.b64encode(pcm).decode()}]}]}
    raw = tts.find_audio(resp)
    assert raw == pcm
    assert tts.wav_seconds(tts.pcm16_wav(raw, 24_000)) == 1.0


def test_bank_is_clean():
    for p in shadowing.BANK:
        assert len(p.text.split()) <= shadowing.MAX_WORDS
        assert p.level in shadowing.LEVEL_ORDER
    assert len({p.id for p in shadowing.BANK}) == len(shadowing.BANK)


@pytest.fixture
def ready(api, auth, monkeypatch, tmp_path):
    s = get_settings()
    monkeypatch.setattr(s, "audio_dir", str(tmp_path))
    monkeypatch.setattr(s, "gemini_api_key", None)
    monkeypatch.setattr(s, "openai_api_key", None)
    onboarded(api, auth)
    return tmp_path


def test_round_without_voice_keys_uses_the_browser(api, auth, ready):
    r = api.get("/v1/shadowing", headers=auth).json()
    assert r["voice"] == "browser" and len(r["phrases"]) == shadowing.ROUND
    pid = r["phrases"][0]["id"]
    a = api.get(f"/v1/shadowing/{pid}/audio", headers=auth)
    assert a.status_code == 409 and a.json()["detail"]["code"] == "browser_voice"
    assert api.get("/v1/shadowing/b-nope/audio", headers=auth).status_code == 404


def test_attempt_makes_a_card_then_fixing_it_drops_it(api, auth, ready, monkeypatch):
    phrase = api.get("/v1/shadowing", headers=auth).json()["phrases"][0]
    toks = [t for w in phrase["text"].split() for t in shadowing_words(w)]
    content = next(t for t in toks if len(t) > 4)
    seen = {}

    def bad(key):
        seen["key"] = key
        assert (ready / key).exists()
        return analysis(words(*[(t, .1 if t == content else .9) for t in toks]))

    monkeypatch.setattr(shadow_router, "analyze", bad)
    r = api.post(f"/v1/shadowing/{phrase['id']}/attempt", content=b"x", headers=auth | {"Content-Type": "audio/webm"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["card"] == "added" and body["today"] == 1 and body["model_times"] is None
    assert not (ready / seen["key"]).exists()  # recording not kept
    deck = api.get("/v1/review", headers=auth).json()
    assert deck["active"] == 1  # due tomorrow, not today

    monkeypatch.setattr(shadow_router, "analyze", lambda key: analysis(words(*[(t, .9) for t in toks])))
    r = api.post(f"/v1/shadowing/{phrase['id']}/attempt", content=b"x", headers=auth | {"Content-Type": "audio/webm"})
    assert r.json()["card"] == "fixed"
    assert api.get("/v1/review", headers=auth).json()["active"] == 0


def test_due_pronunciation_cards_come_first_and_get_graded(api, auth, ready, monkeypatch):
    from datetime import timedelta

    from app.db import SessionLocal
    from app.models import ReviewItem, User
    from app.session_state import now

    with SessionLocal() as db:
        uid = db.query(User).one().id
        db.add(ReviewItem(user_id=uid, category="pronunciation", said="through", better="Can you walk me through it?",
                          why="x", due_at=now() - timedelta(minutes=1), created_at=now() - timedelta(days=2)))
        db.commit()
    r = api.get("/v1/shadowing", headers=auth).json()
    first = r["phrases"][0]
    assert first["source"] == "pronunciation" and first["words"] == ["through"] and r["due_words"] == 1
    monkeypatch.setattr(shadow_router, "analyze", lambda key: analysis(words(*[(t, .9) for t in "can you walk me through it".split()])))
    res = api.post(f"/v1/shadowing/{first['id']}/attempt", content=b"x", headers=auth | {"Content-Type": "audio/webm"}).json()
    assert res["card"] == "good"
    assert api.get("/v1/shadowing", headers=auth).json()["due_words"] == 0


def test_model_voice_is_cached_and_metered(api, auth, ready, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "gemini_api_key", "k")
    calls = []

    def fake_gemini(text, _s):
        calls.append(text)
        return b"\x00\x00" * 48_000  # 2 s of headerless PCM at 24 kHz

    monkeypatch.setattr(tts, "_gemini", fake_gemini)
    pid = api.get("/v1/shadowing", headers=auth).json()["phrases"][0]["id"]
    for _ in range(2):
        a = api.get(f"/v1/shadowing/{pid}/audio", headers=auth)
        assert a.status_code == 200 and a.content[:4] == b"RIFF"
    assert len(calls) == 1  # second time from the cache
    from app.budget import month_spend
    from app.db import SessionLocal
    from app.models import User

    with SessionLocal() as db:
        sp = month_spend(db, db.query(User).one().id, s)
    assert sp.voice == pytest.approx(2 * 25 * 18 / 1_000_000, abs=1e-5)


def shadowing_words(w):
    from app.say_it import words as norm

    return norm(w)

"""Evaluation results, review deck, skill map and planner. The Go worker writes evaluations; here
the rows it would write are inserted directly."""

import uuid
from datetime import timedelta

from app.db import SessionLocal
from app.models import Evaluation, PracticeSession, ReviewItem, SkillScore
from app.session_state import now
from tests.test_sessions import C, onboarded


def finished_session(api, auth, mode="diagnostic") -> str:
    sid = api.post("/v1/sessions", json={"mode": mode}, headers=auth).json()["id"]
    api.post(f"/v1/sessions/{sid}/start", json=C, headers=auth)
    api.post(f"/v1/sessions/{sid}/connected", json=C, headers=auth)
    r = api.post(f"/v1/sessions/{sid}/finish", json=C | {"user_speech_ms": 200_000, "tutor_speech_ms": 100_000}, headers=auth)
    assert r.json()["status"] == "evaluating"
    return sid


def worker_done(sid: str, *, corrections=(), scores=None) -> None:
    """What the worker writes on success."""
    with SessionLocal() as db:
        s = db.get(PracticeSession, uuid.UUID(sid))
        ev = db.get(Evaluation, s.id)
        ev.status = "done"
        ev.transcript = {"duration_ms": 300_000, "turns": [{"speaker": "tutor", "t_ms": 0, "text": "Hi!"}, {"speaker": "learner", "t_ms": 2000, "text": "Yesterday I go to work."}]}
        ev.delivery = {"wpm": 98.5, "filler_per_min": 3.2, "fillers": {"um": 4}, "long_pauses": []}
        ev.caf = {"accuracy": 0.6, "words_per_unit": 7.5}
        ev.content = {"summary_es": "Bien.", "level_estimate": "B1"}
        for i, (skill, said, better) in enumerate(corrections):
            db.add(ReviewItem(user_id=s.user_id, session_id=s.id, skill_key=skill, category="grammar", said=said, better=better, why="Porque sí.", t_ms=2000 + i))
        for k, v in (scores or {}).items():
            db.add(SkillScore(user_id=s.user_id, skill_key=k, score=v, samples=1, errors=1))
        s.status = "evaluated"
        db.commit()


def test_evaluation_results_and_review_deck(api, auth):
    onboarded(api, auth)
    sid = finished_session(api, auth)
    worker_done(sid, corrections=[("past_simple", "Yesterday I go to work.", "Yesterday I went to work."), ("articles", "I am engineer.", "I am an engineer.")])

    ev = api.get(f"/v1/sessions/{sid}/evaluation", headers=auth).json()
    assert ev["status"] == "done" and ev["session_status"] == "evaluated"
    assert [c["skill_name"] for c in ev["corrections"]] == ["Pasado simple", "Artículos (a / the)"]
    assert ev["turns"][1]["speaker"] == "learner" and ev["delivery"]["wpm"] == 98.5

    deck = api.get("/v1/review", headers=auth).json()
    assert deck["due"] == 2 and len(deck["items"]) == 2
    assert api.get("/v1/today", headers=auth).json()["reviews"] == 2

    first, second = deck["items"]
    # Got it: next time in a day. Missed: back in a few minutes, not due now.
    got = api.post(f"/v1/review/{first['id']}", json={"result": "good"}, headers=auth).json()
    assert got["step"] == 1 and got["reps"] == 1
    again = api.post(f"/v1/review/{second['id']}", json={"result": "again"}, headers=auth).json()
    assert again["step"] == 0
    assert api.get("/v1/review", headers=auth).json()["due"] == 0

    # Not an error: out of the deck for good.
    flagged = api.post(f"/v1/review/{second['id']}/flag", json={"reason": "I said it right"}, headers=auth).json()
    assert flagged["status"] == "flagged"
    assert api.post(f"/v1/review/{second['id']}", json={"result": "good"}, headers=auth).status_code == 409


def test_card_is_mastered_after_the_last_interval(api, auth):
    onboarded(api, auth)
    sid = finished_session(api, auth)
    worker_done(sid, corrections=[("prepositions", "in Monday", "on Monday")])
    item_id = api.get("/v1/review", headers=auth).json()["items"][0]["id"]
    for _ in range(6):
        with SessionLocal() as db:
            it = db.get(ReviewItem, uuid.UUID(item_id))
            it.due_at = now() - timedelta(seconds=1)
            db.commit()
        out = api.post(f"/v1/review/{item_id}", json={"result": "good"}, headers=auth).json()
    assert out["status"] == "mastered"
    assert api.get("/v1/review", headers=auth).json()["mastered"] == 1


def test_skill_map_and_progress(api, auth):
    onboarded(api, auth)
    sid = finished_session(api, auth)
    worker_done(sid, corrections=[("articles", "I am engineer.", "I am an engineer.")], scores={"articles": 40.0, "connectors": 80.0})
    skills = {s["key"]: s for s in api.get("/v1/skills", headers=auth).json()}
    assert skills["articles"]["score"] == 40.0 and skills["articles"]["due_reviews"] == 1
    assert skills["past_simple"]["score"] is None
    assert skills["fillers"]["kind"] == "fluency"

    p = api.get("/v1/progress", headers=auth).json()
    assert p["sessions"] == 1 and p["level"] == "B1"
    assert p["points"][0]["wpm"] == 98.5 and p["points"][0]["accuracy"] == 0.6


def test_planner_drills_weakest_skill_then_alternates(api, auth):
    onboarded(api, auth)
    assert api.get("/v1/today", headers=auth).json()["mode"] == "diagnostic"
    sid = finished_session(api, auth)
    worker_done(sid, scores={"past_simple": 30.0, "articles": 20.0, "conditionals": 50.0})

    # Articles is weakest but has no drill; past simple does.
    today = api.get("/v1/today", headers=auth).json()
    assert today["mode"] == "structures" and today["plan"]["skills"] == ["past_simple"]
    s = api.post("/v1/sessions", json={"mode": today["mode"], "plan": today["plan"]}, headers=auth).json()
    assert s["plan"]["skills"] == ["past_simple"]

    finished_session(api, auth, mode="structures")
    assert api.get("/v1/today", headers=auth).json()["mode"] == "situation"


def test_old_finished_session_can_be_evaluated(api, auth):
    onboarded(api, auth)
    sid = finished_session(api, auth)
    with SessionLocal() as db:
        s = db.get(PracticeSession, uuid.UUID(sid))
        s.status = "finished"
        db.delete(db.get(Evaluation, s.id))
        db.commit()
    assert api.get(f"/v1/sessions/{sid}/evaluation", headers=auth).status_code == 404
    assert api.post(f"/v1/sessions/{sid}/evaluate", headers=auth).json()["status"] == "queued"


def test_retry_only_after_failure(api, auth):
    from app import queue

    onboarded(api, auth)
    sid = finished_session(api, auth)
    assert api.post(f"/v1/sessions/{sid}/evaluate", headers=auth).status_code == 409
    with SessionLocal() as db:
        s = db.get(PracticeSession, uuid.UUID(sid))
        s.status = "failed"
        db.get(Evaluation, s.id).status = "failed"
        db.commit()
    assert api.get(f"/v1/sessions/{sid}/evaluation", headers=auth).json()["error"] == "evaluation_failed"
    before = len(queue.memory_jobs)
    r = api.post(f"/v1/sessions/{sid}/evaluate", headers=auth).json()
    assert r["status"] == "queued" and r["session_status"] == "evaluating"
    assert len(queue.memory_jobs) == before + 1


def test_results_are_private(api, auth):
    from tests.conftest import signup

    onboarded(api, auth)
    sid = finished_session(api, auth)
    worker_done(sid, corrections=[("articles", "x", "y")])
    item = api.get("/v1/review", headers=auth).json()["items"][0]
    other = signup(api)
    assert api.get(f"/v1/sessions/{sid}/evaluation", headers=other).status_code == 404
    assert api.post(f"/v1/review/{item['id']}", json={"result": "good"}, headers=other).status_code == 404
    assert api.get("/v1/review", headers=other).json()["due"] == 0


def test_skill_levels_detail_and_drill(api, auth):
    onboarded(api, auth)
    sid = finished_session(api, auth)
    worker_done(sid, corrections=[("articles", "I am engineer.", "I am an engineer."), ("articles", "The life is hard.", "Life is hard.")], scores={"articles": 40.0, "connectors": 90.0})
    with SessionLocal() as db:
        ev = db.get(Evaluation, uuid.UUID(sid))
        ev.content = {**ev.content, "skills": [{"key": "articles", "score": 2, "evidence_es": "Faltó 'an'."}, {"key": "connectors", "score": 5}]}
        db.add(SkillScore(user_id=ev.user_id, skill_key="questions", score=60.0, samples=1, errors=0))
        db.commit()

    skills = {s["key"]: s for s in api.get("/v1/skills", headers=auth).json()}
    assert skills["articles"]["level"] == "practicing" and skills["articles"]["active_items"] == 2
    assert skills["articles"]["last_said"] in {"I am engineer.", "The life is hard."}
    assert skills["connectors"]["level"] == "mastered"
    assert skills["questions"]["level"] == "new"
    assert skills["past_simple"]["level"] == "unseen"

    d = api.get("/v1/skills/articles", headers=auth).json()
    assert [u["score"] for u in d["uses"]] == [2] and d["uses"][0]["evidence"] == "Faltó 'an'."
    assert len(d["sentences"]) == 2 and d["sentences"][0]["session_title"]
    # A flagged correction is not "your sentence" any more.
    api.post(f"/v1/review/{d['sentences'][0]['id']}/flag", json={"reason": "fine"}, headers=auth)
    assert len(api.get("/v1/skills/articles", headers=auth).json()["sentences"]) == 1
    assert api.get("/v1/skills/nope", headers=auth).status_code == 404

    # Any skill can be drilled, not only the ones with a written structure.
    s = api.post("/v1/sessions", json={"mode": "structures", "plan": {"skill": "articles"}}, headers=auth).json()
    assert s["plan"]["skills"] == ["articles"] and s["plan"]["title"] == "Artículos"
    s = api.post("/v1/sessions", json={"mode": "structures", "plan": {"skill": "present_perfect"}}, headers=auth).json()
    assert s["plan"]["skills"] == ["present_perfect"]

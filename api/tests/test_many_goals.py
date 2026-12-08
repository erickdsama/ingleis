"""Several goals and several "how it feels" answers: stored as lists, used together everywhere."""

from app import catalog, scenarios
from app.prompts import comfort_style, session_prompt


def test_profile_keeps_every_goal_and_comfort(api, auth):
    r = api.patch(
        "/v1/profile",
        json={"goals": ["meetings", "interviews", "other", "meetings"], "goal_detail": "demo my app to investors", "comforts": ["slow", "polish"]},
        headers=auth,
    )
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["goals"] == ["meetings", "interviews", "other"]
    assert p["comforts"] == ["slow", "polish"]
    assert p["goal_detail"] == "demo my app to investors"
    # Older app versions still read one goal and one comfort.
    assert p["goal"] == "meetings" and p["comfort"] == "slow"

    # Dropping "other" drops its words.
    p = api.patch("/v1/profile", json={"goals": ["clients"]}, headers=auth).json()
    assert p["goals"] == ["clients"] and p["goal_detail"] is None


def test_single_answer_from_older_app_becomes_a_list(api, auth):
    p = api.patch("/v1/profile", json={"goal": "travel", "comfort": "freeze"}, headers=auth).json()
    assert p["goals"] == ["travel"] and p["comforts"] == ["freeze"]


def test_rejects_unknown_or_empty_lists(api, auth):
    for body in ({"goals": ["astronaut"]}, {"comforts": ["sleepy"]}, {"goals": []}, {"comforts": []}):
        assert api.patch("/v1/profile", json=body, headers=auth).status_code == 422, body


def test_prompt_uses_all_goals_and_the_comfort_mix():
    goal = catalog.goals_in_english(["meetings", "presentations", "other"], "pitch to investors")
    assert goal == "speak up in work meetings, give presentations and pitch to investors"
    assert catalog.goals_in_english([], None) == "speak English with confidence at work"

    style = comfort_style(["polish", "freeze"])
    assert "patient" in style and "Once they are talking with ease" in style
    assert comfort_style(["errors", "polish"]).endswith("follow-up questions.")
    text = session_prompt(role="nurse", goal=goal, level="B1", comforts=["slow", "errors"], mode="free", plan={}, minutes=10)
    assert "give presentations" in text and "don't fill silences" in text and "recasts only on today's targets" in text


def test_situations_for_any_goal_come_first(api, auth):
    api.patch("/v1/profile", json={"role": "backend developer", "goals": ["interviews", "clients"]}, headers=auth)
    items = api.get("/v1/situations", headers=auth).json()["items"]
    first = {i["id"] for i in items[:3]}
    assert first == {"interview", "delay", "complaint"}
    assert len(items) == len(scenarios.SITUATIONS)
    # A random situation for the plan comes from their goals.
    for _ in range(10):
        p = scenarios.plan_for("situation", role="dev", interests=[], goals=["interviews"])
        assert p["situation"] == "interview"

from app.config import get_settings
from tests.conftest import signup


def test_signup_login_and_me(api):
    h = signup(api, "Ana@Example.com")
    assert api.get("/v1/me", headers=h).json()["email"] == "ana@example.com"
    assert api.post("/v1/auth/signup", json={"email": "ana@example.com", "password": "password123"}).status_code == 409
    bad = api.post("/v1/auth/login", json={"email": "ana@example.com", "password": "nope-nope"})
    assert bad.status_code == 401
    ok = api.post("/v1/auth/login", json={"email": "ANA@example.com", "password": "password123"})
    assert ok.status_code == 200
    assert api.get("/v1/me").status_code == 401


def test_signups_can_be_closed(api, monkeypatch):
    monkeypatch.setattr(get_settings(), "signups_open", False)
    r = api.post("/v1/auth/signup", json={"email": "x@example.com", "password": "password123"})
    assert r.status_code == 403


def test_onboarding_fills_profile_for_any_profession(api, auth):
    opts = api.get("/v1/onboarding/options").json()
    assert {"roles", "goals", "comfort", "levels", "interests"} <= set(opts)
    p = api.get("/v1/profile", headers=auth).json()
    assert p["onboarded"] is False and p["interests"] == []

    # A nurse who wants to talk to patients: free-text role and "other" goal both work.
    r = api.patch(
        "/v1/profile",
        json={"role": "ER nurse", "goal": "other", "goal_detail": "explain treatments to patients"},
        headers=auth,
    )
    assert r.status_code == 200
    r = api.patch(
        "/v1/profile",
        json={"comfort": "slow", "level_declared": "B1", "interests": ["health", "sports", "health"], "finish_onboarding": True},
        headers=auth,
    )
    p = r.json()
    assert p["onboarded"] is True
    assert p["role"] == "ER nurse" and p["goal_detail"] == "explain treatments to patients"
    assert p["interests"] == ["health", "sports"]


def test_profile_rejects_unknown_values(api, auth):
    for body in ({"goal": "astronaut"}, {"level_declared": "Z9"}, {"interests": ["cats"]}, {"daily_minutes": 500}):
        assert api.patch("/v1/profile", json=body, headers=auth).status_code == 422, body


def test_today_starts_with_diagnostic(api, auth):
    t = api.get("/v1/today", headers=auth).json()
    assert t["mode"] == "diagnostic" and t["minutes"] == 5


def test_sessions_are_private_and_history_skips_unstarted(api, auth):
    s = api.post("/v1/sessions", json={"mode": "news", "planned_minutes": 15}, headers=auth)
    assert s.status_code == 201
    sid = s.json()["id"]
    assert api.get(f"/v1/sessions/{sid}", headers=auth).json()["status"] == "created"
    assert api.get("/v1/sessions", headers=auth).json() == []

    other = signup(api)
    assert api.get(f"/v1/sessions/{sid}", headers=other).status_code == 404
    assert api.post("/v1/sessions", json={"mode": "karaoke"}, headers=auth).status_code == 422


def test_delete_account_removes_everything(api, auth):
    api.post("/v1/sessions", json={"mode": "free"}, headers=auth)
    assert api.delete("/v1/me", headers=auth).status_code == 204
    assert api.get("/v1/me", headers=auth).status_code == 401

"""Own keys per learner: testers don't spend the owner's credit."""

from app import keys
from app.config import get_settings
from tests.conftest import signup
from tests.test_sessions import C


def onboard(api, h):
    api.patch(
        "/v1/profile",
        json={"role": "dev", "goal": "meetings", "comfort": "slow", "level_declared": "B1", "finish_onboarding": True},
        headers=h,
    )


def test_encrypt_roundtrip_and_secret_change():
    s = get_settings()
    t = keys.encrypt(s, "sk-test-1234")
    assert "sk-test" not in t and keys.decrypt(s, t) == "sk-test-1234"
    other = s.model_copy(update={"keys_secret": "another"})
    assert keys.decrypt(other, t) is None


def test_second_account_needs_own_voice_key(api, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "openai_api_key", "sk-owner")
    monkeypatch.setattr(s, "gemini_api_key", None)
    monkeypatch.setattr(s, "anthropic_api_key", "sk-ant-owner")
    owner, tester = signup(api), signup(api)
    for h in (owner, tester):
        onboard(api, h)

    setup = api.get("/v1/setup", headers=tester).json()
    assert setup["server_keys"] is False and setup["voice_ready"] is False and setup["evaluation_ready"] is False
    assert {k["id"]: k["source"] for k in setup["keys"]} == {"openai": "none", "anthropic": "none", "gemini": "none"}
    assert api.get("/v1/setup", headers=owner).json()["voice_ready"] is True

    sid = api.post("/v1/sessions", json={"mode": "free"}, headers=tester).json()["id"]
    r = api.post(f"/v1/sessions/{sid}/start", json=C, headers=tester)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "keys_needed"

    # Saving a key: checked with the provider, stored encrypted, never echoed.
    seen = []
    monkeypatch.setattr(keys, "check", lambda p, k: seen.append((p, k)) or True)
    r = api.put("/v1/keys/openai", json={"key": "sk-tester-abcd9876"}, headers=tester)
    assert r.status_code == 200 and "sk-tester" not in r.text
    k = {k["id"]: k for k in r.json()["keys"]}["openai"]
    assert k["source"] == "own" and k["last4"] == "9876" and k["verified"] is True
    assert seen == [("openai", "sk-tester-abcd9876")]

    from app.db import SessionLocal
    from app.models import UserApiKey

    with SessionLocal() as db:
        assert "sk-tester" not in db.query(UserApiKey).one().ciphertext

    # The voice credential is minted with the tester's key, not the owner's.
    used = []
    from app import voice

    monkeypatch.setattr(voice, "gpt_live_session", lambda st, **kw: used.append(st.openai_api_key) or {"session_id": "x", "sdp": "a"})
    r = api.post(f"/v1/sessions/{sid}/start", json=C, headers=tester)
    assert r.status_code == 200 and r.json()["credential"]["provider"] == "gpt_live"
    api.post(f"/v1/sessions/{sid}/gpt-live", json=C | {"sdp": "offer"}, headers=tester)
    assert used == ["sk-tester-abcd9876"]

    # Rejected keys aren't saved; deleting goes back to needing one.
    monkeypatch.setattr(keys, "check", lambda p, k: False)
    r = api.put("/v1/keys/anthropic", json={"key": "sk-ant-wrong-0000"}, headers=tester)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "key_rejected"
    assert api.delete("/v1/keys/openai", headers=tester).json()["voice_ready"] is False


def test_dev_server_without_keys_keeps_fake_voice(api, monkeypatch):
    s = get_settings()
    for f in ("openai_api_key", "gemini_api_key", "anthropic_api_key"):
        monkeypatch.setattr(s, f, None)
    signup(api)
    tester = signup(api)
    onboard(api, tester)
    sid = api.post("/v1/sessions", json={"mode": "free"}, headers=tester).json()["id"]
    r = api.post(f"/v1/sessions/{sid}/start", json=C, headers=tester)
    assert r.status_code == 200 and r.json()["credential"]["provider"] == "fake"


def test_free_mode_needs_no_keys_for_anyone(api, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "openai_api_key", "sk-owner")
    monkeypatch.setattr(s, "anthropic_api_key", None)
    monkeypatch.setattr(s, "local_voice", True)
    monkeypatch.setattr(s, "llm_provider", "local")
    signup(api)
    tester = signup(api)
    onboard(api, tester)
    setup = api.get("/v1/setup", headers=tester).json()
    assert setup["voice_ready"] is True and setup["evaluation_ready"] is True
    assert setup["local"] == {"voice": True, "evaluation": True} and setup["voice"]["id"] == "local"
    sid = api.post("/v1/sessions", json={"mode": "free"}, headers=tester).json()["id"]
    r = api.post(f"/v1/sessions/{sid}/start", json=C, headers=tester)
    assert r.status_code == 200
    cred = r.json()["credential"]
    assert cred["provider"] == "local" and cred["transport"] == "local-ws" and cred["token"]
    import jwt

    claims = jwt.decode(cred["token"], s.jwt_secret, algorithms=["HS256"], audience="ingleis-local-voice")
    assert claims["sid"] == sid and claims["recast"] is True


def test_usage_detail_and_owner_view(api, monkeypatch):
    from app.db import SessionLocal
    from app.models import UsageRecord, User

    owner, tester = signup(api, "owner@example.com"), signup(api, "tester@example.com")
    with SessionLocal() as db:
        t = db.query(User).filter_by(email="tester@example.com").one()
        db.add(UsageRecord(user_id=t.id, provider="gpt_live", kind="voice_minutes", quantity=10))
        db.add(UsageRecord(user_id=t.id, provider="claude-opus-5-5", kind="llm_input_tokens", quantity=1_000_000))
        db.commit()
    d = api.get("/v1/usage/detail", headers=tester).json()
    assert d["voice_usd"] == 0.5 and d["evaluation_usd"] == 4.0 and d["voice_minutes"] == 10
    assert sum(x["usd"] for x in d["days"]) == 4.5 and len(d["previous"]) == 3
    assert d["accounts"] is None and d["paid_by"]["openai"] in ("none", "own")

    acc = api.get("/v1/usage/detail", headers=owner).json()["accounts"]
    assert [a["email"] for a in acc] == ["tester@example.com", "owner@example.com"]
    assert acc[0]["month_usd"] == 4.5 and acc[1]["server_keys"] is True

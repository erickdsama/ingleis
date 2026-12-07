import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import app


@pytest.fixture
def client(tmp_path):
    settings = Settings(_env_file=None, data_dir=str(tmp_path))
    app.dependency_overrides[get_settings] = lambda: settings
    yield TestClient(app), settings
    app.dependency_overrides.clear()


def run(provider: str, **metrics):
    return {
        "trial_id": "t1",
        "blind_label": "A",
        "provider": provider,
        "model": "m",
        "voice": "v",
        "metrics": {"seconds": 600, "user_speech_s": 300, "tutor_speech_s": 100, "response_ms": [400, 900, 500], "cut_ins": 2}
        | metrics,
        "rating": {"naturalness": 4, "accent": 5, "patience": 3, "would_use": True},
    }


def test_without_keys_only_fake_is_offered(client):
    c, _ = client
    ids = [p["id"] for p in c.get("/v1/lab/providers").json()["providers"]]
    assert ids == ["fake"]
    cred = c.post("/v1/lab/credential", json={"provider": "fake"}).json()
    assert cred["transport"] == "browser" and cred["extra"]["script"]


def test_unconfigured_provider_is_rejected(client):
    c, _ = client
    r = c.post("/v1/lab/credential", json={"provider": "gemini_live"})
    assert r.status_code == 400
    assert c.post("/v1/lab/gpt-live", json={"sdp": "v=0"}).status_code == 400


def test_keys_enable_providers(client):
    c, s = client
    s.openai_api_key = "sk-test"
    s.gemini_api_key = "g-test"
    ids = [p["id"] for p in c.get("/v1/lab/providers").json()["providers"]]
    assert ids == ["gpt_live", "realtime_mini", "gemini_live"]


def test_runs_are_saved_and_summarized(client):
    c, _ = client
    assert c.post("/v1/lab/runs", json=run("gpt_live")).status_code == 201
    assert c.post("/v1/lab/runs", json=run("gpt_live", cut_ins=0)).status_code == 201
    body = c.get("/v1/lab/runs").json()
    assert len(body["runs"]) == 2
    (row,) = body["summary"]
    assert row["provider"] == "gpt_live"
    assert row["minutes"] == 20
    assert row["median_response_ms"] == 500
    assert row["cut_ins_per_10min"] == 1
    assert row["user_talk_share"] == 0.75


def test_access_code_guards_spending_endpoints(client):
    c, s = client
    s.lab_access_code = "secret"
    assert c.post("/v1/lab/credential", json={"provider": "fake"}).status_code == 401
    ok = c.post("/v1/lab/credential", json={"provider": "fake"}, headers={"X-Lab-Code": "secret"})
    assert ok.status_code == 200
    # The provider list is public so the page can ask for the code.
    assert c.get("/v1/lab/providers").json()["code_required"] is True


def test_profile_shapes_the_prompt():
    from app.routers.lab import Profile, instructions_for

    text = instructions_for(Profile(role="a nurse", goal="talk to patients", level="A2", opener="their shift"))
    assert "a nurse" in text and "talk to patients" in text and "their shift" in text


class FakeResp:
    def __init__(self, status, data):
        self.status_code, self._data = status, data

    def json(self):
        return self._data


def test_gpt_live_relays_sdp_with_server_key(client, monkeypatch):
    c, s = client
    s.openai_api_key = "sk-test"
    seen = {}

    def post(url, **kw):
        seen.update(url=url, **kw)
        return FakeResp(201, {"session": {"id": "ls_1"}, "transport": {"type": "webrtc", "sdp": "answer"}})

    monkeypatch.setattr("app.voice.httpx.post", post)
    r = c.post("/v1/lab/gpt-live", json={"sdp": "offer", "profile": {"role": "a chef"}}).json()
    assert r == {"session_id": "ls_1", "sdp": "answer"}
    assert seen["url"].endswith("/v1/live/sessions")
    assert seen["json"]["transport"] == {"type": "webrtc", "sdp": "offer"}
    assert seen["json"]["session"]["model"] == "gpt-live-1.1"
    assert "a chef" in seen["json"]["session"]["instructions"]
    assert seen["headers"]["Authorization"] == "Bearer sk-test"


def test_gemini_token_locks_setup(client, monkeypatch):
    c, s = client
    s.gemini_api_key = "g-test"
    seen = {}

    def post(url, **kw):
        seen.update(url=url, **kw)
        return FakeResp(200, {"name": "auth_tokens/abc"})

    monkeypatch.setattr("app.voice.httpx.post", post)
    cred = c.post("/v1/lab/credential", json={"provider": "gemini_live"}).json()
    assert cred["token"] == "auth_tokens/abc"
    assert "BidiGenerateContentConstrained" in cred["connect_url"]
    assert seen["json"]["uses"] == 1
    assert seen["json"]["bidiGenerateContentSetup"] == cred["extra"]["setup"]
    assert "g-test" not in str(cred)


def test_provider_errors_do_not_leak_bodies(client, monkeypatch):
    c, s = client
    s.openai_api_key = "sk-test"
    monkeypatch.setattr("app.voice.httpx.post", lambda url, **kw: FakeResp(401, {"error": "bad key sk-test"}))
    r = c.post("/v1/lab/credential", json={"provider": "realtime_mini"})
    assert r.status_code == 503
    assert "sk-test" not in r.text


def test_public_tunnel_needs_a_code(client):
    c, s = client
    tunnel = {"Host": "abc-def.trycloudflare.com"}
    r = c.post("/v1/lab/credential", json={"provider": "fake"}, headers=tunnel)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "lab_code_not_configured"
    s.lab_access_code = "secret"
    ok = c.post("/v1/lab/credential", json={"provider": "fake"}, headers=tunnel | {"X-Lab-Code": "secret"})
    assert ok.status_code == 200


def test_local_voice_ticket(client):
    import jwt

    c, s = client
    s.local_voice = True
    ids = [p["id"] for p in c.get("/v1/lab/providers").json()["providers"]]
    assert ids == ["local"]
    cred = c.post("/v1/lab/credential", json={"provider": "local"}).json()
    assert cred["transport"] == "local-ws" and cred["connect_url"] == "/local-voice/ws"
    claims = jwt.decode(cred["token"], s.jwt_secret, algorithms=["HS256"], audience="ingleis-local-voice")
    assert "English" in claims["ins"] and claims["voice"] == "af_heart"
    with pytest.raises(jwt.InvalidAudienceError):
        jwt.decode(cred["token"], s.jwt_secret, algorithms=["HS256"], audience="something-else")

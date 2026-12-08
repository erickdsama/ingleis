"""Interface language: Spanish labels by default, English with X-UI-Lang, and the profile's
automatic switch to English once the evaluator measures B2."""

import pytest

from app import news
from tests.test_plan import run
from tests.test_sessions import onboarded

EN = {"X-UI-Lang": "en"}


@pytest.fixture(autouse=True)
def no_news(monkeypatch):
    monkeypatch.setattr(news, "default_fetchers", lambda t: [])


def test_labels_follow_the_header(api, auth):
    es = api.get("/v1/onboarding/options").json()
    en = api.get("/v1/onboarding/options", headers=EN).json()
    assert es["goals"][0]["label"] == "Juntas de trabajo"
    assert en["goals"][0]["label"] == "Work meetings"
    assert en["comfort"][0]["hint"].startswith("I understand")
    assert not any(k.endswith("_en") for k in en["levels"][0])
    onboarded(api, auth)
    assert api.get("/v1/today", headers=auth | EN).json()["title"] == "Diagnostic talk"
    assert api.get("/v1/today", headers=auth).json()["title"] == "Plática de diagnóstico"
    sk = api.get("/v1/skills", headers=auth | EN).json()
    names = {s["key"]: s["name"] for s in (sk["skills"] if isinstance(sk, dict) else sk)}
    assert names["articles"] == "Articles"


def test_auto_switches_to_english_at_b2_and_stays(api, auth):
    onboarded(api, auth, level_declared="C1")
    p = api.get("/v1/profile", headers=auth).json()
    # A declared level is not enough: only a measured one switches the interface.
    assert (p["ui_language"], p["ui_language_mode"], p["measured_level"]) == ("es", "auto", None)

    run(api, auth, "diagnostic", level="B1")
    assert api.get("/v1/profile", headers=auth).json()["ui_language"] == "es"
    run(api, auth, "free", level="B2")
    p = api.get("/v1/profile", headers=auth).json()
    assert (p["ui_language"], p["measured_level"]) == ("en", "B2.1")

    # One weaker session does not flip it back.
    run(api, auth, "free", level="B1")
    assert api.get("/v1/profile", headers=auth).json()["ui_language"] == "en"


def test_manual_override(api, auth):
    onboarded(api, auth)
    p = api.patch("/v1/profile", json={"ui_language_mode": "en"}, headers=auth).json()
    assert (p["ui_language"], p["ui_language_mode"]) == ("en", "en")
    p = api.patch("/v1/profile", json={"ui_language_mode": "auto"}, headers=auth).json()
    assert (p["ui_language"], p["ui_language_mode"]) == ("es", "auto")
    assert api.patch("/v1/profile", json={"ui_language_mode": "fr"}, headers=auth).status_code == 422

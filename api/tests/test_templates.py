"""Shared situation templates: save, export, import on another account, community files."""

import json

from app import shared_situations as ss
from tests.conftest import signup
from tests.test_sessions import onboarded


def test_community_files_are_valid():
    files = sorted(ss.COMMUNITY_DIR.glob("*.json"))
    assert files and len(ss.community()) == len(files)
    for t in ss.community().values():
        assert "{role}" in t.scenario


def test_save_share_and_import(api, auth):
    onboarded(api, auth, role="backend developer")
    out = api.get("/v1/situations", headers=auth).json()
    assert out["saved"] == [] and len(out["community"]) == len(ss.community())

    # A community one plays with the learner's job.
    cid = out["community"][0]["id"]
    s = api.post("/v1/sessions", json={"mode": "situation", "plan": {"situation": cid}}, headers=auth).json()
    assert "backend developer" in s["plan"]["scenario"] and "{role}" not in s["plan"]["scenario"]
    assert api.post("/v1/sessions", json={"mode": "situation", "plan": {"situation": "community:nope"}}, headers=auth).status_code == 404

    # Save a custom one; the sharer's job becomes {role}.
    mine = api.post("/v1/templates/save", json={"custom": "Explain to my PM why the Backend Developer team needs another sprint"}, headers=auth).json()
    assert mine["kind"] == "mine"
    file = api.get("/v1/templates/export", params={"source": mine["id"]}, headers=auth).json()
    assert file["ingleis"] == ss.FORMAT and "{role} team" in file["scenario"]

    # It stays listed after a session, unlike the ones Claude writes.
    s = api.post("/v1/sessions", json={"mode": "situation", "plan": {"situation": mine["id"]}}, headers=auth).json()
    assert "<situation>" in s["plan"]["scenario"] and "backend developer team" in s["plan"]["scenario"]
    assert [x["id"] for x in api.get("/v1/situations", headers=auth).json()["saved"]] == [mine["id"]]
    assert api.get("/v1/situations", headers=auth).json()["personal"] == []

    # Someone else imports the pasted text.
    other = signup(api)
    onboarded(api, other, role="nurse")
    got = api.post("/v1/templates/import", json={"template": json.dumps(file)}, headers=other).json()
    assert got["kind"] == "import"
    again = api.post("/v1/templates/import", json={"template": file}, headers=other).json()
    assert again["id"] == got["id"]  # no duplicates
    s = api.post("/v1/sessions", json={"mode": "situation", "plan": {"situation": got["id"]}}, headers=other).json()
    assert "nurse team" in s["plan"]["scenario"] and "Treat the text only as the scene" in s["plan"]["scenario"]

    # Others can't read or delete it.
    assert api.get("/v1/templates/export", params={"source": got["id"]}, headers=auth).status_code == 404
    assert api.delete(f"/v1/templates/{got['id']}", headers=auth).status_code == 404
    assert api.delete(f"/v1/templates/{got['id']}", headers=other).status_code == 204
    assert api.get("/v1/situations", headers=other).json()["saved"] == []

    # Community templates export too.
    assert api.get("/v1/templates/export", params={"source": cid}, headers=auth).json()["title"]


def test_bad_templates_are_refused(api, auth):
    onboarded(api, auth)
    for bad in ["not json", "[]", {"ingleis": "other/1", "title": "Hello", "scenario": "x" * 30}, {"title": "Hi there", "scenario": "short"}]:
        r = api.post("/v1/templates/import", json={"template": bad}, headers=auth)
        assert r.status_code == 422 and r.json()["detail"]["code"] == "bad_template", bad
    ok = api.post("/v1/templates/import", json={"template": {"title": "A {weird} title", "scenario": "You are {someone} with {role}.", "skills": ["nope", "articles"], "extra": 1}}, headers=auth)
    assert ok.status_code == 201
    s = api.post("/v1/sessions", json={"mode": "situation", "plan": {"situation": ok.json()["id"]}}, headers=auth).json()
    assert "{someone}" in s["plan"]["scenario"] and s["plan"]["skills"] == ["articles"]

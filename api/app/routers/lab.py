"""Phase 0 voice lab: blind test between providers and the locked-screen mic check.
Results are JSON Lines on disk; they are for a person to read, not for the app."""

import secrets
import uuid
from datetime import datetime, timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

from .. import voice
from ..config import Settings, get_settings
from ..prompts import TUTOR_PROMPT_VERSION, tutor_prompt
from ..store import JsonlStore

router = APIRouter(tags=["lab"])

SettingsDep = Annotated[Settings, Depends(get_settings)]


def store(s: SettingsDep) -> JsonlStore:
    return JsonlStore(s.data_dir)


PUBLIC_TUNNEL_SUFFIXES = (".trycloudflare.com", ".ngrok-free.app", ".ngrok.io", ".loca.lt")


def lab_access(
    s: SettingsDep,
    x_lab_code: Annotated[str | None, Header()] = None,
    host: Annotated[str, Header()] = "",
) -> None:
    """If LAB_ACCESS_CODE is set (any deployment reachable from the internet), the lab endpoints
    that spend your API credit require it. Locally it's unset and the lab is open, but traffic
    through a public tunnel is refused until a code is set."""
    if not s.lab_access_code and host.split(":")[0].endswith(PUBLIC_TUNNEL_SUFFIXES):
        raise HTTPException(403, {"code": "lab_code_not_configured"})
    if s.lab_access_code and not secrets.compare_digest(x_lab_code or "", s.lab_access_code):
        raise HTTPException(401, {"code": "lab_code_required"})


Guarded = Depends(lab_access)
StoreDep = Annotated[JsonlStore, Depends(store)]


class Profile(BaseModel):
    """Who the tutor is talking to. Any profession works; nothing here is tied to one person."""

    level: str = Field("intermediate (B1)", max_length=40)
    role: str = Field("a software developer", max_length=80)
    goal: str = Field("speak more fluently in work meetings", max_length=120)
    opener: str = Field("their work this week", max_length=80)


def instructions_for(p: Profile) -> str:
    return tutor_prompt(level=p.level, role=p.role, goal=p.goal, opener=p.opener)


@router.get("/lab/providers")
def lab_providers(s: SettingsDep) -> dict[str, Any]:
    return {
        "providers": [p.__dict__ for p in voice.available(s)],
        "prompt_version": TUTOR_PROMPT_VERSION,
        "max_minutes": s.lab_max_minutes,
        "code_required": bool(s.lab_access_code),
    }


class ConnectIn(BaseModel):
    provider: Literal["realtime_mini", "gemini_live", "local", "fake"]
    profile: Profile = Profile()


@router.post("/lab/credential", dependencies=[Guarded])
def lab_credential(body: ConnectIn, s: SettingsDep) -> dict[str, Any]:
    if body.provider not in {p.id for p in voice.available(s)}:
        raise HTTPException(400, {"code": "provider_not_configured", "provider": body.provider})
    ins = instructions_for(body.profile)
    if body.provider == "realtime_mini":
        return voice.realtime_credential(s, instructions=ins).dict()
    if body.provider == "gemini_live":
        return voice.gemini_credential(s, instructions=ins).dict()
    if body.provider == "local":
        return voice.local_credential(s, instructions=ins, session_id="lab").dict()
    return voice.fake_credential().dict()


class LiveIn(BaseModel):
    sdp: str = Field(max_length=20_000)
    profile: Profile = Profile()


@router.post("/lab/gpt-live", dependencies=[Guarded])
def lab_gpt_live(body: LiveIn, s: SettingsDep) -> dict[str, Any]:
    if not s.openai_api_key:
        raise HTTPException(400, {"code": "provider_not_configured", "provider": "gpt_live"})
    return voice.gpt_live_session(s, instructions=instructions_for(body.profile), sdp=body.sdp)


class Metrics(BaseModel):
    seconds: float = 0
    user_speech_s: float = 0
    tutor_speech_s: float = 0
    # Gap between the end of a user turn and the first tutor audio, ms.
    response_ms: list[float] = Field(default_factory=list, max_length=500)
    # Tutor started talking while the user was mid-pause (<= 1.2 s of silence) and then the user resumed.
    cut_ins: int = 0
    # Tutor audio started while the user was still speaking.
    overlaps: int = 0
    # Times the learner tapped "it cut me off".
    felt_cut_ins: int = 0
    reconnects: int = 0
    usage: dict[str, Any] | None = None


class Rating(BaseModel):
    naturalness: int = Field(ge=1, le=5)
    accent: int = Field(ge=1, le=5)
    patience: int = Field(ge=1, le=5)
    would_use: bool
    notes: str = Field("", max_length=2000)


class RunIn(BaseModel):
    trial_id: str = Field(max_length=64)
    blind_label: str = Field(max_length=4)
    provider: str = Field(max_length=32)
    model: str = Field(max_length=64)
    voice: str = Field(max_length=64)
    device: str = Field("", max_length=300)
    metrics: Metrics
    rating: Rating
    transcript: list[dict[str, Any]] = Field(default_factory=list, max_length=2000)


@router.post("/lab/runs", dependencies=[Guarded], status_code=201)
def lab_save_run(body: RunIn, st: StoreDep) -> dict[str, str]:
    rid = str(uuid.uuid4())
    st.append(
        "lab_runs",
        {"id": rid, "at": datetime.now(timezone.utc).isoformat(), "prompt_version": TUTOR_PROMPT_VERSION}
        | body.model_dump(),
    )
    return {"id": rid}


@router.get("/lab/runs", dependencies=[Guarded])
def lab_runs(st: StoreDep) -> dict[str, Any]:
    runs = st.read("lab_runs")
    return {"runs": runs, "summary": summarize(runs)}


def summarize(runs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Per provider: averages that decide the winner. Response time uses the median (spikes happen)."""
    by: dict[str, list[dict[str, Any]]] = {}
    for r in runs:
        by.setdefault(r["provider"], []).append(r)
    out = []
    for provider, rs in sorted(by.items()):
        minutes = sum(r["metrics"]["seconds"] for r in rs) / 60
        lat = sorted(x for r in rs for x in r["metrics"]["response_ms"])
        talk = sum(r["metrics"]["user_speech_s"] for r in rs)
        tutor = sum(r["metrics"]["tutor_speech_s"] for r in rs)
        out.append(
            {
                "provider": provider,
                "runs": len(rs),
                "minutes": round(minutes, 1),
                "median_response_ms": lat[len(lat) // 2] if lat else None,
                "cut_ins_per_10min": round(sum(r["metrics"]["cut_ins"] for r in rs) / minutes * 10, 1) if minutes else None,
                "felt_cut_ins_per_10min": (
                    round(sum(r["metrics"].get("felt_cut_ins", 0) for r in rs) / minutes * 10, 1) if minutes else None
                ),
                "user_talk_share": round(talk / (talk + tutor), 2) if talk + tutor else None,
                "naturalness": round(sum(r["rating"]["naturalness"] for r in rs) / len(rs), 1),
                "accent": round(sum(r["rating"]["accent"] for r in rs) / len(rs), 1),
                "patience": round(sum(r["rating"]["patience"] for r in rs) / len(rs), 1),
                "would_use": sum(1 for r in rs if r["rating"]["would_use"]),
            }
        )
    return out


class MicCheckIn(BaseModel):
    device: str = Field("", max_length=300)
    standalone: bool = False
    seconds: float = 0
    # Each event: {t: seconds since start, type: "hidden"|"visible"|"track_muted"|..., detail?: str}
    events: list[dict[str, Any]] = Field(default_factory=list, max_length=2000)
    # Longest stretch with no microphone samples while the page was hidden, seconds.
    longest_gap_hidden_s: float = 0
    verdict: str = Field("", max_length=40)


@router.post("/lab/mic-checks", dependencies=[Guarded], status_code=201)
def lab_save_mic_check(body: MicCheckIn, st: StoreDep) -> dict[str, str]:
    rid = str(uuid.uuid4())
    st.append("mic_checks", {"id": rid, "at": datetime.now(timezone.utc).isoformat()} | body.model_dump())
    return {"id": rid}


@router.get("/lab/mic-checks", dependencies=[Guarded])
def lab_mic_checks(st: StoreDep) -> dict[str, Any]:
    return {"checks": st.read("mic_checks")}

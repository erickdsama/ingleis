"""Voice providers behind one interface. The browser talks to each provider directly; the API only
mints a short-lived credential (or relays the SDP offer) so the real API keys never reach the browser."""

from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
import jwt
from fastapi import HTTPException

from .config import Settings

OPENAI = "https://api.openai.com"
GEMINI = "https://generativelanguage.googleapis.com"


@dataclass
class ProviderInfo:
    id: str
    label: str
    model: str
    voice: str
    # "webrtc-relay": browser sends its SDP offer to our API, which forwards it (GPT-Live).
    # "webrtc-token": browser posts its SDP offer to the provider with an ephemeral token (Realtime).
    # "websocket-token": browser opens a WebSocket with an ephemeral token (Gemini Live).
    # "local-ws": browser opens a WebSocket to our own voice-local service with a signed ticket.
    # "browser": the browser's own speech synthesis, for development without keys.
    transport: str
    price_per_min_usd: float


@dataclass
class Credential:
    provider: str
    transport: str
    model: str
    voice: str
    token: str = ""
    connect_url: str = ""
    expires_at: str = ""
    extra: dict[str, Any] = field(default_factory=dict)

    def dict(self) -> dict[str, Any]:
        return asdict(self)


def _fail(r: httpx.Response, provider: str) -> None:
    if r.status_code == 429:
        raise HTTPException(503, {"code": "voice_rate_limited", "provider": provider})
    if r.status_code >= 400:
        # Never echo the provider's body: it can contain request details. Keep the status only.
        raise HTTPException(503, {"code": "voice_unavailable", "provider": provider, "status": r.status_code})


def _post(url: str, provider: str, **kw: Any) -> httpx.Response:
    try:
        r = httpx.post(url, timeout=20, **kw)
    except httpx.HTTPError as e:
        raise HTTPException(503, {"code": "voice_unreachable", "provider": provider, "error": e.__class__.__name__})
    _fail(r, provider)
    return r


def available(s: Settings) -> list[ProviderInfo]:
    out: list[ProviderInfo] = []
    if s.openai_api_key:
        out.append(ProviderInfo("gpt_live", "GPT-Live", s.openai_live_model, s.openai_live_voice, "webrtc-relay", 0.05))
        out.append(
            ProviderInfo("realtime_mini", "Realtime mini", s.openai_realtime_model, s.openai_realtime_voice, "webrtc-token", 0.025)
        )
    if s.gemini_api_key:
        out.append(ProviderInfo("gemini_live", "Gemini Live", s.gemini_live_model, s.gemini_live_voice, "websocket-token", 0.045))
    if s.local_voice:
        # Free: runs on this machine. Last among the configured ones, so keys still win with
        # VOICE_PROVIDER=auto; cheap mode (cheapest first) picks it.
        out.append(ProviderInfo("local", "Local (free)", s.local_llm_model, s.local_voice_name, "local-ws", 0.0))
    if not out:
        out.append(ProviderInfo("fake", "Fake (browser voice)", "fake", "browser", "browser", 0.0))
    return out


def gpt_live_session(s: Settings, *, instructions: str, sdp: str) -> dict[str, Any]:
    """Creates a GPT-Live session over WebRTC and returns the SDP answer for the browser."""
    body = {
        "session": {
            "model": s.openai_live_model,
            "instructions": instructions,
            "audio": {"output": {"voice": s.openai_live_voice}},
            # Standby after 20 s without speech: billed at the lower rate, wakes on speech.
            "wake_policy": {"type": "speech"},
            "idle_timeout_s": 20,
        },
        "transport": {"type": "webrtc", "sdp": sdp},
    }
    r = _post(f"{OPENAI}/v1/live/sessions", "gpt_live", json=body, headers={"Authorization": f"Bearer {s.openai_api_key}"})
    data = r.json()
    return {"session_id": data["session"]["id"], "sdp": data["transport"]["sdp"]}


def realtime_credential(s: Settings, *, instructions: str) -> Credential:
    body = {
        "expires_after": {"anchor": "created_at", "seconds": 600},
        "session": {
            "type": "realtime",
            "model": s.openai_realtime_model,
            "instructions": instructions,
            "truncation": {"type": "retention_ratio", "retention_ratio": 0.8},
            "audio": {
                "input": {
                    "noise_reduction": {"type": "near_field"},
                    "transcription": {"model": "gpt-4o-mini-transcribe", "language": "en"},
                    # "low" waits longer before taking the turn: learners pause mid-sentence.
                    "turn_detection": {"type": "semantic_vad", "eagerness": "low"},
                },
                "output": {"voice": s.openai_realtime_voice},
            },
        },
    }
    r = _post(
        f"{OPENAI}/v1/realtime/client_secrets",
        "realtime_mini",
        json=body,
        headers={"Authorization": f"Bearer {s.openai_api_key}"},
    )
    data = r.json()
    return Credential(
        provider="realtime_mini",
        transport="webrtc-token",
        model=s.openai_realtime_model,
        voice=s.openai_realtime_voice,
        token=data["value"],
        connect_url=f"{OPENAI}/v1/realtime/calls?model={s.openai_realtime_model}",
        expires_at=datetime.fromtimestamp(data.get("expires_at", 0), tz=timezone.utc).isoformat(),
    )


def gemini_setup(s: Settings, *, instructions: str) -> dict[str, Any]:
    return {
        "model": f"models/{s.gemini_live_model}",
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "languageCode": "en-US",
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": s.gemini_live_voice}},
            },
        },
        "systemInstruction": {"parts": [{"text": instructions}]},
        "inputAudioTranscription": {},
        "outputAudioTranscription": {},
    }


def gemini_credential(s: Settings, *, instructions: str) -> Credential:
    """One-use ephemeral token, locked to our setup so the browser can't change model or prompt."""
    now = datetime.now(timezone.utc)
    setup = gemini_setup(s, instructions=instructions)
    body = {
        "uses": 1,
        "expireTime": (now + timedelta(minutes=s.lab_max_minutes + 5)).isoformat(),
        "newSessionExpireTime": (now + timedelta(minutes=2)).isoformat(),
        "bidiGenerateContentSetup": setup,
    }
    r = _post(f"{GEMINI}/v1alpha/auth_tokens", "gemini_live", json=body, headers={"x-goog-api-key": s.gemini_api_key or ""})
    token = r.json()["name"]
    return Credential(
        provider="gemini_live",
        transport="websocket-token",
        model=s.gemini_live_model,
        voice=s.gemini_live_voice,
        token=token,
        connect_url=(
            "wss://generativelanguage.googleapis.com/ws/"
            "google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained"
        ),
        expires_at=body["expireTime"],
        extra={"setup": setup},
    )


LOCAL_TICKET_AUDIENCE = "ingleis-local-voice"


def local_credential(s: Settings, *, instructions: str, session_id: str = "", recasts: bool = True) -> Credential:
    """The voice-local service trusts tickets signed with JWT_SECRET: the prompt travels inside,
    so the browser can't change it, and the ticket expires quickly."""
    exp = datetime.now(timezone.utc) + timedelta(minutes=s.local_ticket_minutes)
    ticket = jwt.encode(
        # recast: whether the local tutor may echo mistakes back corrected (not in the level check).
        {"aud": LOCAL_TICKET_AUDIENCE, "ins": instructions, "voice": s.local_voice_name, "sid": session_id, "recast": recasts, "exp": exp},
        s.jwt_secret,
        algorithm="HS256",
    )
    return Credential(
        provider="local",
        transport="local-ws",
        model=s.local_llm_model,
        voice=s.local_voice_name,
        token=ticket,
        connect_url=s.local_voice_path,
        expires_at=exp.isoformat(),
    )


FAKE_SCRIPT = [
    "Hey! Nice to meet you. So, tell me a bit about what you do at work.",
    "Oh, interesting. What's the hardest part of that, would you say?",
    "Got it. And how did you end up working on that?",
    "That makes sense. What are you working on this week?",
    "Cool. Alright, that's all for now. Great chat!",
]


def fake_credential() -> Credential:
    return Credential(provider="fake", transport="browser", model="fake", voice="browser", extra={"script": FAKE_SCRIPT})


def choose(s: Settings, *, cheap: bool = False) -> ProviderInfo:
    """VOICE_PROVIDER=auto picks the first configured provider (GPT-Live, then Realtime mini, then
    Gemini Live, then the local voice); a named provider is used if its key is set. With no keys: the fake browser voice.
    cheap (monthly budget nearly spent) picks the cheapest configured provider instead."""
    options = available(s)
    if cheap:
        return min(options, key=lambda p: p.price_per_min_usd)
    if s.voice_provider != "auto":
        for p in options:
            if p.id == s.voice_provider:
                return p
    return options[0]


def mint(
    s: Settings, provider: ProviderInfo, *, instructions: str, relay_url: str, session_id: str = "", recasts: bool = True
) -> Credential:
    """A credential for the browser. GPT-Live has none: the browser sends its SDP offer to
    relay_url (our API), which creates the session server side."""
    if provider.id == "gpt_live":
        return Credential(
            provider="gpt_live",
            transport="webrtc-relay",
            model=provider.model,
            voice=provider.voice,
            connect_url=relay_url,
        )
    if provider.id == "realtime_mini":
        return realtime_credential(s, instructions=instructions)
    if provider.id == "gemini_live":
        return gemini_credential(s, instructions=instructions)
    if provider.id == "local":
        return local_credential(s, instructions=instructions, session_id=session_id, recasts=recasts)
    return fake_credential()

"""The model voice for shadowing: a natural American-English recording of each phrase.

Each phrase is synthesized once and cached as WAV under AUDIO_DIR/tts/ (the audio service reads
it from there to learn the model's own word timings and pitch), so a phrase costs ~$0.002 the
first time anyone hears it and nothing after that.

Providers, in "auto" order: Gemini TTS (gemini-3.8-flash-tts, ~$0.027 per minute of audio from
2027-01-01), OpenAI /v1/audio/speech, and "browser" (no file: the page uses its own speech
synthesis, robotic, only for development without keys)."""

from __future__ import annotations

import base64
import hashlib
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from .config import Settings

GEMINI = "https://generativelanguage.googleapis.com"
OPENAI = "https://api.openai.com"

# How the model voice should sound. Style only (Gemini's docs say accent belongs to the voice).
STYLE = "Relaxed, natural American English, like a friendly coworker. Normal conversational pace, connected speech."
OPENAI_INSTRUCTIONS = (
    "Speak in a natural General American accent, like a friendly coworker in a casual meeting. "
    "Normal conversational pace with natural linking and reductions. Not a narrator, not slow."
)

# Spend is metered as usage kind "tts_seconds"; prices live in budget.TTS_PRICES (Gemini: 25 audio
# tokens per second at $18 per million from 2027-01-01; OpenAI mini TTS: ~$0.015 per minute).


class TtsUnavailable(Exception):
    pass


@dataclass
class Speech:
    path: Path
    key: str  # storage key under AUDIO_DIR, for the audio service
    provider: str
    seconds: float
    cached: bool


def provider(s: Settings) -> str:
    want = s.tts_provider
    if want == "gemini" or (want == "auto" and s.gemini_api_key):
        return "gemini_tts" if s.gemini_api_key else "browser"
    if want == "openai" or (want == "auto" and s.openai_api_key):
        return "openai_tts" if s.openai_api_key else "browser"
    return "browser"


def cache_key(text: str, prov: str, s: Settings) -> str:
    voice = f"{s.gemini_tts_model}/{s.gemini_tts_voice}" if prov == "gemini_tts" else f"{s.openai_tts_model}/{s.openai_tts_voice}"
    h = hashlib.sha256(f"{prov}|{voice}|{text}".encode()).hexdigest()[:32]
    return f"tts/{h}.wav"


def cached(text: str, s: Settings) -> Speech | None:
    """A recording already made for this phrase, by any provider (preferred one first). The cache
    is shared: a phrase someone already paid for plays for everyone, keys or not."""
    pref = provider(s)
    for prov in [pref] + [p for p in ("gemini_tts", "openai_tts") if p != pref]:
        if prov == "browser":
            continue
        key = cache_key(text, prov, s)
        path = Path(s.audio_dir) / key
        if path.exists():
            return Speech(path, key, prov, wav_seconds(path.read_bytes()), True)
    return None


def speak(text: str, s: Settings) -> Speech:
    """The phrase's recording, from cache or freshly synthesized. Raises TtsUnavailable."""
    hit = cached(text, s)
    if hit:
        return hit
    prov = provider(s)
    if prov == "browser":
        raise TtsUnavailable("no_tts_key")
    data = _gemini(text, s) if prov == "gemini_tts" else _openai(text, s)
    if data[:4] != b"RIFF":
        data = pcm16_wav(data, 24_000)
    key = cache_key(text, prov, s)
    path = Path(s.audio_dir) / key
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part")
    tmp.write_bytes(data)
    tmp.replace(path)
    return Speech(path, key, prov, wav_seconds(data), False)


def _post(url: str, **kw: Any) -> httpx.Response:
    try:
        r = httpx.post(url, timeout=40, **kw)
    except httpx.HTTPError as e:
        raise TtsUnavailable(e.__class__.__name__)
    if r.status_code >= 400:
        # Keep the status only: provider bodies can echo request details.
        raise TtsUnavailable(f"status_{r.status_code}")
    return r


def _gemini(text: str, s: Settings) -> bytes:
    body = {
        "model": s.gemini_tts_model,
        "input": [
            {
                "type": "user_input",
                "content": [{"type": "text", "text": text, "annotations": [{"type": "speech_metadata", "style": STYLE}]}],
            }
        ],
        "response_format": {"type": "audio", "mime_type": "audio/wav"},
        "generation_config": {"speech_config": [{"voice": s.gemini_tts_voice}]},
    }
    r = _post(f"{GEMINI}/v1beta/interactions", headers={"x-goog-api-key": s.gemini_api_key or ""}, json=body)
    audio = find_audio(r.json())
    if not audio:
        raise TtsUnavailable("no_audio_in_response")
    return audio


def _openai(text: str, s: Settings) -> bytes:
    r = _post(
        f"{OPENAI}/v1/audio/speech",
        headers={"Authorization": f"Bearer {s.openai_api_key}"},
        json={
            "model": s.openai_tts_model,
            "voice": s.openai_tts_voice,
            "input": text,
            "instructions": OPENAI_INSTRUCTIONS,
            "response_format": "wav",
        },
    )
    return r.content


def find_audio(obj: Any) -> bytes | None:
    """The last base64 audio block anywhere in a Gemini Interactions response. Searched rather than
    read from a fixed path, so a small change in the response shape doesn't break shadowing."""
    found: list[bytes] = []

    def walk(o: Any) -> None:
        if isinstance(o, dict):
            mime = str(o.get("mime_type") or o.get("mimeType") or "")
            if isinstance(o.get("data"), str) and (mime.startswith("audio") or o.get("type") == "audio"):
                try:
                    found.append(base64.b64decode(o["data"]))
                except ValueError:
                    pass
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    walk(obj)
    return found[-1] if found else None


def pcm16_wav(pcm: bytes, rate: int) -> bytes:
    """Wraps headerless 16-bit mono PCM (Gemini's audio/l16) in a WAV header."""
    n = len(pcm)
    return (
        b"RIFF" + struct.pack("<I", 36 + n) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16)
        + b"data" + struct.pack("<I", n) + pcm
    )


def wav_seconds(data: bytes) -> float:
    """Length of a PCM WAV, read from its header (fmt and data chunks)."""
    try:
        pos, rate, bps, ch = 12, 0, 16, 1
        while pos + 8 <= len(data):
            cid, size = data[pos : pos + 4], struct.unpack("<I", data[pos + 4 : pos + 8])[0]
            if cid == b"fmt ":
                _, ch, rate, _, _, bps = struct.unpack("<HHIIHH", data[pos + 8 : pos + 24])
            elif cid == b"data":
                size = min(size, len(data) - pos - 8)  # streamed WAVs can carry a bogus size
                return round(size / (rate * ch * bps / 8), 2) if rate else 0.0
            pos += 8 + size + (size & 1)
    except struct.error:
        pass
    return 0.0

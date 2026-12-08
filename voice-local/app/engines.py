"""The three local models behind small interfaces, so the turn logic can be tested without them:
speech to text (faster-whisper), the text model (any OpenAI-compatible server, Ollama by default)
and text to speech (Kokoro). Voice activity comes from Silero VAD, one instance per conversation
because it keeps state between chunks."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import threading
from collections.abc import AsyncIterator
from typing import Protocol

import httpx
import numpy as np

from .config import Settings

log = logging.getLogger("voice-local")

IN_RATE = 16_000  # what the browser sends
OUT_RATE = 24_000  # what Kokoro produces


class STT(Protocol):
    async def transcribe(self, audio: np.ndarray) -> str: ...


class TTS(Protocol):
    async def speak(self, text: str, voice: str) -> np.ndarray: ...


class LLM(Protocol):
    def stream(self, messages: list[dict], usage: dict) -> AsyncIterator[str]: ...


class VAD(Protocol):
    def prob(self, chunk: np.ndarray) -> float: ...


def pick_device(want: str) -> str:
    if want in ("cuda", "cpu"):
        return want
    try:
        import torch

        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "cpu"


# Whisper invents these on breath, clicks and silence.
_HALLUCINATIONS = {"", "you", "thank you", "thanks for watching", "thank you for watching", "bye", "uh", "um"}


def clean_transcript(text: str) -> str:
    t = " ".join(text.split())
    if re.sub(r"[^a-z ]", "", t.lower()).strip() in _HALLUCINATIONS:
        return ""
    return t


class WhisperSTT:
    def __init__(self, s: Settings, device: str):
        from faster_whisper import WhisperModel

        compute = "float16" if device == "cuda" else "int8"
        self.model = WhisperModel(s.stt_model, device=device, compute_type=compute, download_root=f"{s.models_dir}/whisper")
        self.lock = threading.Lock()

    def _run(self, audio: np.ndarray) -> str:
        with self.lock:
            segments, _ = self.model.transcribe(
                audio, language="en", beam_size=1, vad_filter=False, condition_on_previous_text=False, without_timestamps=True
            )
            return " ".join(seg.text for seg in segments)

    async def transcribe(self, audio: np.ndarray) -> str:
        return clean_transcript(await asyncio.to_thread(self._run, audio))


def to_numpy(audio) -> np.ndarray:
    """Kokoro returns torch tensors (on the GPU when it runs there)."""
    if hasattr(audio, "detach"):
        audio = audio.detach().float().cpu().numpy()
    return np.asarray(audio, dtype=np.float32).reshape(-1)


class KokoroTTS:
    def __init__(self, s: Settings, device: str):
        from kokoro import KPipeline

        self.pipeline = KPipeline(lang_code="a", device=device)  # "a" = American English
        self.speed = s.speed
        self.lock = threading.Lock()

    def _run(self, text: str, voice: str) -> np.ndarray:
        with self.lock:
            parts = [to_numpy(audio) for _, _, audio in self.pipeline(text, voice=voice, speed=self.speed) if audio is not None]
        return np.concatenate(parts) if parts else np.zeros(0, dtype=np.float32)

    async def speak(self, text: str, voice: str) -> np.ndarray:
        return await asyncio.to_thread(self._run, text, voice)


class SileroVAD:
    def __init__(self):
        import torch
        from silero_vad import load_silero_vad

        self.torch = torch
        self.model = load_silero_vad()

    def prob(self, chunk: np.ndarray) -> float:
        return float(self.model(self.torch.from_numpy(chunk), IN_RATE).item())


class OpenAICompatLLM:
    """Streams a chat completion from any OpenAI-compatible server. Thinking is switched off
    (reasoning_effort) and any <think> block that still comes through is dropped."""

    def __init__(self, s: Settings):
        self.s = s
        self.client = httpx.AsyncClient(base_url=s.llm_base_url.rstrip("/"), timeout=httpx.Timeout(60, connect=5))

    async def stream(self, messages: list[dict], usage: dict) -> AsyncIterator[str]:
        body: dict = {
            "model": self.s.llm_model,
            "messages": messages,
            "stream": True,
            "stream_options": {"include_usage": True},
            "max_tokens": self.s.llm_max_tokens,
            "temperature": 0.7,
        }
        if self.s.llm_reasoning:
            body["reasoning_effort"] = self.s.llm_reasoning
        headers = {"Authorization": f"Bearer {self.s.llm_api_key}"}
        think = ThinkFilter()
        async with self.client.stream("POST", "/chat/completions", json=body, headers=headers) as r:
            if r.status_code >= 400:
                raise RuntimeError(f"local LLM {r.status_code}: {(await r.aread())[:200]!r}")
            async for line in r.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    ev = json.loads(data)
                except ValueError:
                    continue
                if ev.get("usage"):
                    usage["input_tokens"] = usage.get("input_tokens", 0) + (ev["usage"].get("prompt_tokens") or 0)
                    usage["output_tokens"] = usage.get("output_tokens", 0) + (ev["usage"].get("completion_tokens") or 0)
                for ch in ev.get("choices") or []:
                    out = think.push((ch.get("delta") or {}).get("content") or "")
                    if out:
                        yield out
        rest = think.flush()
        if rest:
            yield rest


class ThinkFilter:
    """Drops <think>...</think> from streamed text, even when a tag arrives split across chunks."""

    OPEN, CLOSE = "<think>", "</think>"

    def __init__(self):
        self.buf = ""
        self.inside = False

    @staticmethod
    def _partial(text: str, tag: str) -> int:
        """Length of the longest tail of text that could be the start of tag."""
        for n in range(min(len(tag) - 1, len(text)), 0, -1):
            if tag.startswith(text[-n:]):
                return n
        return 0

    def push(self, text: str) -> str:
        self.buf += text
        out = ""
        while self.buf:
            tag = self.CLOSE if self.inside else self.OPEN
            i = self.buf.find(tag)
            if i >= 0:
                if not self.inside:
                    out += self.buf[:i]
                self.buf = self.buf[i + len(tag) :]
                self.inside = not self.inside
                continue
            keep = self._partial(self.buf, tag)
            if not self.inside:
                out += self.buf[: len(self.buf) - keep]
            self.buf = self.buf[len(self.buf) - keep :] if keep else ""
            break
        return out

    def flush(self) -> str:
        rest, self.buf = ("" if self.inside else self.buf), ""
        return rest


class Engines:
    """Loaded once per process and shared by every conversation (each call takes a lock)."""

    def __init__(self, s: Settings):
        self.s = s
        self.device = pick_device(s.device)
        log.info("loading models on %s (stt=%s, llm=%s at %s)", self.device, s.stt_model, s.llm_model, s.llm_base_url)
        self.stt: STT = WhisperSTT(s, self.device)
        self.tts: TTS = KokoroTTS(s, self.device)
        self.llm: LLM = OpenAICompatLLM(s)

    def new_vad(self) -> VAD:
        return SileroVAD()

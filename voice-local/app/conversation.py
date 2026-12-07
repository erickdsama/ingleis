"""One practice conversation: listens to the learner's 16 kHz audio, decides when their turn ends,
and answers with the local text model and voice. Turn based, like Realtime mini, with two things
that make it feel less like a walkie-talkie:

- If the learner starts talking again before the tutor's first word, the tutor drops its answer
  and waits: the two pieces become one turn (they paused to think, they weren't done).
- If the learner talks over the tutor for a moment (barge-in), the tutor stops mid-sentence.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from collections import deque
from collections.abc import Awaitable, Callable

import numpy as np

from .config import Settings
from .engines import IN_RATE, LLM, OUT_RATE, STT, TTS, VAD

log = logging.getLogger("voice-local")

CHUNK = 512  # Silero's window at 16 kHz: 32 ms
CHUNK_MS = CHUNK * 1000 // IN_RATE
SPEECH_P = 0.5
START_CHUNKS = 3  # ~100 ms of speech opens a turn
PREROLL_CHUNKS = 10  # keep ~300 ms before that, so the first syllable isn't cut
MIN_SPEECH_MS = 250  # shorter than this is a cough or a click, not a turn

# Added to the session prompt: the local text model hasn't been trained to talk, so remind it.
VOICE_RULES = (
    "\n\nYou are talking out loud on a voice call. Reply the way a person speaks: plain sentences, "
    "no lists, no markdown, no emojis, no stage directions. Keep each reply short (one to three "
    "sentences) and end with something the learner can answer, unless the session is wrapping up."
)

OPENING = "(The learner just joined. Greet them and start.)"

_SPLIT = re.compile(r"(?<=[.!?])\s+|(?<=[.!?])$")


def clean_for_speech(text: str) -> str:
    t = re.sub(r"[*_#`>\[\]]", "", text)
    t = re.sub(r"\([^)]*\)", "", t) if t.strip().startswith("(") else t
    t = re.sub(r"[\U0001F000-\U0001FAFF☀-➿]", "", t)
    return " ".join(t.split())


class SentenceSplitter:
    """Cuts streamed text into pieces worth speaking: whole sentences, or a clause when one sentence
    runs long, so the first audio is ready quickly."""

    def __init__(self, soft_limit: int = 90):
        self.buf = ""
        self.soft = soft_limit

    def push(self, text: str) -> list[str]:
        self.buf += text
        out: list[str] = []
        while True:
            m = _SPLIT.search(self.buf)
            if m and m.start() > 0:
                out.append(self.buf[: m.start()].strip())
                self.buf = self.buf[m.end() :]
                continue
            if len(self.buf) > self.soft:
                cut = max(self.buf.rfind(", ", 0, self.soft + 20), self.buf.rfind("; ", 0, self.soft + 20))
                if cut > 20:
                    out.append(self.buf[: cut + 1].strip())
                    self.buf = self.buf[cut + 2 :]
                    continue
            break
        return [o for o in out if o]

    def flush(self) -> list[str]:
        rest, self.buf = self.buf.strip(), ""
        return [rest] if rest else []


def pcm16(audio: np.ndarray) -> bytes:
    return (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()


class Conversation:
    def __init__(
        self,
        s: Settings,
        *,
        stt: STT,
        llm: LLM,
        tts: TTS,
        vad: VAD,
        instructions: str,
        voice: str,
        send_json: Callable[[dict], Awaitable[None]],
        send_audio: Callable[[bytes], Awaitable[None]],
        clock: Callable[[], float] = time.monotonic,
    ):
        self.s, self.stt, self.llm, self.tts, self.vad = s, stt, llm, tts, vad
        self.voice = voice or s.voice
        self.send_json, self.send_audio, self.clock = send_json, send_audio, clock
        self.system = instructions + VOICE_RULES + (f"\n{s.llm_prompt_suffix}" if s.llm_prompt_suffix else "")
        self.history: list[dict] = []
        self.notes: list[str] = []
        self.usage: dict = {"input_tokens": 0, "output_tokens": 0, "turns": 0, "tts_seconds": 0.0}

        self.pending = np.zeros(0, dtype=np.float32)
        self.preroll: deque[np.ndarray] = deque(maxlen=PREROLL_CHUNKS)
        self.utterance: list[np.ndarray] = []
        self.in_turn = False
        self.speech_chunks = 0  # consecutive speech chunks (to open a turn)
        self.turn_speech_ms = 0  # speech inside the current turn
        self.silence_ms = 0
        self.held = False

        self.reply: asyncio.Task | None = None
        self.reply_audio_sent = False
        self.playing_until = 0.0  # when the browser will finish playing what we sent
        self.merge_next = False  # the next learner turn continues the previous one
        self.closed = False

    # ---- what the browser sends --------------------------------------------------------------

    async def start(self) -> None:
        self.history.append({"role": "user", "content": OPENING})
        self._answer()

    def hold(self, on: bool) -> None:
        self.held = on

    def notify(self, text: str) -> None:
        self.notes.append(text.strip())

    async def feed(self, pcm: bytes) -> None:
        """Little-endian PCM16 at 16 kHz, any length."""
        if self.closed:
            return
        samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
        self.pending = np.concatenate([self.pending, samples])
        while len(self.pending) >= CHUNK:
            chunk, self.pending = self.pending[:CHUNK], self.pending[CHUNK:]
            await self._chunk(chunk)

    async def close(self) -> dict:
        self.closed = True
        if self.reply and not self.reply.done():
            self.reply.cancel()
        return dict(self.usage)

    # ---- turn taking ---------------------------------------------------------------------------

    def tutor_speaking(self) -> bool:
        return bool(self.reply and not self.reply.done()) or self.clock() < self.playing_until

    async def _chunk(self, chunk: np.ndarray) -> None:
        speech = self.vad.prob(chunk) >= SPEECH_P
        if not self.in_turn:
            self.preroll.append(chunk)
            self.speech_chunks = self.speech_chunks + 1 if speech else 0
            if self.speech_chunks >= START_CHUNKS:
                self.in_turn = True
                self.utterance = list(self.preroll)
                self.turn_speech_ms = self.speech_chunks * CHUNK_MS
                self.silence_ms = 0
                await self._learner_started()
            return

        self.utterance.append(chunk)
        if speech:
            self.turn_speech_ms += CHUNK_MS
            self.silence_ms = 0
            if self.turn_speech_ms >= self.s.barge_in_ms and self.tutor_speaking():
                await self._interrupt()
        else:
            self.silence_ms += CHUNK_MS
        if self.silence_ms >= self.s.end_silence_ms and not self.held:
            await self._learner_finished()

    async def _learner_started(self) -> None:
        # Talking again before the tutor said anything: they weren't done. Drop the answer.
        if self.reply and not self.reply.done() and not self.reply_audio_sent:
            self.reply.cancel()
            self.merge_next = True

    async def _interrupt(self) -> None:
        if self.reply and not self.reply.done():
            self.reply.cancel()
        if self.clock() < self.playing_until or self.reply_audio_sent:
            self.playing_until = 0.0
            await self.send_json({"type": "interrupted"})

    async def _learner_finished(self) -> None:
        audio = np.concatenate(self.utterance) if self.utterance else np.zeros(0, dtype=np.float32)
        speech_ms = self.turn_speech_ms
        self.in_turn, self.utterance, self.speech_chunks, self.silence_ms = False, [], 0, 0
        self.preroll.clear()
        if speech_ms < MIN_SPEECH_MS:
            return
        text = await self.stt.transcribe(audio)
        if not text or self.closed:
            return
        await self.send_json({"type": "transcript", "who": "user", "text": text})
        notes = "".join(f"({n}) " for n in self.notes)
        self.notes = []
        last = self.history[-1] if self.history else None
        if self.merge_next and last and last["role"] == "user":
            last["content"] = f"{last['content']} {notes}{text}".strip()
        else:
            self.history.append({"role": "user", "content": f"{notes}{text}"})
        self.merge_next = False
        self._answer()

    # ---- the tutor's reply ---------------------------------------------------------------------

    def _answer(self) -> None:
        if self.reply and not self.reply.done():
            self.reply.cancel()
        self.reply_audio_sent = False
        self.reply = asyncio.create_task(self._speak())

    async def _speak(self) -> None:
        spoken: list[str] = []
        messages = [{"role": "system", "content": self.system}, *self.history]
        split = SentenceSplitter()
        try:
            async for piece in self.llm.stream(messages, self.usage):
                for sentence in split.push(piece):
                    await self._say(sentence, spoken)
            for sentence in split.flush():
                await self._say(sentence, spoken)
            self.usage["turns"] += 1
            await self.send_json({"type": "tutor_done"})
        except asyncio.CancelledError:
            if spoken:  # the learner heard part of it: keep that part in the conversation
                self.history.append({"role": "assistant", "content": " ".join(spoken) + " —"})
            raise
        except Exception as e:  # the text model or the voice failed: tell the browser, keep listening
            log.exception("reply failed")
            await self.send_json({"type": "error", "message": f"local model: {e.__class__.__name__}"})
            if self.history and self.history[-1]["role"] == "user" and self.history[-1]["content"] == OPENING:
                return
        if spoken:
            self.history.append({"role": "assistant", "content": " ".join(spoken)})

    async def _say(self, sentence: str, spoken: list[str]) -> None:
        text = clean_for_speech(sentence)
        if not text:
            return
        audio = await self.tts.speak(text, self.voice)
        if not len(audio):
            return
        await self.send_json({"type": "transcript", "who": "tutor", "text": (" " if spoken else "") + text, "append": True})
        await self.send_audio(pcm16(audio))
        self.reply_audio_sent = True
        dur = len(audio) / OUT_RATE
        self.usage["tts_seconds"] += dur
        self.playing_until = max(self.clock(), self.playing_until) + dur
        spoken.append(text)

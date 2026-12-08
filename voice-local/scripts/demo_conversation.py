"""Plays a scripted learner against a running voice-local service and saves the conversation as
one WAV, for listening tests (CI's local-mode job runs it; works on any machine too).

    python scripts/demo_conversation.py --url ws://localhost:8095/ws --instructions prompt.txt --out demo/

The learner's lines are synthesized with Kokoro (a male American voice, different from the
tutor's) and contain typical mistakes. Gaps between turns in the WAV are fixed at 0.7 s so the
recording sounds like a call; the real reply times are measured and written to timings.json.
"""

import argparse
import asyncio
import json
import os
import sys
import time
import wave
from pathlib import Path

import jwt
import numpy as np
import websockets

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.engines import to_numpy  # noqa: E402

LEARNER = [
    "Hi! I'm good, thanks. I am working in a new feature for our app this week.",
    "Yes, is a payment integration. We have many problems with the webhooks, they arrive two times sometimes.",
    "I think we need to make the handler idempotent. We store the event ID and we check before to process it.",
    "Yesterday I explain this to my manager, but I was very nervous and I don't remember the right word.",
    "Okay, let me try again. We store every event ID, so if the same event arrives twice, we just ignore it.",
    "Thanks, that was really helpful. I have to go to a meeting now, see you!",
]

OUT_RATE, IN_RATE = 24_000, 16_000
GAP = np.zeros(int(0.7 * OUT_RATE), dtype=np.float32)


def to16k(audio24: np.ndarray) -> np.ndarray:
    n = int(len(audio24) * IN_RATE / OUT_RATE)
    return np.interp(np.linspace(0, len(audio24) - 1, n), np.arange(len(audio24)), audio24).astype(np.float32)


def pcm(audio: np.ndarray) -> bytes:
    return (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()


async def tutor_turn(ws, transcript: list, timeline: list, t0: float) -> float | None:
    """Collects one tutor reply until tutor_done; returns seconds to the first audio."""
    chunks, first, text = [], None, ""
    while True:
        msg = await asyncio.wait_for(ws.recv(), timeout=900)
        if isinstance(msg, bytes):
            if first is None:
                first = time.monotonic() - t0
            chunks.append(np.frombuffer(msg, dtype="<i2").astype(np.float32) / 32768)
            continue
        ev = json.loads(msg)
        if ev["type"] == "transcript" and ev["who"] == "tutor":
            text += ev["text"]
        elif ev["type"] == "transcript" and ev["who"] == "user":
            transcript.append({"speaker": "learner_heard", "text": ev["text"]})
        elif ev["type"] == "recast":
            transcript.append({"speaker": "recast", "said": ev["said"], "better": ev["better"]})
            print(f"  recast: {ev['said']!r} -> {ev['better']!r}", flush=True)
        elif ev["type"] == "error":
            raise RuntimeError(ev["message"])
        elif ev["type"] == "tutor_done":
            break
    audio = np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.float32)
    transcript.append({"speaker": "tutor", "t_ms": int(sum(len(a) for a in timeline) * 1000 / OUT_RATE), "text": text.strip()})
    timeline += [audio, GAP]
    # Let the "browser" finish playing it before the learner talks, or the server hears a barge-in.
    await asyncio.sleep(len(audio) / OUT_RATE + 0.3)
    return first


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="ws://localhost:8095/ws")
    ap.add_argument("--instructions", required=True)
    ap.add_argument("--out", default="demo")
    ap.add_argument("--learner-voice", default="am_michael")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    from kokoro import KPipeline

    tts = KPipeline(lang_code="a", device="cpu")
    secret = os.environ.get("JWT_SECRET", "dev-only-secret-change-me-0000000000000000")
    ticket = jwt.encode(
        {"aud": "ingleis-local-voice", "ins": Path(a.instructions).read_text(), "sid": "demo", "exp": int(time.time()) + 3600},
        secret,
        algorithm="HS256",
    )
    timeline: list[np.ndarray] = []
    transcript: list[dict] = []
    timings: list[dict] = []
    async with websockets.connect(a.url, max_size=None) as ws:
        await ws.send(json.dumps({"type": "start", "ticket": ticket}))
        assert json.loads(await ws.recv())["type"] == "ready"
        first = await tutor_turn(ws, transcript, timeline, time.monotonic())
        timings.append({"turn": "opening", "first_audio_s": first})
        for line in LEARNER:
            said = np.concatenate([to_numpy(x) for _, _, x in tts(line, voice=a.learner_voice) if x is not None])
            transcript.append({"speaker": "learner", "t_ms": int(sum(len(x) for x in timeline) * 1000 / OUT_RATE), "text": line})
            timeline += [said, GAP]
            frames = to16k(np.concatenate([said, np.zeros(int(1.5 * OUT_RATE), dtype=np.float32)]))
            step = IN_RATE // 10
            for i in range(0, len(frames), step):
                await ws.send(pcm(frames[i : i + step]))
                await asyncio.sleep(0.1)  # real time, like a microphone
            # The turn ends after the configured silence; measure from the learner's last word.
            t0 = time.monotonic() - 1.5
            first = await tutor_turn(ws, transcript, timeline, t0)
            timings.append({"turn": line[:40], "first_audio_s": None if first is None else round(first, 2)})
            print(f"learner: {line}\ntutor:   {transcript[-1]['text']}\n  first audio after {timings[-1]['first_audio_s']} s", flush=True)
        await ws.send(json.dumps({"type": "close"}))

    audio = np.concatenate(timeline)
    with wave.open(str(out / "conversation.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(OUT_RATE)
        w.writeframes(pcm(audio))
    (out / "transcript.json").write_text(json.dumps([t for t in transcript if t["speaker"] in ("tutor", "learner")], indent=2))
    (out / "heard.json").write_text(json.dumps(transcript, indent=2))
    (out / "timings.json").write_text(json.dumps(timings, indent=2))
    print(f"saved {len(audio) / OUT_RATE:.0f} s to {out / 'conversation.wav'}")


if __name__ == "__main__":
    asyncio.run(main())

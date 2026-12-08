import asyncio
import json

import jwt
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.conversation import CHUNK, FIX_SYSTEM, Conversation, SentenceSplitter, clean_for_speech, real_fix
from app.engines import OpenAICompatLLM, clean_transcript
from app.main import TICKET_AUDIENCE, create_app

SPEECH = (np.ones(CHUNK) * 0.3 * 32767).astype("<i2").tobytes()
SILENCE = np.zeros(CHUNK, dtype="<i2").tobytes()


class FakeVAD:
    def prob(self, chunk):
        return 1.0 if np.abs(chunk).mean() > 0.1 else 0.0


class FakeSTT:
    def __init__(self, texts):
        self.texts = list(texts)

    async def transcribe(self, audio):
        return self.texts.pop(0) if self.texts else ""


class FakeTTS:
    async def speak(self, text, voice):
        return np.zeros(2400, dtype=np.float32) + 0.01  # 0.1 s per sentence


class FakeLLM:
    def __init__(self, replies, delay=0.0, fixes=None):
        self.replies = list(replies)
        self.calls: list[list[dict]] = []
        self.fix_calls: list[str] = []
        self.fixes = dict(fixes or {})
        self.delay = delay

    async def stream(self, messages, usage):
        if messages[0]["content"] == FIX_SYSTEM:
            said = messages[1]["content"]
            self.fix_calls.append(said)
            yield self.fixes.get(said, "OK")
            return
        self.calls.append([dict(m) for m in messages])
        reply = self.replies.pop(0) if self.replies else "Okay."
        for word in reply.split(" "):
            if self.delay:
                await asyncio.sleep(self.delay)
            yield word + " "
        usage["output_tokens"] = usage.get("output_tokens", 0) + len(reply.split())


class Clock:
    t = 1000.0

    def __call__(self):
        return self.t


def make(llm, stt, clock=None, **kw):
    s = Settings()
    s.end_silence_ms = 320
    s.barge_in_ms = 200
    sent: list[dict] = []
    audio: list[bytes] = []

    async def sj(m):
        sent.append(m)

    async def sa(b):
        audio.append(b)

    conv = Conversation(
        s, stt=stt, llm=llm, tts=FakeTTS(), vad=FakeVAD(), instructions="Be a tutor.", voice="af_heart",
        send_json=sj, send_audio=sa, clock=clock or Clock(), **kw,
    )
    return conv, sent, audio


async def say(conv, chunks=12, silence=12):
    for _ in range(chunks):
        await conv.feed(SPEECH)
    for _ in range(silence):
        await conv.feed(SILENCE)


async def settle(conv):
    if conv.reply:
        try:
            await conv.reply
        except asyncio.CancelledError:
            pass


def test_opening_then_one_turn():
    async def run():
        llm = FakeLLM(["Hi! How was your day?", "Nice. Tell me more."])
        conv, sent, audio = make(llm, FakeSTT(["It was good, I fixed a bug."]))
        await conv.start()
        await settle(conv)
        conv.playing_until = 0  # the browser finished playing the greeting
        await say(conv)
        await settle(conv)
        return llm, conv, sent, audio

    llm, conv, sent, audio = asyncio.run(run())
    assert llm.calls[0][0]["role"] == "system" and "talking out loud" in llm.calls[0][0]["content"]
    assert llm.calls[0][1]["content"].startswith("(The learner just joined")
    assert {"type": "transcript", "who": "user", "text": "It was good, I fixed a bug."} in sent
    roles = [m["role"] for m in conv.history]
    assert roles == ["user", "assistant", "user", "assistant"]
    assert conv.history[1]["content"] == "Hi! How was your day?"
    assert len(audio) == 4  # two sentences per reply
    assert sum(1 for m in sent if m["type"] == "tutor_done") == 2


def test_short_noise_is_not_a_turn():
    async def run():
        llm = FakeLLM([])
        conv, sent, _ = make(llm, FakeSTT(["should not be used"]))
        await say(conv, chunks=4)  # ~130 ms
        return llm, sent

    llm, sent = asyncio.run(run())
    assert llm.calls == [] and sent == []


def test_hold_keeps_the_turn_open():
    async def run():
        llm = FakeLLM(["Sure."])
        conv, sent, _ = make(llm, FakeSTT(["So the thing is, um, we deploy on Fridays."]))
        conv.hold(True)
        await say(conv, silence=40)  # long silence while held: no answer
        assert llm.calls == []
        conv.hold(False)
        await conv.feed(SILENCE)
        await settle(conv)
        return llm

    llm = asyncio.run(run())
    assert len(llm.calls) == 1


def test_talking_again_before_the_answer_merges_turns():
    async def run():
        llm = FakeLLM(["first answer that should be dropped", "Got it."], delay=0.05)
        conv, sent, audio = make(llm, FakeSTT(["I think that", "we should refactor it."]))
        await say(conv)  # first piece ends, the tutor starts thinking
        await asyncio.sleep(0.01)
        await say(conv)  # they keep going before any audio
        await settle(conv)
        return llm, conv

    llm, conv = asyncio.run(run())
    users = [m for m in conv.history if m["role"] == "user"]
    assert len(users) == 1 and users[0]["content"] == "I think that we should refactor it."
    assert conv.history[-1] == {"role": "assistant", "content": "Got it."}


def test_barge_in_stops_the_tutor():
    async def run():
        clock = Clock()
        llm = FakeLLM(["One. Two. Three. Four."], delay=0.0)
        conv, sent, _ = make(llm, FakeSTT(["wait, sorry"]), clock=clock)
        await conv.start()
        await settle(conv)
        assert conv.tutor_speaking()  # 0.4 s of audio still playing in the browser
        for _ in range(8):  # ~250 ms over the tutor
            await conv.feed(SPEECH)
        return sent, conv

    sent, conv = asyncio.run(run())
    assert {"type": "interrupted"} in sent
    assert not conv.tutor_speaking()


def test_notes_go_with_the_next_turn():
    async def run():
        llm = FakeLLM(["Okay.", "Bye!"])
        conv, _, _ = make(llm, FakeSTT(["Yes."]))
        conv.notify("One minute left: wrap up.")
        await say(conv)
        await settle(conv)
        return conv

    conv = asyncio.run(run())
    assert conv.history[0]["content"] == "(One minute left: wrap up.) Yes."


def test_splitter_and_cleaning():
    sp = SentenceSplitter()
    out = sp.push("Hey there! So, ") + sp.push("what did you work on today? I ") + sp.flush()
    assert out == ["Hey there!", "So, what did you work on today?", "I"]
    long = SentenceSplitter(soft_limit=40)
    pieces = long.push("When you explain a technical decision to your manager, start with the impact, then")
    assert pieces and pieces[0].endswith(",")
    assert clean_for_speech("**Great** job 🎉 #1") == "Great job 1"
    assert clean_transcript(" Thank you. ") == "" and clean_transcript("I fixed it") == "I fixed it"


def test_llm_strips_thinking(monkeypatch):
    s = Settings()

    chunks = [
        {"choices": [{"delta": {"content": "<thi"}}]},
        {"choices": [{"delta": {"content": "nk>hmm"}}]},
        {"choices": [{"delta": {"content": "</think>Hello"}}]},
        {"choices": [{"delta": {"content": " there."}}]},
        {"choices": [], "usage": {"prompt_tokens": 50, "completion_tokens": 7}},
    ]
    body = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"

    import httpx

    def handler(req):
        sent = json.loads(req.content)
        assert sent["reasoning_effort"] == "none" and sent["stream"] is True
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    llm = OpenAICompatLLM(s)
    llm.client = httpx.AsyncClient(base_url="http://x/v1", transport=httpx.MockTransport(handler))

    async def run():
        usage: dict = {}
        out = "".join([t async for t in llm.stream([{"role": "user", "content": "hi"}], usage)])
        return out, usage

    out, usage = asyncio.run(run())
    assert out == "Hello there."
    assert usage == {"input_tokens": 50, "output_tokens": 7}


class FakeEngines:
    device = "cpu"

    def __init__(self, s):
        self.stt = FakeSTT(["Hello, I am ready."])
        self.llm = FakeLLM(["Welcome! What do you do?", "Cool."])
        self.tts = FakeTTS()

    def new_vad(self):
        return FakeVAD()


def ticket(**kw):
    s = Settings()
    claims = {"aud": TICKET_AUDIENCE, "ins": "Be a tutor.", "voice": "af_heart", "sid": "x", "exp": 9999999999, **kw}
    return jwt.encode(claims, s.jwt_secret, algorithm="HS256")


def test_websocket_protocol():
    app = create_app(FakeEngines)
    with TestClient(app) as c:
        assert c.get("/health").json()["ok"] is True
        with c.websocket_connect("/ws") as ws:
            ws.send_text(json.dumps({"type": "start", "ticket": ticket()}))
            assert ws.receive_json() == {"type": "ready"}
            first = ws.receive_json()
            assert first["who"] == "tutor" and first["text"] == "Welcome!"
            assert len(ws.receive_bytes()) == 4800  # 0.1 s of 24 kHz PCM16
            ws.send_text(json.dumps({"type": "close"}))
            msgs = []
            while True:
                m = ws.receive()
                if m["type"] == "websocket.close":
                    break
                if m.get("text"):
                    msgs.append(json.loads(m["text"]))
            assert msgs[-1]["type"] == "usage"


def test_websocket_rejects_bad_ticket():
    app = create_app(FakeEngines)
    with TestClient(app) as c:
        with c.websocket_connect("/ws") as ws:
            ws.send_text(json.dumps({"type": "start", "ticket": jwt.encode({"aud": "other"}, "x" * 40, algorithm="HS256")}))
            assert ws.receive_json()["message"] == "bad ticket"


def test_recast_pass_feeds_the_tutor():
    async def run():
        llm = FakeLLM(["Oh, so you explained it yesterday? How did it go?"],
                      fixes={"Yesterday I explain it to my boss.": "Yesterday I explained it to my boss."})
        conv, sent, _ = make(llm, FakeSTT(["Yesterday I explain it to my boss."]))
        await say(conv)
        await settle(conv)
        return llm, conv, sent

    llm, conv, sent = asyncio.run(run())
    assert llm.fix_calls == ["Yesterday I explain it to my boss."]
    note = llm.calls[0][-1]["content"]
    assert note.startswith("Yesterday I explain it to my boss.") and '"Yesterday I explained it to my boss."' in note
    assert {"type": "recast", "said": "Yesterday I explain it to my boss.", "better": "Yesterday I explained it to my boss."} in sent
    assert conv.usage["recasts"] == 1
    assert all("said" not in m for m in llm.calls[0])  # internal keys never reach the model


def test_no_recast_when_correct_or_turned_off():
    async def run(recasts):
        llm = FakeLLM(["Cool."])
        conv, _, _ = make(llm, FakeSTT(["I fixed the bug yesterday."]), recasts=recasts)
        await say(conv)
        await settle(conv)
        return llm

    on = asyncio.run(run(True))
    assert on.fix_calls == ["I fixed the bug yesterday."] and "Private note" not in on.calls[0][-1]["content"]
    off = asyncio.run(run(False))
    assert off.fix_calls == []


def test_real_fix_ignores_cosmetic_rewrites():
    assert real_fix("um I fixed it", "I fixed it.") is None
    assert real_fix("i fixed it", "OK") is None
    assert real_fix("is a payment integration", "It's a payment integration.") == "It's a payment integration."

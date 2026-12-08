"""Local voice partner: WebSocket server the browser talks to during a practice session when the
"local" voice is chosen. No API keys, nothing leaves the machine.

Protocol (one WebSocket per session segment, reached through the web container at /local-voice/ws):
  browser -> server  text   {"type":"start","ticket":"<signed by the API>"}   first message
                     binary PCM16 little endian, 16 kHz mono (the microphone)
                     text   {"type":"hold","on":true|false} | {"type":"notify","text":"..."} | {"type":"close"}
  server -> browser  text   {"type":"ready"} | {"type":"transcript","who":"user"|"tutor","text":"...","append":bool}
                            {"type":"interrupted"} | {"type":"tutor_done"} | {"type":"recast","said":"...","better":"..."} | {"type":"usage",...} | {"type":"error","message":"..."}
                     binary PCM16 little endian, 24 kHz mono (the tutor's voice)
"""

from __future__ import annotations

import asyncio
import json
import logging
from contextlib import asynccontextmanager

import jwt
from fastapi import FastAPI, WebSocket, WebSocketDisconnect

from .config import Settings
from .conversation import Conversation

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("voice-local")

TICKET_AUDIENCE = "ingleis-local-voice"


def read_ticket(s: Settings, token: str) -> dict | None:
    try:
        return jwt.decode(token, s.jwt_secret, algorithms=["HS256"], audience=TICKET_AUDIENCE)
    except jwt.PyJWTError:
        return None


def create_app(engines_factory=None) -> FastAPI:
    s = Settings()
    state: dict = {}

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if engines_factory:
            state["engines"] = engines_factory(s)
        else:
            from .engines import Engines

            # Loading takes a while the first time (downloads Whisper and Kokoro); /health says when.
            state["engines"] = await asyncio.to_thread(Engines, s)
        yield

    app = FastAPI(title="Ingleis local voice", lifespan=lifespan)

    @app.get("/health")
    def health():
        e = state.get("engines")
        return {"ok": e is not None, "device": getattr(e, "device", None), "llm": s.llm_model, "stt": s.stt_model, "voice": s.voice}

    @app.websocket("/ws")
    async def ws(sock: WebSocket):
        await sock.accept()
        engines = state.get("engines")
        try:
            first = json.loads(await asyncio.wait_for(sock.receive_text(), timeout=10))
        except (asyncio.TimeoutError, ValueError, WebSocketDisconnect):
            await sock.close(code=4400)
            return
        ticket = read_ticket(s, str(first.get("ticket", ""))) if first.get("type") == "start" else None
        if not ticket:
            await sock.send_text(json.dumps({"type": "error", "message": "bad ticket"}))
            await sock.close(code=4401)
            return
        if engines is None:
            await sock.send_text(json.dumps({"type": "error", "message": "models still loading"}))
            await sock.close(code=4503)
            return

        lock = asyncio.Lock()

        async def send_json(msg: dict):
            async with lock:
                await sock.send_text(json.dumps(msg))

        async def send_audio(b: bytes):
            async with lock:
                await sock.send_bytes(b)

        conv = Conversation(
            s,
            stt=engines.stt,
            llm=engines.llm,
            tts=engines.tts,
            vad=engines.new_vad(),
            instructions=str(ticket.get("ins", "")),
            voice=str(ticket.get("voice", "")),
            recasts=bool(ticket.get("recast", True)),
            send_json=send_json,
            send_audio=send_audio,
        )
        await send_json({"type": "ready"})
        await conv.start()
        log.info("session %s started", ticket.get("sid"))
        try:
            async with asyncio.timeout(s.max_minutes * 60):
                while True:
                    msg = await sock.receive()
                    if msg["type"] == "websocket.disconnect":
                        break
                    if msg.get("bytes"):
                        await conv.feed(msg["bytes"])
                        continue
                    try:
                        ev = json.loads(msg.get("text") or "{}")
                    except ValueError:
                        continue
                    if ev.get("type") == "hold":
                        conv.hold(bool(ev.get("on")))
                    elif ev.get("type") == "notify":
                        conv.notify(str(ev.get("text", ""))[:500])
                    elif ev.get("type") == "close":
                        await send_json({"type": "usage", **(await conv.close())})
                        await sock.close()
                        return
        except (WebSocketDisconnect, TimeoutError, RuntimeError):
            pass
        finally:
            await conv.close()
            log.info("session %s ended", ticket.get("sid"))

    return app


app = create_app()

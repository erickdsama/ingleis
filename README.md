# Ingleis

An open-source app to **practice speaking English** with a natural voice partner. You talk most of
the time; it recasts your mistakes without stopping you, gives you the detail at the end, and builds
the next session from what you got wrong. It adapts to any profile (a developer, a nurse, a sales
manager): your job and goal are data you fill in, nothing is written for one person.

Not a Duolingo: no streaks, no lives. Progress is fewer filler words, longer sentences and
structures you now use without thinking.

> **Status: MVP in progress.** Accounts, profile, onboarding and voice sessions (diagnostic,
> work situations, structures, 4/3/2 stories, free talk) are in; evaluation, review cards and the
> skill map come next. The voice provider is `VOICE_PROVIDER=auto` (first one with a key). **Phase 0:** Before building the app we pick the voice with data: a blind test between
> GPT-Live, gpt-realtime mini and Gemini Live, plus a check of whether the microphone survives a
> locked iPhone screen in a PWA. See [docs/phase-0.md](docs/phase-0.md).

## Install (no clone, nothing to compile)

You need Docker. One command downloads two files (`docker-compose.yml` and `.env`) into
`~/ingleis`, asks for your keys and starts prebuilt images from GitHub Container Registry
(amd64 and arm64):

```bash
curl -fsSL https://raw.githubusercontent.com/erickdsama/ingleis/main/deploy/install.sh | sh
open http://localhost:8088
```

**Free mode:** have an NVIDIA GPU with 8 GB or more? The installer offers to run the voice partner
and the evaluation on it with open models (Whisper + Qwen/Gemma in Ollama + Kokoro): no API keys,
$0. It sounds less natural than GPT-Live and corrects in less depth; see
[docs/local-mode.md](docs/local-mode.md) for hardware and trade-offs.

Prefer to do it by hand? See [deploy/docker-compose.yml](deploy/docker-compose.yml). Update with
`docker compose pull && docker compose up -d` in `~/ingleis`. Landing page: [site/](site/).

## Run it from source

```bash
cp .env.example .env      # add OPENAI_API_KEY and/or GEMINI_API_KEY (bring your own keys)
docker compose up --build
open http://localhost:8088
```

Ports busy (for example another project on 8000)? Set `WEB_PORT` / `API_PORT` in `.env`.

With no keys it still runs, with a fake browser voice, so you can try the flow.

### From your phone

Phones only give the microphone to HTTPS pages, so `http://192.168.x.x:8088` won't work. Set
`LAB_ACCESS_CODE` in `.env` (anyone with the link could otherwise spend your credit), then:

```bash
docker compose --profile phone up --build
```

Open the `https://….trycloudflare.com` address printed in the logs on your phone, enter the code,
and add it to the home screen. The address changes every time the tunnel restarts.

## Develop

```bash
# Database (Postgres on 127.0.0.1:5442, plus an ingleis_test database for the tests)
docker compose up -d db

# API (Python 3.12+, uv)
cd api && uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload                         # :8000
uv run pytest
uv run alembic revision --autogenerate -m "..."              # after changing app/models.py

# Web (Node 22)
cd web && npm install && npm run dev                         # :5173, proxies /v1 to :8000
npm run typecheck
```

## Stack

| Piece | Tech | Phase |
| --- | --- | --- |
| App | Vite + React + TypeScript, PWA | 0 |
| Phone app | Flutter, Android and iOS ([mobile/](mobile/README.md)) | MVP |
| API | Python + FastAPI + Postgres (SQLAlchemy, Alembic) | 0 / MVP |
| Voice | GPT-Live 1.1 / gpt-realtime mini / Gemini Live behind one `VoiceProvider` | 0 |
| Worker | Go + River, evaluates each session | MVP |
| Audio | Rust + whisper.cpp: word timings, fillers, pauses, AS-units | MVP |
| Evaluation | Claude Opus 5.5, strict JSON anchored to timestamps | MVP |
| Free mode | `voice-local` (Python: faster-whisper + Silero VAD + Kokoro) and Ollama, `local` profile | MVP |

Keys never reach the browser: the API mints short-lived credentials (or relays the WebRTC offer, for
GPT-Live).

Sharing your server? Only the first account (the owner) uses the keys in `.env`. Everyone else adds
their own OpenAI / Anthropic / Gemini keys in Perfil > Tus llaves, so they never spend your credit.
Those keys are stored encrypted (AES-256-GCM, `KEYS_SECRET` or `JWT_SECRET`) and only the last 4
characters are ever shown. Perfil > Gastos shows each person's estimated spend; the owner also sees
every account. In free mode the local voice and evaluator are open to every account at no cost.

## License

[MIT](LICENSE). Level lists will come from the CEFR-J profiles (free, with citation) and Octanove
C1/C2 (CC BY-SA 4.0); see the design notes when they land.

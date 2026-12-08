# Free mode: local models, no API keys

For people who have a capable GPU and would rather not pay for APIs. The voice partner and the
evaluation run on your own machine; nothing leaves it and nothing is billed. It is an option next
to GPT-Live and Claude, not a replacement: if keys are configured too, `VOICE_PROVIDER=auto` still
picks GPT-Live first, and from 80% of the monthly budget the app switches to the free voice.

## How it works

Open speech-to-speech models that listen and talk at the same time (Moshi, Haru-4B, NVIDIA's
duplex models) exist, but in December 2026 they either need the whole GPU for themselves or don't
follow a tutor's plan well. So free mode is a cascade of proven parts, each swappable:

| Piece | Default | Where |
| --- | --- | --- |
| Hears you | faster-whisper `small.en` + Silero VAD | `voice-local` service |
| Thinks and answers | `qwen3.5:9b` in Ollama (any OpenAI-compatible server works) | `ollama` service |
| Speaks | Kokoro 82M, voice `af_heart` (American English) | `voice-local` service |
| Evaluates the session | the same local model, same prompt and schema as Claude | worker, `LLM_PROVIDER=local` |
| Transcribes your recording | whisper.cpp, as always | `audio` service |

The browser streams your microphone to `voice-local` over a WebSocket (`/local-voice/ws`, proxied
by the web container). The API signs a short ticket with the session prompt, so the browser can't
change it. The tutor answers sentence by sentence as the model writes, so the first words come
before the whole reply is ready.

Small models rarely notice a learner's mistake while chatting, so each learner turn first goes
through a short, separate "fix this sentence" call; when it finds a real mistake, the tutor is told
to echo the idea back correctly at the start of its reply (a recast), never pointing it out. It adds
a few hundred milliseconds per turn on a GPU (`LOCAL_RECAST_PASS=false` turns it off) and is
skipped in the level check, where the tutor must not correct. After an evaluation, each correction
the local model wrote gets a narrow yes/no check ("was the learner's line really wrong?") and
corrections of lines that were already right are dropped.

Turn taking is server side: about 0.9 s of silence ends your turn (`LOCAL_END_SILENCE_MS`).
"Hold to keep thinking" suspends that. If you start talking again before the tutor's first word,
it drops its answer and waits for you; if you talk over it for a moment, it stops.

## Hardware

Measured VRAM depends on drivers and context; these are the targets the installer uses.

| VRAM | Text model | Live Whisper | Total in use (approx.) |
| --- | --- | --- | --- |
| 8 GB | `qwen3.5:4b` | `base.en` | ~6 GB |
| 12 GB (e.g. RTX 3060) | `qwen3.5:9b` | `small.en` | ~10 GB |
| 16 GB | `gemma4:12b` | `small.en` | ~12 GB |
| 24 GB+ | `gemma4:26b` | `medium.en` | ~21 GB |

Other things on the GPU (your desktop, a browser, another model) count against it. Also plan
~8 GB of free RAM and ~20 GB of disk (the voice image is ~9 GB, the 9B model ~6.6 GB).

- **NVIDIA on Linux (or Windows with WSL2):** driver + [nvidia-container-toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).
  Profile `local`.
- **Mac (Apple Silicon, 16 GB+):** Docker on a Mac has no GPU. Install Ollama natively (it uses
  Metal), `ollama pull qwen3.5:9b`, and use profile `local-host`; Whisper and Kokoro then run on
  the CPU inside Docker (slower turns). Not tested yet.
- **Ollama already running on the host:** profile `local-host`, as on a Mac.
- **AMD GPUs:** not wired up yet (Ollama has a ROCm image; `voice-local` would run on the CPU).

## Turning it on

The installer offers it when it finds an NVIDIA GPU, and picks the models by VRAM:

```bash
curl -fsSL https://raw.githubusercontent.com/erickdsama/ingleis/main/deploy/install.sh | sh
# existing install, after installing the container toolkit:
curl -fsSL https://raw.githubusercontent.com/erickdsama/ingleis/main/deploy/install.sh | INGLEIS_FREE=1 sh
```

By hand, in `.env` (see the "Free mode" block in `env.example`):

```bash
COMPOSE_PROFILES=local
LOCAL_VOICE=true          # offer the local voice
LLM_PROVIDER=local        # evaluate with the local model (leave it out to keep Claude)
LOCAL_LLM_MODEL=qwen3.5:9b
LOCAL_STT_MODEL=small.en
```

Then `docker compose up -d`. The first start downloads the model (`ollama-pull`) and Whisper and
Kokoro (`voice-local`); `docker compose logs -f ollama-pull voice-local` shows progress.

Mixing is fine: local voice with Claude evaluations (keep `ANTHROPIC_API_KEY`, leave
`LLM_PROVIDER` unset), or GPT-Live with local evaluations.

## What you give up (honestly)

- **Turn taking.** GPT-Live listens while it talks and answers in ~0.5 s. Here it is turn based:
  about 1 to 2 s on a 12 GB GPU after you stop, plus the silence that ends your turn.
- **Voice.** Kokoro is the most natural small open voice, but it is still a reading voice: less
  laughter, fewer "mm-hm"s, steadier rhythm than GPT-Live.
- **Teaching.** A 9B model follows the session plan less reliably than GPT-Live; the recast pass
  and the correction check close part of the gap. Its evaluations are shorter and more generic
  than Claude's. Bigger GPUs help.
- **Pronunciation.** Same Whisper-based checks as the paid mode; nothing is lost there.

Want to hear it before installing? The `Local mode` workflow on GitHub runs the whole stack on a
CPU runner with a scripted learner and uploads the conversation as an artifact
(`local-demo/conversation.wav`), plus the local evaluation of it.

## Tuning

| Variable | Default | What it does |
| --- | --- | --- |
| `LOCAL_LLM_URL` | `http://ollama:11434/v1` | Any OpenAI-compatible `/v1` (llama.cpp, LM Studio, vLLM) |
| `LOCAL_LLM_REASONING` | `none` | Turns thinking off for the live voice (it adds seconds) |
| `LOCAL_LLM_PROMPT_SUFFIX` | empty | `/no_think` for Qwen 3 on old Ollama builds |
| `LOCAL_EVAL_REASONING` | empty | Let the evaluator think (slower, sometimes better); `none` for speed |
| `LOCAL_EVAL_TIMEOUT_MIN` | `15` | Raise it for slow GPUs or CPU-only evaluation |
| `LOCAL_VOICE_NAME` | `af_heart` | Kokoro voice: `af_bella`, `af_nicole`, `am_michael`, `am_fenrir` |
| `LOCAL_VOICE_SPEED` | `1.0` | Slower for lower levels, e.g. `0.9` |
| `LOCAL_RECAST_PASS` | `true` | The extra pass that lets the tutor recast mistakes |
| `LOCAL_END_SILENCE_MS` | `900` | Raise it if the tutor jumps in while you think |
| `LOCAL_BARGE_IN_MS` | `350` | Speech over the tutor needed to stop it |
| `OLLAMA_CONTEXT_LENGTH` | `16384` | Long sessions need room for the whole transcript |
| `OLLAMA_NUM_PARALLEL` | `2` | A live turn can run while an evaluation does |

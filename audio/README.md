# Audio service (Rust)

Turns the learner's recorded mic chunks into a timestamped transcript plus delivery metrics
(words per minute, filler words, long pauses) and a waveform. Stateless; the Go worker calls it
over internal HTTP and it reads the chunk files from the shared audio folder.

Ported from Cracker Interviewer's audio service. Differences: English sessions by default, a
Whisper prompt with typical learner mistakes so the transcript stays verbatim (Whisper otherwise
"fixes" grammar, which would hide the errors we want to correct), and Spanish fillers counted in
English speech ("eh", "este", "o sea").

## Run

```sh
./scripts/download-model.sh          # once: models/ggml-small.bin (~470 MB); "base" for slow machines
cargo run --release                  # listens on 0.0.0.0:8090
```

Without a model it falls back to a **fake transcriber** (finds speech by energy, placeholder
words) so the rest of the pipeline works. Force a mode with `AUDIO_TRANSCRIBER=whisper|fake`.

| Env | Default |
| --- | --- |
| `BIND` | `0.0.0.0:8090` |
| `STORAGE_DIR` | `./data` (the API's `AUDIO_DIR`) |
| `WHISPER_MODEL` | `./models/ggml-small.bin` |
| `AUDIO_TRANSCRIBER` | auto |

Needs `ffmpeg` on PATH; building needs `cmake` and `clang` (whisper.cpp).

## API

`POST /v1/analyze`

```json
{"language": "en", "segments": [{"start_ms": 0, "files": ["<user>/<session>/001-00000.webm"]}]}
```

Each segment's chunk files are concatenated in order (MediaRecorder timeslices form one stream).
`start_ms` is the active session time when that segment started; all returned times are on that
timeline. File keys are relative to `STORAGE_DIR` and may not escape it.

Response: `duration_ms`, `words[] {text,start_ms,end_ms,prob}`, `segments[] {text,start_ms,end_ms}`,
`metrics {speaking_ms, words, wpm, long_pauses[], fillers{}, filler_total, filler_per_min}`,
`waveform` (one 0-255 peak per 100 ms), `transcriber`.

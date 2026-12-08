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

`POST /v1/meeting` (an uploaded real meeting)

```json
{"language": "en", "file": "<user>/meetings/<id>.m4a",
 "practice": [{"start_ms": 0, "files": ["<user>/<session>/001-00000.webm"]}],
 "practice_exclude": [{"start_ms": 1000, "end_ms": 4000}]}
```

Transcribes the whole recording (any format ffmpeg reads, video included, up to 2 h), splits it
into lines (a new line after a 0.7 s pause or a new Whisper segment) and groups the lines into
voices (`src/speakers.rs`: MFCC + pitch prints, average-linkage clustering cut on a fixed
distance). `practice` is some of the learner's own practice audio, minus `practice_exclude` (the
tutor): the voice that sounds closest is returned as `guess`, with `confident` when it clearly
stands out. Response: `duration_ms`, `transcriber`, `lines[] {start_ms,end_ms,text,speaker,words[]}`,
`speakers[] {id,talk_ms,lines,sample_start_ms,sample_end_ms,sample_text,distance}` (ordered by
talk time), `guess`, `confident`. It is a guess: the app asks the learner to confirm by listening.

Check the separation by hand with four espeak voices: `sh scripts/meeting-voices.sh /tmp/mt`, then
`MEETING_RAW=/tmp/mt cargo test --release real_voices -- --ignored --nocapture`.

`POST /v1/metrics` `{"language": "en", "words": [...]}` returns the delivery metrics for words
already transcribed (the learner's lines of a meeting).

`POST /v1/pronounce` (shadowing and pronunciation)

```json
{"file": "<user>/shadow/<id>.webm", "language": "en"}
```

One short recording (first 20 s). Returns `words` (text, start/end ms, Whisper confidence
`prob`), transcribed **without any prompt** so a word that didn't sound right comes out as what
it sounded like instead of being "guessed" from context, plus `pitch_hz` (F0 every `hop_ms` = 10
ms, 0 when unvoiced; YIN, see `src/pitch.rs`). The API compares this with the model voice's own
analysis (`api/app/pronounce.py`).

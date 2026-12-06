# Phase 0: choose the voice, check the iPhone

Two questions to answer before building on top of a voice provider.

## 1. Blind voice test

`/lab` in the app. Each provider in `.env` gets a random letter (A, B, C); you don't know which is
which until all of them are rated. All three receive exactly the same tutor prompt
(`api/app/prompts.py`, version `tutor-lab-v1`) built from the profile you enter.

| Letter hides | Model | Transport | Turn-taking |
| --- | --- | --- | --- |
| GPT-Live | `gpt-live-1.1` | WebRTC, SDP relayed by our API (`POST /v1/live/sessions`) | Full duplex, decides by context |
| Realtime mini | `gpt-realtime-2.1-mini` | WebRTC with an ephemeral token | `semantic_vad`, eagerness `low` |
| Gemini Live | `gemini-3.1-flash-live-preview` | WebSocket with a one-use ephemeral token | Server VAD |

### Protocol

1. Wear headphones. Echo makes the automatic metrics noisy.
2. Same topic every time: talk about your work this week, like in a real meeting. Pause to think
   the way you normally would; don't speed up for the machine.
3. 10 minutes per voice. One a day is fine; the trial is kept in the browser.
4. Every time a voice takes your turn while you were still thinking, tap **Me cortó**.
5. Rate right after hanging up: naturalness, American accent, patience, would you use it daily.

### What gets measured

All from audio levels, the same way for every provider:

- **Response time:** end of your speech to the first tutor audio (median).
- **Cut-ins:** the tutor starts within 1.2 s of you going quiet and you resume within 2 s (you
  weren't done). GPT-Live's short backchannels ("mm-hm") can count here; that's why the manual
  **Me cortó** count is kept separately and weighs more.
- **Talk share:** your speaking time against the tutor's. Target: you 65% or more.
- **Usage** as reported by the provider (GPT-Live `session.closed`, Realtime `response.done`
  tokens, Gemini `usageMetadata`) to check the real cost per minute against the estimates.

Results: `/results`, or `GET /v1/lab/runs` (raw runs with transcripts plus a per-provider
summary). Stored as JSON Lines in the `data` volume.

### How to decide

Drop any provider with naturalness or accent under 4. Among the rest, prefer fewer **Me cortó**
per 10 minutes, then the higher talk share, then the cost. Speed under ~1 s matters less than
not being cut off.

## 2. Microphone with the iPhone locked

`/mic` in the app, opened from the **home-screen icon** (Safari → Share → Add to Home Screen),
not from Safari.

1. Tap Empezar and count out loud.
2. Lock the screen for ~20 s while you keep counting.
3. Unlock, come back, tap Terminar.

JavaScript is frozen while the screen is locked, so the proof is the recording: if it is shorter
than the wall-clock time, or silent during the locked stretch, the microphone was cut. Run it twice:
with the soft tone playing (closer to a real session, where the tutor's audio is playing) and with
the microphone only. Listen to the recording on the result screen to confirm.

If iOS cuts the microphone in the PWA, hands-free practice with the screen off needs the same web
code wrapped with Capacitor later; nothing gets rewritten.

## Sources checked (Dec 2026)

- GPT-Live: [getting started](https://developers.openai.com/api/docs/guides/live),
  [WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live),
  [managing sessions](https://developers.openai.com/api/docs/guides/live-conversations),
  [model page](https://developers.openai.com/api/docs/models/gpt-live-1.1) ($0.05/min active,
  $0.02/min standby).
- Gemini Live: [WebSockets](https://ai.google.dev/gemini-api/docs/live-api/get-started-websocket),
  [API reference](https://ai.google.dev/api/live),
  [ephemeral tokens](https://ai.google.dev/gemini-api/docs/ephemeral-tokens).

Not yet verified against a live call: the GPT-Live voice field (`session.audio.output.voice`) and
standby settings, and the Gemini token endpoint (`v1alpha/auth_tokens`) and voice name. If a
provider fails to connect, these are the first suspects; all are configurable in `.env` or in
`api/app/voice.py`.

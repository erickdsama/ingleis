import { api, type Credential, type Profile, type ProviderInfo } from "../api/client";

/** Where a provider gets its connection from: the lab endpoints, or a practice session's start. */
export interface Source {
  credential(): Promise<Credential>;
  /** GPT-Live only: send the SDP offer to our API and get the answer. */
  relay(sdp: string): Promise<string>;
}

export function labSource(provider: string, profile: Profile): Source {
  return {
    credential: () => api<Credential>("/v1/lab/credential", { method: "POST", json: { provider, profile } }),
    relay: async (sdp) =>
      (await api<{ sdp: string }>("/v1/lab/gpt-live", { method: "POST", json: { sdp, profile } })).sdp,
  };
}
import { b64FromBytes, bytesFromB64, rms } from "./audio";

/** What a provider reports back to the session. Speaking detection itself is done by the
 * session from audio levels, the same way for every provider, so the blind test is fair. */
export interface Hooks {
  transcript(who: "user" | "tutor", text: string, append: boolean): void;
  error(message: string): void;
  dropped(): void;
  userSpeaking(): boolean;
}

export interface VoiceProvider {
  connect(): Promise<void>;
  /** Closes gracefully and returns the provider's usage report, if it gives one. */
  close(): Promise<Record<string, unknown> | null>;
  /** Loudness of the tutor's audio, 0..1. */
  outputLevel(): number;
  /** "Hold to keep thinking": while on, the tutor must not take the turn. */
  hold(on: boolean): void;
  /** Silent instruction for the tutor (for example "one minute left, wrap up"). */
  notify(text: string): void;
}

export function createProvider(
  info: Pick<ProviderInfo, "transport">,
  source: Source,
  mic: MediaStream,
  ctx: AudioContext,
  hooks: Hooks,
): VoiceProvider {
  switch (info.transport) {
    case "webrtc-relay":
      return new GptLive(source, mic, ctx, hooks);
    case "webrtc-token":
      return new RealtimeMini(source, mic, ctx, hooks);
    case "websocket-token":
      return new GeminiLive(source, mic, ctx, hooks);
    case "local-ws":
      return new LocalVoice(source, mic, ctx, hooks);
    default:
      return new BrowserVoice(source, hooks);
  }
}

/** Shared WebRTC plumbing for the two OpenAI providers. */
abstract class OpenAIWebRTC implements VoiceProvider {
  protected pc: RTCPeerConnection | null = null;
  protected dc: RTCDataChannel | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private analyser: AnalyserNode | null = null;
  private buf = new Float32Array(512);

  constructor(
    protected source: Source,
    protected mic: MediaStream,
    protected ctx: AudioContext,
    protected hooks: Hooks,
  ) {}

  abstract hold(on: boolean): void;
  abstract notify(text: string): void;

  protected abstract exchange(offer: string): Promise<string>;
  protected abstract onEvent(ev: Record<string, any>): void;

  protected async open(waitForIce: boolean): Promise<void> {
    const pc = new RTCPeerConnection();
    this.pc = pc;
    this.audioEl = new Audio();
    this.audioEl.autoplay = true;
    pc.ontrack = (e) => {
      const remote = e.streams[0];
      this.audioEl!.srcObject = remote;
      const src = this.ctx.createMediaStreamSource(remote);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      src.connect(this.analyser);
    };
    pc.addTrack(this.mic.getAudioTracks()[0], this.mic);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") this.hooks.dropped();
    };
    // The data channel and its listeners must exist before the offer.
    const dc = pc.createDataChannel("oai-events");
    this.dc = dc;
    const opened = new Promise<void>((resolve, reject) => {
      dc.onopen = () => resolve();
      setTimeout(() => reject(new Error("data channel timeout")), 15_000);
    });
    dc.onmessage = (m) => {
      try {
        this.onEvent(JSON.parse(m.data));
      } catch {
        /* ignore malformed */
      }
    };
    await pc.setLocalDescription(await pc.createOffer());
    if (waitForIce) await iceGathered(pc);
    const answer = await this.exchange(pc.localDescription!.sdp);
    await pc.setRemoteDescription({ type: "answer", sdp: answer });
    await opened;
  }

  protected send(ev: unknown) {
    if (this.dc?.readyState === "open") this.dc.send(JSON.stringify(ev));
  }

  abstract connect(): Promise<void>;

  outputLevel() {
    return rms(this.analyser, this.buf);
  }

  protected teardown() {
    this.dc?.close();
    this.pc?.close();
    if (this.audioEl) this.audioEl.srcObject = null;
    this.pc = null;
    this.dc = null;
  }

  async close(): Promise<Record<string, unknown> | null> {
    this.teardown();
    return null;
  }
}

function iceGathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    pc.addEventListener("icegatheringstatechange", check);
    setTimeout(done, 3_000); // enough candidates by then; don't hang on slow STUN
  });
}

/** GPT-Live: full duplex. Our API relays the SDP offer because sessions are created server side. */
class GptLive extends OpenAIWebRTC {
  private started: (() => void) | null = null;
  private closed: ((u: Record<string, unknown> | null) => void) | null = null;

  async connect() {
    const started = new Promise<void>((resolve, reject) => {
      this.started = resolve;
      setTimeout(() => reject(new Error("session.started timeout")), 15_000);
    });
    await this.open(true);
    await started;
  }

  protected async exchange(offer: string) {
    return this.source.relay(offer);
  }

  hold(on: boolean) {
    // Muted input: GPT-Live hears nothing to answer, so it keeps waiting.
    this.send({ type: on ? "session.input_audio.mute" : "session.input_audio.unmute" });
  }

  notify(text: string) {
    this.send({ type: "session.instructions.append", delegation_id: null, content: text });
  }

  protected onEvent(ev: Record<string, any>) {
    switch (ev.type) {
      case "session.started":
        this.started?.();
        break;
      case "session.input_transcript.delta":
        this.hooks.transcript("user", ev.delta ?? "", true);
        break;
      case "session.output_transcript.delta":
        this.hooks.transcript("tutor", ev.delta ?? "", true);
        break;
      case "session.closed":
        this.closed?.(ev.usage ?? ev.session?.usage ?? null);
        break;
      case "error":
        this.hooks.error(ev.error?.message ?? "error");
        break;
    }
  }

  async close() {
    if (this.dc?.readyState !== "open") {
      this.teardown();
      return null;
    }
    // Graceful close so the final usage arrives; give up after 5 s.
    const usage = await new Promise<Record<string, unknown> | null>((resolve) => {
      this.closed = resolve;
      this.send({ type: "session.close" });
      setTimeout(() => resolve(null), 5_000);
    });
    this.teardown();
    return usage;
  }
}

/** gpt-realtime mini: turn based, semantic VAD with low eagerness, ephemeral token. */
class RealtimeMini extends OpenAIWebRTC {
  private cred: Credential | null = null;
  private usage = { input_tokens: 0, output_tokens: 0, input_audio_tokens: 0, output_audio_tokens: 0, cached_tokens: 0 };

  async connect() {
    this.cred = await this.source.credential();
    await this.open(false);
    this.send({ type: "response.create" }); // the tutor opens
  }

  protected async exchange(offer: string) {
    const r = await fetch(this.cred!.connect_url, {
      method: "POST",
      body: offer,
      headers: { Authorization: `Bearer ${this.cred!.token}`, "Content-Type": "application/sdp" },
    });
    if (!r.ok) throw new Error(`realtime ${r.status}`);
    return r.text();
  }

  hold(on: boolean) {
    // Keep detecting speech, but don't answer automatically while held.
    this.send({
      type: "session.update",
      session: {
        type: "realtime",
        audio: { input: { turn_detection: { type: "semantic_vad", eagerness: "low", create_response: !on, interrupt_response: true } } },
      },
    });
    if (!on) this.send({ type: "response.create" });
  }

  notify(text: string) {
    this.send({
      type: "conversation.item.create",
      item: { type: "message", role: "system", content: [{ type: "input_text", text }] },
    });
  }

  protected onEvent(ev: Record<string, any>) {
    switch (ev.type) {
      case "conversation.item.input_audio_transcription.completed":
        if (ev.transcript) this.hooks.transcript("user", ev.transcript, false);
        break;
      case "response.output_audio_transcript.done":
        if (ev.transcript) this.hooks.transcript("tutor", ev.transcript, false);
        break;
      case "response.done": {
        const u = ev.response?.usage;
        if (u) {
          this.usage.input_tokens += u.input_tokens ?? 0;
          this.usage.output_tokens += u.output_tokens ?? 0;
          this.usage.input_audio_tokens += u.input_token_details?.audio_tokens ?? 0;
          this.usage.output_audio_tokens += u.output_token_details?.audio_tokens ?? 0;
          this.usage.cached_tokens += u.input_token_details?.cached_tokens ?? 0;
        }
        break;
      }
      case "error":
        this.hooks.error(ev.error?.message ?? "error");
        break;
    }
  }

  async close() {
    this.teardown();
    return { ...this.usage };
  }
}

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("ingleis-tap", Tap);
`;

/** Gemini Live over WebSocket: we send 16 kHz PCM and play the 24 kHz PCM it returns. */
class GeminiLive implements VoiceProvider {
  private ws: WebSocket | null = null;
  private node: AudioWorkletNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private out: GainNode;
  private analyser: AnalyserNode;
  private buf = new Float32Array(512);
  private playhead = 0;
  private playing = new Set<AudioBufferSourceNode>();
  private pending: Float32Array[] = [];
  private pendingLen = 0;
  // Gemini Live reports usage per turn and re-bills the whole context each turn: sum them.
  private usage = { prompt_tokens: 0, response_tokens: 0, prompt_audio_tokens: 0, response_audio_tokens: 0, turns: 0 };
  private closing = false;

  constructor(
    private source: Source,
    private mic: MediaStream,
    private ctx: AudioContext,
    private hooks: Hooks,
  ) {
    this.out = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.out.connect(ctx.destination);
    this.out.connect(this.analyser);
  }

  async connect() {
    const cred = await this.source.credential();
    const ws = new WebSocket(`${cred.connect_url}?access_token=${encodeURIComponent(cred.token)}`);
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("setup timeout")), 15_000);
      ws.onopen = () => ws.send(JSON.stringify({ setup: cred.extra.setup }));
      ws.onerror = () => reject(new Error("websocket error"));
      ws.onclose = (e) => {
        if (!this.closing) {
          clearTimeout(timer);
          reject(new Error(`closed ${e.code}`));
          this.hooks.dropped();
        }
      };
      ws.onmessage = async (m) => {
        const text = typeof m.data === "string" ? m.data : await (m.data as Blob).text();
        const msg = JSON.parse(text);
        if (msg.setupComplete) {
          clearTimeout(timer);
          resolve();
        }
        this.onMessage(msg);
      };
    });
    await this.startMic();
    // The tutor opens, like the other providers.
    this.wsSend({
      clientContent: {
        turns: [{ role: "user", parts: [{ text: "(The learner just joined. Greet them and start.)" }] }],
        turnComplete: true,
      },
    });
  }

  private held = false;

  hold(on: boolean) {
    // Gemini's automatic turn detection can't be paused; while held we stop sending audio,
    // so there is no speech end for it to answer.
    this.held = on;
  }

  notify(text: string) {
    this.wsSend({ clientContent: { turns: [{ role: "user", parts: [{ text: `(${text})` }] }], turnComplete: false } });
  }

  private wsSend(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private async startMic() {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.src = this.ctx.createMediaStreamSource(this.mic);
    this.node = new AudioWorkletNode(this.ctx, "ingleis-tap");
    this.node.port.onmessage = (e) => this.onMicFrame(e.data as Float32Array);
    this.src.connect(this.node);
    // Not connected to the destination: we only tap the samples.
  }

  /** Batches ~100 ms of audio, resamples to 16 kHz and sends it as little-endian PCM16. */
  private onMicFrame(frame: Float32Array) {
    if (this.held) return;
    this.pending.push(frame);
    this.pendingLen += frame.length;
    if (this.pendingLen < this.ctx.sampleRate / 10) return;
    const all = new Float32Array(this.pendingLen);
    let o = 0;
    for (const f of this.pending) {
      all.set(f, o);
      o += f.length;
    }
    this.pending = [];
    this.pendingLen = 0;
    const ratio = this.ctx.sampleRate / 16_000;
    const n = Math.floor(all.length / ratio);
    const pcm = new DataView(new ArrayBuffer(n * 2));
    for (let i = 0; i < n; i++) {
      const v = Math.max(-1, Math.min(1, all[Math.floor(i * ratio)]));
      pcm.setInt16(i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
    this.wsSend({
      realtimeInput: { audio: { data: b64FromBytes(new Uint8Array(pcm.buffer)), mimeType: "audio/pcm;rate=16000" } },
    });
  }

  private onMessage(msg: Record<string, any>) {
    const u = msg.usageMetadata;
    if (u) {
      const audio = (d?: { modality: string; tokenCount?: number }[]) => d?.find((x) => x.modality === "AUDIO")?.tokenCount ?? 0;
      this.usage.prompt_tokens += u.promptTokenCount ?? 0;
      this.usage.response_tokens += u.responseTokenCount ?? 0;
      this.usage.prompt_audio_tokens += audio(u.promptTokensDetails);
      this.usage.response_audio_tokens += audio(u.responseTokensDetails);
      this.usage.turns++;
    }
    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.interrupted) this.stopPlayback();
    for (const part of sc.modelTurn?.parts ?? []) {
      const d = part.inlineData;
      if (d?.data && String(d.mimeType ?? "").startsWith("audio/pcm")) {
        const rate = Number(/rate=(\d+)/.exec(d.mimeType)?.[1] ?? 24_000);
        this.play(bytesFromB64(d.data), rate);
      }
    }
    if (sc.inputTranscription?.text) this.hooks.transcript("user", sc.inputTranscription.text, true);
    if (sc.outputTranscription?.text) this.hooks.transcript("tutor", sc.outputTranscription.text, true);
  }

  private play(bytes: Uint8Array, rate: number) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = bytes.byteLength / 2;
    const ab = this.ctx.createBuffer(1, n, rate);
    const ch = ab.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 0x8000;
    const s = this.ctx.createBufferSource();
    s.buffer = ab;
    s.connect(this.out);
    const at = Math.max(this.ctx.currentTime + 0.02, this.playhead);
    s.start(at);
    this.playhead = at + ab.duration;
    this.playing.add(s);
    s.onended = () => this.playing.delete(s);
  }

  private stopPlayback() {
    for (const s of this.playing) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.playing.clear();
    this.playhead = 0;
  }

  outputLevel() {
    return rms(this.analyser, this.buf);
  }

  async close() {
    this.closing = true;
    this.stopPlayback();
    this.node?.port.close();
    this.src?.disconnect();
    this.node?.disconnect();
    this.ws?.close();
    this.out.disconnect();
    return { ...this.usage };
  }
}

/** Free mode: our own voice-local service (Whisper + local LLM + Kokoro) over a WebSocket on the
 * same origin. Binary frames both ways: 16 kHz PCM16 up, 24 kHz PCM16 down. Turn detection and
 * barge-in happen on the server; "interrupted" tells us to drop what is still queued. */
class LocalVoice implements VoiceProvider {
  private ws: WebSocket | null = null;
  private node: AudioWorkletNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private out: GainNode;
  private analyser: AnalyserNode;
  private buf = new Float32Array(512);
  private playhead = 0;
  private playing = new Set<AudioBufferSourceNode>();
  private pending: Float32Array[] = [];
  private pendingLen = 0;
  private usage: Record<string, unknown> | null = null;
  private closing = false;
  private usageArrived: ((u: Record<string, unknown> | null) => void) | null = null;

  constructor(
    private source: Source,
    private mic: MediaStream,
    private ctx: AudioContext,
    private hooks: Hooks,
  ) {
    this.out = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.out.connect(ctx.destination);
    this.out.connect(this.analyser);
  }

  async connect() {
    const cred = await this.source.credential();
    const url = new URL(cred.connect_url, window.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      // The first connection after starting the server can wait for the models to load.
      const timer = setTimeout(() => reject(new Error("local voice timeout")), 20_000);
      ws.onopen = () => ws.send(JSON.stringify({ type: "start", ticket: cred.token }));
      ws.onerror = () => reject(new Error("local voice unreachable"));
      ws.onclose = (e) => {
        clearTimeout(timer);
        if (!this.closing) {
          reject(new Error(`local voice closed ${e.code}`));
          this.hooks.dropped();
        }
        this.usageArrived?.(this.usage);
      };
      ws.onmessage = (m) => {
        if (typeof m.data !== "string") {
          this.play(new Uint8Array(m.data as ArrayBuffer));
          return;
        }
        const msg = JSON.parse(m.data);
        if (msg.type === "ready") {
          clearTimeout(timer);
          resolve();
        }
        this.onMessage(msg);
      };
    });
    await this.startMic();
  }

  private onMessage(msg: Record<string, any>) {
    switch (msg.type) {
      case "transcript":
        this.hooks.transcript(msg.who, msg.text ?? "", Boolean(msg.append));
        break;
      case "interrupted":
        this.stopPlayback();
        break;
      case "usage":
        this.usage = { ...msg, type: undefined };
        this.usageArrived?.(this.usage);
        break;
      case "error":
        this.hooks.error(msg.message ?? "error");
        break;
    }
  }

  hold(on: boolean) {
    this.send({ type: "hold", on });
  }

  notify(text: string) {
    this.send({ type: "notify", text });
  }

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private async startMic() {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.src = this.ctx.createMediaStreamSource(this.mic);
    this.node = new AudioWorkletNode(this.ctx, "ingleis-tap");
    this.node.port.onmessage = (e) => this.onMicFrame(e.data as Float32Array);
    this.src.connect(this.node);
  }

  /** ~100 ms batches, resampled to 16 kHz PCM16, sent as binary frames. */
  private onMicFrame(frame: Float32Array) {
    this.pending.push(frame);
    this.pendingLen += frame.length;
    if (this.pendingLen < this.ctx.sampleRate / 10) return;
    const all = new Float32Array(this.pendingLen);
    let o = 0;
    for (const f of this.pending) {
      all.set(f, o);
      o += f.length;
    }
    this.pending = [];
    this.pendingLen = 0;
    const ratio = this.ctx.sampleRate / 16_000;
    const n = Math.floor(all.length / ratio);
    const pcm = new DataView(new ArrayBuffer(n * 2));
    for (let i = 0; i < n; i++) {
      const v = Math.max(-1, Math.min(1, all[Math.floor(i * ratio)]));
      pcm.setInt16(i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pcm.buffer);
  }

  private play(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = Math.floor(bytes.byteLength / 2);
    if (!n) return;
    const ab = this.ctx.createBuffer(1, n, 24_000);
    const ch = ab.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 0x8000;
    const s = this.ctx.createBufferSource();
    s.buffer = ab;
    s.connect(this.out);
    const at = Math.max(this.ctx.currentTime + 0.02, this.playhead);
    s.start(at);
    this.playhead = at + ab.duration;
    this.playing.add(s);
    s.onended = () => this.playing.delete(s);
  }

  private stopPlayback() {
    for (const s of this.playing) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.playing.clear();
    this.playhead = 0;
  }

  outputLevel() {
    return rms(this.analyser, this.buf);
  }

  async close() {
    this.closing = true;
    let usage: Record<string, unknown> | null = this.usage;
    if (this.ws?.readyState === WebSocket.OPEN) {
      usage = await new Promise((resolve) => {
        this.usageArrived = resolve;
        this.send({ type: "close" });
        setTimeout(() => resolve(this.usage), 2_000);
      });
    }
    this.stopPlayback();
    this.node?.port.close();
    this.src?.disconnect();
    this.node?.disconnect();
    this.ws?.close();
    this.out.disconnect();
    return usage;
  }
}

/** No keys: reads a short script with the browser's speech synthesis. Robotic by design; it only
 * exists so the flow works end to end in development. */
class BrowserVoice implements VoiceProvider {
  private closed = false;
  private speaking = false;
  private script: string[] = [];

  private held = false;

  constructor(
    private source: Source,
    private hooks: Hooks,
  ) {}

  hold(on: boolean) {
    this.held = on;
  }

  notify() {
    /* the scripted voice doesn't read instructions */
  }

  async connect() {
    if (!("speechSynthesis" in window)) throw new Error("no speech synthesis");
    const cred = await this.source.credential();
    this.script = cred.extra.script ?? [];
    void this.run();
  }

  private say(text: string): Promise<void> {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-US";
      u.onstart = () => (this.speaking = true);
      const done = () => {
        this.speaking = false;
        resolve();
      };
      u.onend = done;
      u.onerror = done;
      setTimeout(() => this.speaking && done(), 2_000 + text.split(/\s+/).length * 450);
      this.hooks.transcript("tutor", text, false);
      speechSynthesis.speak(u);
    });
  }

  private async run() {
    for (const line of this.script) {
      if (this.closed) return;
      await this.say(line);
      let heard = false;
      let quietSince = performance.now();
      const started = performance.now();
      while (!this.closed) {
        await new Promise((r) => setTimeout(r, 200));
        if (this.hooks.userSpeaking() || this.held) {
          heard = true;
          quietSince = performance.now();
        } else if (heard && performance.now() - quietSince > 1_500) break;
        if (performance.now() - started > 60_000) break;
      }
    }
  }

  outputLevel() {
    return this.speaking ? 0.06 + Math.random() * 0.06 : 0;
  }

  async close() {
    this.closed = true;
    speechSynthesis.cancel();
    return null;
  }
}

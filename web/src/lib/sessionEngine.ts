import { ApiError, api, type Credential, type PracticeSession } from "../api/client";
import { auth } from "./auth";
import { micConstraints, rms } from "./audio";
import type { Line } from "./labSession";
import { createProvider, type Source, type VoiceProvider } from "./providers";
import { ChunkRecorder } from "./recorder";
import { uid } from "./trial";

export type Phase = "idle" | "connecting" | "live" | "paused" | "finishing" | "finished" | "error";

export interface RoomState {
  phase: Phase;
  speaker: "none" | "user" | "tutor";
  level: number;
  remainingMs: number;
  userMs: number;
  tutorMs: number;
  holding: boolean;
  lines: Line[];
  error: string | null;
  pauseReason: string | null;
}

interface StartOut {
  session: PracticeSession;
  credential: Credential;
  segment: number;
  remaining_ms: number;
}

const TICK_MS = 40;
const HEARTBEAT_MS = 15_000;
const SILENCE_PAUSE_MS = 120_000;
const MIC_ON = 0.02;
const MIC_ON_OVER_TUTOR = 0.06;
const TUTOR_ON = 0.01;
const USER_OFF_MS = 300;
const TUTOR_OFF_MS = 450;

function clientId(): string {
  // One id per tab: a second tab is "another client" and must take over explicitly.
  let id = sessionStorage.getItem("ingleis.client");
  if (!id) {
    id = "web-" + uid();
    sessionStorage.setItem("ingleis.client", id);
  }
  return id;
}

/**
 * Runs one practice session in the browser: microphone, provider connection, recording and upload,
 * heartbeats, time limit, pause and resume. The API owns the session state; this mirrors it.
 */
export class SessionEngine {
  private state: RoomState;
  private listeners = new Set<() => void>();
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private micAn: AnalyserNode | null = null;
  private buf = new Float32Array(1024);
  private provider: VoiceProvider | null = null;
  private recorder: ChunkRecorder | null = null;
  private timers: number[] = [];
  private connectedAt = 0;
  private segmentStartMs = 0;
  private remainingAtConnect = 0;
  private last = 0;
  private lastActivity = 0;
  private userOn = false;
  private tutorOn = false;
  private userOffSince = 0;
  private tutorOffSince = 0;
  private userMs = 0;
  private tutorMs = 0;
  private wrapped = false;
  private pending: { type: string; t_ms: number; payload: Record<string, unknown> }[] = [];
  readonly clientId = clientId();

  constructor(
    private session: PracticeSession,
    private onFinished: (s: PracticeSession) => void,
  ) {
    this.state = {
      phase: session.status === "paused" ? "paused" : "idle",
      speaker: "none",
      level: 0,
      remainingMs: Math.max(0, session.planned_minutes * 60_000 - session.active_ms),
      userMs: 0,
      tutorMs: 0,
      holding: false,
      lines: [],
      error: null,
      pauseReason: null,
    };
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = () => this.state;
  private set(p: Partial<RoomState>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((l) => l());
  }

  private nowMs() {
    return this.connectedAt ? this.segmentStartMs + (performance.now() - this.connectedAt) : this.segmentStartMs;
  }

  private event(type: string, payload: Record<string, unknown> = {}) {
    this.pending.push({ type, t_ms: Math.round(this.nowMs()), payload });
  }

  private async flush(keepalive = false) {
    if (!this.pending.length) return;
    const events = this.pending.splice(0);
    try {
      await fetch(`/v1/sessions/${this.session.id}/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.token()}` },
        body: JSON.stringify({ client_id: this.clientId, events }),
        keepalive,
      });
    } catch {
      this.pending.unshift(...events);
    }
  }

  private post<T>(path: string, body: Record<string, unknown> = {}) {
    return api<T>(`/v1/sessions/${this.session.id}/${path}`, { method: "POST", json: { client_id: this.clientId, ...body } });
  }

  async start(takeOver = false) {
    this.set({ phase: "connecting", error: null, pauseReason: null });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(micConstraints());
    } catch {
      this.set({ phase: "error", error: "mic_denied" });
      return;
    }
    let out: StartOut;
    try {
      out = await this.post<StartOut>("start", { take_over: takeOver });
    } catch (e) {
      this.release();
      this.set({ phase: "error", error: e instanceof ApiError ? e.code : "network" });
      return;
    }
    this.session = out.session;
    this.segmentStartMs = out.session.active_ms;
    this.remainingAtConnect = out.remaining_ms;
    this.ctx = new AudioContext();
    await this.ctx.resume();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.micAn = this.ctx.createAnalyser();
    this.micAn.fftSize = 1024;
    src.connect(this.micAn);

    const source: Source = {
      credential: async () => out.credential,
      relay: async (sdp) => (await this.post<{ sdp: string }>("gpt-live", { sdp })).sdp,
    };
    this.provider = createProvider({ transport: out.credential.transport as never }, source, this.stream, this.ctx, {
      transcript: (who, text, append) => this.addLine(who, text, append),
      error: (msg) => this.event("provider_error", { message: msg }),
      dropped: () => void this.pause("network"),
      userSpeaking: () => this.userOn,
    });
    try {
      await this.provider.connect();
    } catch {
      await this.provider.close().catch(() => null);
      this.provider = null;
      this.release();
      await this.post("connect-failed").catch(() => undefined);
      this.set({ phase: "error", error: "connect_failed" });
      return;
    }
    await this.post("connected");
    this.connectedAt = performance.now();
    this.last = this.connectedAt;
    this.lastActivity = this.connectedAt;
    this.recorder = new ChunkRecorder(this.session.id, out.segment, this.segmentStartMs);
    this.recorder.start(this.stream);
    const track = this.stream.getAudioTracks()[0];
    track.onended = () => void this.pause("device");
    this.timers.push(window.setInterval(this.tick, TICK_MS));
    this.timers.push(window.setInterval(() => void this.heartbeat(), HEARTBEAT_MS));
    this.timers.push(window.setInterval(() => void this.flush(), 3_000));
    this.set({ phase: "live" });
  }

  private addLine(who: "user" | "tutor", text: string, append: boolean) {
    const lines = this.state.lines.slice();
    const prev = lines[lines.length - 1];
    if (append && prev?.who === who) lines[lines.length - 1] = { ...prev, text: prev.text + text };
    else {
      // A finished line goes to the server as an event; evaluation re-transcribes from audio anyway.
      if (prev) this.event(prev.who === "tutor" ? "tutor_turn" : "user_turn", { text: prev.text, start_ms: Math.round(prev.t * 1000) });
      lines.push({ who, text: text.trimStart(), t: Math.round(this.nowMs() / 100) / 10 });
    }
    this.set({ lines });
  }

  private tick = () => {
    const now = performance.now();
    const dt = now - this.last;
    this.last = now;
    const mic = rms(this.micAn, this.buf);
    const out = this.provider?.outputLevel() ?? 0;
    // Tutor speech intervals let the evaluator drop words the mic picked up from the speaker.
    if (out > TUTOR_ON) {
      this.tutorOffSince = 0;
      if (!this.tutorOn) this.event("tutor_speech_started");
      this.tutorOn = true;
    } else if (this.tutorOn) {
      if (!this.tutorOffSince) this.tutorOffSince = now;
      else if (now - this.tutorOffSince > TUTOR_OFF_MS) {
        this.tutorOn = false;
        this.event("tutor_speech_stopped");
      }
    }
    const micOn = mic > (this.tutorOn ? MIC_ON_OVER_TUTOR : MIC_ON);
    if (micOn) {
      this.userOffSince = 0;
      if (!this.userOn) this.event("user_speech_started");
      this.userOn = true;
    } else if (this.userOn) {
      if (!this.userOffSince) this.userOffSince = now;
      else if (now - this.userOffSince > USER_OFF_MS) {
        this.userOn = false;
        this.event("user_speech_stopped");
      }
    }
    if (this.userOn) this.userMs += dt;
    if (this.tutorOn) this.tutorMs += dt;
    if (this.userOn || this.tutorOn || this.state.holding) this.lastActivity = now;
    const remaining = Math.max(0, this.remainingAtConnect - (now - this.connectedAt));
    this.set({
      speaker: this.tutorOn ? "tutor" : this.userOn ? "user" : "none",
      level: Math.min(1, this.tutorOn ? out * 5 : mic * 8),
      remainingMs: remaining,
      userMs: this.userMs,
      tutorMs: this.tutorMs,
    });
    if (now - this.lastActivity > SILENCE_PAUSE_MS) void this.pause("silence");
  };

  private async heartbeat() {
    try {
      const hb = await this.post<{ remaining_ms: number; should_wrap_up: boolean; should_finish: boolean }>("heartbeat");
      this.remainingAtConnect = hb.remaining_ms + (performance.now() - this.connectedAt);
      if (hb.should_wrap_up && !this.wrapped) {
        this.wrapped = true;
        this.provider?.notify("About one minute left. Let the learner finish their idea, then wrap up warmly in one or two lines.");
      }
      if (hb.should_finish) await this.finish();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await this.teardown();
        this.set({ phase: "error", error: e.code });
      }
    }
  }

  /** "Hold to keep thinking". */
  hold(on: boolean) {
    if (this.state.phase !== "live" || on === this.state.holding) return;
    this.provider?.hold(on);
    this.event(on ? "hold_started" : "hold_stopped");
    this.set({ holding: on });
  }

  private release() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.micAn = null;
  }

  private async teardown() {
    this.timers.forEach((t) => window.clearInterval(t));
    this.timers = [];
    const last = this.state.lines[this.state.lines.length - 1];
    if (last) this.event(last.who === "tutor" ? "tutor_turn" : "user_turn", { text: last.text, start_ms: Math.round(last.t * 1000) });
    await this.provider?.close().catch(() => null);
    this.provider = null;
    await this.recorder?.stop();
    this.recorder = null;
    this.release();
    this.segmentStartMs = this.nowMs();
    this.connectedAt = 0;
    this.tutorOn = this.userOn = false;
  }

  async pause(reason = "user") {
    if (this.state.phase !== "live") return;
    await this.teardown();
    await this.flush();
    await this.post("pause", { reason }).catch(() => undefined);
    this.set({ phase: "paused", pauseReason: reason, speaker: "none", level: 0, holding: false });
  }

  /** Tab closing: best effort; a stale session can be taken over on the next start. */
  pauseOnUnload() {
    if (this.state.phase !== "live") return;
    void this.flush(true);
    void fetch(`/v1/sessions/${this.session.id}/pause`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.token()}` },
      body: JSON.stringify({ client_id: this.clientId, reason: "hidden" }),
      keepalive: true,
    });
  }

  async finish() {
    if (this.state.phase === "finishing" || this.state.phase === "finished") return;
    this.set({ phase: "finishing" });
    await this.teardown();
    await this.flush();
    try {
      const s = await this.post<PracticeSession>("finish", {
        user_speech_ms: Math.round(this.userMs),
        tutor_speech_ms: Math.round(this.tutorMs),
      });
      this.set({ phase: "finished" });
      this.onFinished(s);
    } catch (e) {
      this.set({ phase: "error", error: e instanceof ApiError ? e.code : "network" });
    }
  }

  async dispose() {
    await this.teardown();
  }
}

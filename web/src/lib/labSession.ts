import type { Profile, ProviderInfo } from "../api/client";
import { micConstraints, rms } from "./audio";
import { createProvider, labSource, type VoiceProvider } from "./providers";

export type Phase = "idle" | "connecting" | "live" | "finishing" | "done" | "error";

export interface Line {
  who: "user" | "tutor";
  text: string;
  t: number; // seconds since start
}

export interface LabMetrics {
  seconds: number;
  user_speech_s: number;
  tutor_speech_s: number;
  response_ms: number[];
  cut_ins: number;
  overlaps: number;
  felt_cut_ins: number;
  reconnects: number;
  usage: Record<string, unknown> | null;
}

export interface LabState {
  phase: Phase;
  speaker: "none" | "user" | "tutor";
  level: number;
  elapsedMs: number;
  userMs: number;
  tutorMs: number;
  feltCutIns: number;
  lines: Line[];
  error: string | null;
}

const TICK_MS = 40;
const MIC_ON = 0.02;
// While the tutor talks, echo leftovers can reach the mic; demand more to call it user speech.
const MIC_ON_OVER_TUTOR = 0.06;
const TUTOR_ON = 0.01;
const USER_OFF_MS = 300;
const TUTOR_OFF_MS = 450;
// A tutor turn that starts this soon after the user went quiet, followed by the user carrying on,
// counts as cutting into a thinking pause.
const CUT_GAP_MS = 1_200;
const CUT_RESUME_MS = 2_000;

/**
 * One blind-test conversation. Measures everything from audio levels (mic and tutor output), the
 * same way for every provider, so the numbers are comparable. Headphones make them much cleaner.
 */
export class LabSession {
  private state: LabState = {
    phase: "idle",
    speaker: "none",
    level: 0,
    elapsedMs: 0,
    userMs: 0,
    tutorMs: 0,
    feltCutIns: 0,
    lines: [],
    error: null,
  };
  private listeners = new Set<() => void>();
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private micAn: AnalyserNode | null = null;
  private buf = new Float32Array(1024);
  private provider: VoiceProvider | null = null;
  private timer = 0;
  private t0 = 0;
  private last = 0;

  private userOn = false;
  private tutorOn = false;
  private userOffSince = 0;
  private tutorOffSince = 0;
  private lastUserStop = -1;
  private tutorStartAfterGap = -1;
  private m: LabMetrics = {
    seconds: 0,
    user_speech_s: 0,
    tutor_speech_s: 0,
    response_ms: [],
    cut_ins: 0,
    overlaps: 0,
    felt_cut_ins: 0,
    reconnects: 0,
    usage: null,
  };

  constructor(
    readonly info: ProviderInfo,
    private profile: Profile,
    private maxMs: number,
  ) {}

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = () => this.state;
  private set(p: Partial<LabState>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((l) => l());
  }

  async start() {
    this.set({ phase: "connecting", error: null });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(micConstraints());
    } catch {
      this.set({ phase: "error", error: "mic_denied" });
      return;
    }
    this.ctx = new AudioContext();
    await this.ctx.resume();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.micAn = this.ctx.createAnalyser();
    this.micAn.fftSize = 1024;
    src.connect(this.micAn);
    this.provider = createProvider(this.info, labSource(this.info.id, this.profile), this.stream, this.ctx, {
      transcript: (who, text, append) => this.addLine(who, text, append),
      error: (msg) => console.warn("[ingleis] provider error", msg),
      dropped: () => {
        this.m.reconnects++;
        void this.finish();
      },
      userSpeaking: () => this.userOn,
    });
    try {
      await this.provider.connect();
    } catch (e) {
      console.warn("[ingleis] connect failed", e);
      await this.provider.close().catch(() => null);
      this.release();
      this.set({ phase: "error", error: "connect_failed" });
      return;
    }
    this.t0 = performance.now();
    this.last = this.t0;
    this.timer = window.setInterval(this.tick, TICK_MS);
    this.set({ phase: "live" });
  }

  private addLine(who: "user" | "tutor", text: string, append: boolean) {
    const lines = this.state.lines.slice();
    const t = Math.round((performance.now() - this.t0) / 100) / 10;
    const prev = lines[lines.length - 1];
    if (append && prev?.who === who) lines[lines.length - 1] = { ...prev, text: prev.text + text };
    else lines.push({ who, text: text.trimStart(), t });
    this.set({ lines });
  }

  private tick = () => {
    const now = performance.now();
    const dt = now - this.last;
    this.last = now;
    const t = now - this.t0;
    const mic = rms(this.micAn, this.buf);
    const out = this.provider?.outputLevel() ?? 0;

    // Tutor speaking, with hysteresis over the gaps between words.
    if (out > TUTOR_ON) {
      this.tutorOffSince = 0;
      if (!this.tutorOn) this.onTutorStart(t);
    } else if (this.tutorOn) {
      if (!this.tutorOffSince) this.tutorOffSince = t;
      else if (t - this.tutorOffSince > TUTOR_OFF_MS) this.tutorOn = false;
    }

    const micOn = mic > (this.tutorOn ? MIC_ON_OVER_TUTOR : MIC_ON);
    if (micOn) {
      this.userOffSince = 0;
      if (!this.userOn) this.onUserStart(t);
    } else if (this.userOn) {
      if (!this.userOffSince) this.userOffSince = t;
      else if (t - this.userOffSince > USER_OFF_MS) {
        this.userOn = false;
        this.lastUserStop = this.userOffSince;
      }
    }

    if (this.userOn) this.m.user_speech_s += dt / 1000;
    if (this.tutorOn) this.m.tutor_speech_s += dt / 1000;
    const speaker = this.tutorOn ? "tutor" : this.userOn ? "user" : "none";
    const level = Math.min(1, this.tutorOn ? out * 5 : mic * 8);
    this.set({
      speaker,
      level,
      elapsedMs: t,
      userMs: this.m.user_speech_s * 1000,
      tutorMs: this.m.tutor_speech_s * 1000,
    });
    if (t >= this.maxMs) void this.finish();
  };

  private onTutorStart(t: number) {
    this.tutorOn = true;
    this.tutorStartAfterGap = -1;
    if (this.userOn) {
      this.m.overlaps++;
      return;
    }
    if (this.lastUserStop < 0) return;
    const gap = t - this.lastUserStop;
    if (gap < 8_000) this.m.response_ms.push(Math.round(gap));
    if (gap < CUT_GAP_MS) this.tutorStartAfterGap = t;
  }

  private onUserStart(t: number) {
    this.userOn = true;
    if (this.tutorStartAfterGap >= 0 && t - this.tutorStartAfterGap < CUT_RESUME_MS) {
      this.m.cut_ins++;
      this.tutorStartAfterGap = -1;
    }
  }

  /** "It cut me off": the learner's own count, the most honest interruption metric. */
  feltCutIn() {
    if (this.state.phase !== "live") return;
    this.m.felt_cut_ins++;
    this.set({ feltCutIns: this.m.felt_cut_ins });
  }

  async finish() {
    if (this.state.phase !== "live" && this.state.phase !== "connecting") return;
    this.set({ phase: "finishing" });
    window.clearInterval(this.timer);
    this.m.seconds = Math.round((performance.now() - this.t0) / 100) / 10;
    this.m.usage = (await this.provider?.close().catch(() => null)) ?? null;
    this.provider = null;
    this.release();
    this.set({ phase: "done", speaker: "none", level: 0 });
  }

  metrics(): LabMetrics {
    return {
      ...this.m,
      user_speech_s: Math.round(this.m.user_speech_s * 10) / 10,
      tutor_speech_s: Math.round(this.m.tutor_speech_s * 10) / 10,
    };
  }

  private release() {
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.micAn = null;
  }

  async dispose() {
    window.clearInterval(this.timer);
    await this.provider?.close().catch(() => null);
    this.provider = null;
    this.release();
  }
}

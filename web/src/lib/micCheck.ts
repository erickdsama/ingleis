import { micConstraints, isStandalone } from "./audio";

export interface MicEvent {
  t: number; // seconds since start
  type: string;
  detail?: string;
}

export interface MicResult {
  seconds: number;
  recordedSeconds: number | null;
  hiddenSeconds: number;
  /** Share of hidden seconds where the recording has voice (the user counted aloud). */
  voiceWhileHidden: number | null;
  longestGapHiddenS: number;
  verdict: "mic_survives" | "mic_cut" | "inconclusive";
  reason: string;
  events: MicEvent[];
  standalone: boolean;
  audioUrl: string | null;
}

/** A quiet looping tone, so we can also test "tutor audio playing" like in a real session. */
function toneUrl(): string {
  const rate = 22_050;
  const n = rate * 2;
  const buf = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o: number, s: string) => [...s].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  buf.setUint32(4, 36 + n * 2, true);
  w(8, "WAVEfmt ");
  buf.setUint32(16, 16, true);
  buf.setUint16(20, 1, true);
  buf.setUint16(22, 1, true);
  buf.setUint32(24, rate, true);
  buf.setUint32(28, rate * 2, true);
  buf.setUint16(32, 2, true);
  buf.setUint16(34, 16, true);
  w(36, "data");
  buf.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) buf.setInt16(44 + i * 2, Math.sin((2 * Math.PI * 220 * i) / rate) * 900, true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

function pickMime(): string {
  const options = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
}

/**
 * Checks whether the microphone keeps recording while the screen is locked or the app is in the
 * background. JS timers stop while hidden, so the proof is the recording itself: we compare its
 * length with wall-clock time and look for the user's voice during the hidden stretch.
 */
export class MicCheck {
  events: MicEvent[] = [];
  private stream: MediaStream | null = null;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private lastChunkAt = 0;
  private longestGapHidden = 0;
  private hidden = false;
  private wall0 = 0;
  private tone: HTMLAudioElement | null = null;
  private onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  private log(type: string, detail?: string) {
    this.events.push({ t: Math.round((Date.now() - this.wall0) / 100) / 10, type, detail });
    this.onChange();
  }

  private onVisibility = () => {
    this.hidden = document.visibilityState === "hidden";
    this.log(this.hidden ? "hidden" : "visible");
  };
  private onPageHide = () => this.log("pagehide");
  private onPageShow = () => this.log("pageshow");
  private onFreeze = () => this.log("freeze");
  private onResume = () => this.log("resume");

  async start(withAudio: boolean) {
    this.wall0 = Date.now();
    this.stream = await navigator.mediaDevices.getUserMedia(micConstraints());
    const track = this.stream.getAudioTracks()[0];
    track.onmute = () => this.log("track_muted");
    track.onunmute = () => this.log("track_unmuted");
    track.onended = () => this.log("track_ended");
    const mime = pickMime();
    this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.rec.ondataavailable = (e) => {
      const now = Date.now();
      if (this.hidden && this.lastChunkAt) this.longestGapHidden = Math.max(this.longestGapHidden, (now - this.lastChunkAt) / 1000);
      this.lastChunkAt = now;
      if (e.data.size) this.chunks.push(e.data);
    };
    this.rec.onpause = () => this.log("recorder_paused");
    this.rec.onresume = () => this.log("recorder_resumed");
    this.rec.onerror = () => this.log("recorder_error");
    this.rec.start(1_000);
    this.lastChunkAt = Date.now();
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pagehide", this.onPageHide);
    window.addEventListener("pageshow", this.onPageShow);
    document.addEventListener("freeze", this.onFreeze);
    document.addEventListener("resume", this.onResume);
    if (withAudio) {
      this.tone = new Audio(toneUrl());
      this.tone.loop = true;
      this.tone.volume = 0.15;
      this.tone.onpause = () => this.log("audio_paused");
      await this.tone.play().catch(() => this.log("audio_blocked"));
    }
    this.log("started", `${mime || "default"}${withAudio ? " + audio" : ""}${isStandalone() ? " PWA" : " browser"}`);
  }

  async stop(): Promise<MicResult> {
    const wallSeconds = (Date.now() - this.wall0) / 1000;
    const stopped = new Promise<void>((r) => {
      if (!this.rec || this.rec.state === "inactive") r();
      else this.rec.onstop = () => r();
    });
    this.rec?.stop();
    await stopped;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.tone?.pause();
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.onPageHide);
    window.removeEventListener("pageshow", this.onPageShow);
    document.removeEventListener("freeze", this.onFreeze);
    document.removeEventListener("resume", this.onResume);
    this.log("stopped");

    const blob = new Blob(this.chunks, { type: this.rec?.mimeType || "audio/mp4" });
    const hiddenSpans = this.hiddenSpans(wallSeconds);
    const hiddenSeconds = hiddenSpans.reduce((a, [s, e]) => a + (e - s), 0);
    let recordedSeconds: number | null = null;
    let voiceWhileHidden: number | null = null;
    try {
      const ctx = new AudioContext();
      const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
      void ctx.close();
      recordedSeconds = audio.duration;
      voiceWhileHidden = this.voiceShare(audio, hiddenSpans);
    } catch {
      /* some browsers can't decode their own recording; the verdict says so */
    }
    const ended = this.events.some((e) => e.type === "track_ended" || e.type === "track_muted");
    let verdict: MicResult["verdict"] = "inconclusive";
    let reason: string;
    if (hiddenSeconds < 5) {
      reason = "No bloqueaste la pantalla (o fue menos de 5 s). Repite y bloquéala unos 20 s mientras cuentas en voz alta.";
    } else if (recordedSeconds === null) {
      reason = "El navegador no pudo leer su propia grabación. Escúchala abajo y juzga tú.";
    } else if (ended || recordedSeconds < wallSeconds - Math.min(hiddenSeconds * 0.5, 10)) {
      verdict = "mic_cut";
      reason = `La grabación dura ${recordedSeconds.toFixed(0)} s de ${wallSeconds.toFixed(0)} s: el micrófono se apagó con la pantalla bloqueada.`;
    } else if ((voiceWhileHidden ?? 0) < 0.25) {
      verdict = "mic_cut";
      reason = "La grabación sigue corriendo pero está en silencio mientras la pantalla estaba bloqueada.";
    } else {
      verdict = "mic_survives";
      reason = `Se oye tu voz en ${Math.round((voiceWhileHidden ?? 0) * 100)}% del tiempo bloqueado.`;
    }
    return {
      seconds: Math.round(wallSeconds),
      recordedSeconds,
      hiddenSeconds: Math.round(hiddenSeconds),
      voiceWhileHidden,
      longestGapHiddenS: Math.round(this.longestGapHidden * 10) / 10,
      verdict,
      reason,
      events: this.events,
      standalone: isStandalone(),
      audioUrl: URL.createObjectURL(blob),
    };
  }

  private hiddenSpans(end: number): [number, number][] {
    const spans: [number, number][] = [];
    let start: number | null = null;
    for (const e of this.events) {
      if (e.type === "hidden" && start === null) start = e.t;
      if (e.type === "visible" && start !== null) {
        spans.push([start, e.t]);
        start = null;
      }
    }
    if (start !== null) spans.push([start, end]);
    return spans;
  }

  private voiceShare(audio: AudioBuffer, spans: [number, number][]): number | null {
    if (!spans.length) return null;
    const data = audio.getChannelData(0);
    const rate = audio.sampleRate;
    // Speech threshold relative to this recording: louder than 3x the quietest second.
    const perSecond: number[] = [];
    for (let s = 0; s + rate <= data.length; s += rate) {
      let sum = 0;
      for (let i = s; i < s + rate; i++) sum += data[i] * data[i];
      perSecond.push(Math.sqrt(sum / rate));
    }
    if (!perSecond.length) return 0;
    const floor = Math.max(1e-4, [...perSecond].sort((a, b) => a - b)[Math.floor(perSecond.length * 0.1)]);
    let voiced = 0;
    let total = 0;
    for (const [s, e] of spans) {
      // Skip a second at each edge: the lock gesture itself makes noise.
      for (let sec = Math.ceil(s) + 1; sec < Math.floor(e) - 1 && sec < perSecond.length; sec++) {
        total++;
        if (perSecond[sec] > floor * 3) voiced++;
      }
    }
    return total ? voiced / total : 0;
  }
}

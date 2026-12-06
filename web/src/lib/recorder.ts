import { auth } from "./auth";

/** Picks a MediaRecorder format the browser supports (Chrome/Firefox: webm/opus, Safari: mp4). */
export function pickMime(): string {
  const options = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
}

/**
 * Records the learner's microphone in ~10 s chunks and uploads each one as soon as it exists, so a
 * closed tab loses at most the last few seconds. This recording, not the provider's audio, is what
 * gets evaluated. Uploads are retried; `stop()` waits until everything is sent.
 */
export class ChunkRecorder {
  private rec: MediaRecorder | null = null;
  private seq = 0;
  private queue: Promise<void> = Promise.resolve();
  private stopped: Promise<void> | null = null;
  failed = 0;

  constructor(
    private sessionId: string,
    private segment: number,
    private segmentStartMs: number,
    private timesliceMs = 10_000,
  ) {}

  start(stream: MediaStream) {
    const mimeType = pickMime();
    this.rec = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined);
    this.rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.enqueue(e.data);
    };
    this.stopped = new Promise((resolve) => {
      this.rec!.onstop = () => resolve();
    });
    this.rec.start(this.timesliceMs);
  }

  private enqueue(blob: Blob) {
    const seq = this.seq++;
    this.queue = this.queue.then(() => this.upload(blob, seq));
  }

  private async upload(blob: Blob, seq: number) {
    const url = `/v1/sessions/${this.sessionId}/audio?segment=${this.segment}&seq=${seq}&segment_start_ms=${Math.round(this.segmentStartMs)}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const r = await fetch(url, {
          method: "PUT",
          body: blob,
          headers: { "Content-Type": blob.type || "audio/webm", Authorization: `Bearer ${auth.token()}` },
          keepalive: blob.size < 60_000,
        });
        if (r.ok || r.status === 409) return; // 409: session closed, nothing to do
      } catch {
        /* network: retry */
      }
      await new Promise((res) => setTimeout(res, 500 * 2 ** attempt));
    }
    this.failed++;
  }

  /** Stops recording and resolves once the last chunk has been uploaded (or given up on). */
  async stop() {
    if (this.rec && this.rec.state !== "inactive") {
      this.rec.stop();
      await this.stopped;
    }
    this.rec = null;
    await this.queue;
  }
}

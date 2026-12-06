import { pickMime } from "./recorder";

/** Records one short clip from the microphone (review "say it again"). Stops on stop() or after
 * maxMs, and always releases the microphone. */
export class Clip {
  private rec: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private timer = 0;
  private done: Promise<Blob> | null = null;

  async start(maxMs = 10_000, onTimeout?: () => void): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mimeType = pickMime();
    this.rec = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
    this.chunks = [];
    this.done = new Promise((resolve) => {
      this.rec!.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
      this.rec!.onstop = () => {
        this.stream?.getTracks().forEach((t) => t.stop());
        resolve(new Blob(this.chunks, { type: this.rec?.mimeType || mimeType || "audio/webm" }));
      };
    });
    this.rec.start();
    this.timer = window.setTimeout(() => (onTimeout ? onTimeout() : void this.stop()), maxMs);
  }

  /** Resolves with the recording once the recorder has flushed. */
  stop(): Promise<Blob> {
    window.clearTimeout(this.timer);
    if (this.rec && this.rec.state !== "inactive") this.rec.stop();
    return this.done ?? Promise.resolve(new Blob());
  }

  cancel(): void {
    window.clearTimeout(this.timer);
    if (this.rec && this.rec.state !== "inactive") this.rec.stop();
    this.stream?.getTracks().forEach((t) => t.stop());
  }
}

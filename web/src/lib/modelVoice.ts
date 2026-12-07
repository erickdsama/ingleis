import { auth } from "./auth";

/** The model voice of one shadowing phrase: the server's recording (natural American English),
 * or the browser's own speech synthesis when there's no voice key or the budget is used up. */
export class ModelVoice {
  private audio: HTMLAudioElement | null = null;
  private url: string | null = null;
  private loading: Promise<boolean> | null = null;
  private stopAt = 0;
  browser = false;

  constructor(private phraseId: string, private text: string, browserOnly: boolean) {
    this.browser = browserOnly;
  }

  /** Loads the recording once. Resolves false when we fall back to the browser voice. */
  load(): Promise<boolean> {
    if (this.browser) return Promise.resolve(false);
    this.loading ??= (async () => {
      try {
        const r = await fetch(`/v1/shadowing/${encodeURIComponent(this.phraseId)}/audio`, {
          headers: { Authorization: `Bearer ${auth.token() ?? ""}` },
        });
        if (!r.ok) throw new Error(String(r.status));
        this.url = URL.createObjectURL(await r.blob());
        this.audio = new Audio(this.url);
        this.audio.ontimeupdate = () => {
          if (this.stopAt && this.audio && this.audio.currentTime >= this.stopAt) {
            this.audio.pause();
            this.stopAt = 0;
          }
        };
        return true;
      } catch {
        this.browser = true;
        return false;
      }
    })();
    return this.loading;
  }

  /** Plays the whole phrase (rate 1 or slower). Resolves when it ends. */
  async play(rate = 1): Promise<void> {
    this.stop();
    if (await this.load()) {
      const a = this.audio!;
      a.currentTime = 0;
      a.playbackRate = rate;
      a.preservesPitch = true;
      await a.play();
      await new Promise<void>((res) => (a.onended = () => res()));
      return;
    }
    return speak(this.text, rate);
  }

  /** Plays one word: a slice of the recording when we know where it is, else the browser voice. */
  async playWord(word: string, range: [number, number] | null): Promise<void> {
    this.stop();
    if (range && (await this.load()) && this.audio) {
      const pad = 0.06;
      this.audio.playbackRate = 0.85;
      this.audio.currentTime = Math.max(0, range[0] / 1000 - pad);
      this.stopAt = range[1] / 1000 + pad;
      await this.audio.play();
      return;
    }
    return speak(word.replace(/[.,!?;:"“”()]/g, ""), 0.8);
  }

  stop(): void {
    this.audio?.pause();
    this.stopAt = 0;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
  }

  dispose(): void {
    this.stop();
    if (this.url) URL.revokeObjectURL(this.url);
  }
}

function speak(text: string, rate: number): Promise<void> {
  if (!("speechSynthesis" in window)) return Promise.resolve();
  return new Promise((res) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = rate;
    const v = speechSynthesis.getVoices().find((x) => x.lang === "en-US");
    if (v) u.voice = v;
    u.onend = () => res();
    u.onerror = () => res();
    speechSynthesis.speak(u);
  });
}

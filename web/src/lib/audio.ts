/** RMS loudness of an analyser's current window, 0..1. */
export function rms(an: AnalyserNode | null, buf: Float32Array<ArrayBuffer>): number {
  if (!an) return 0;
  an.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const v of buf) sum += v * v;
  return Math.sqrt(sum / buf.length);
}

export function deviceLabel(): string {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return `${navigator.userAgent}${standalone ? " [PWA]" : ""}`;
}

export function isStandalone(): boolean {
  return deviceLabel().endsWith("[PWA]");
}

export function micConstraints(): MediaStreamConstraints {
  return { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
}

export function b64FromBytes(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function bytesFromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

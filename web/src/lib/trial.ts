import type { ProviderInfo } from "../api/client";

/** A blind trial: providers in random order behind letters. Kept in localStorage so you can do
 * one voice today and the next one tomorrow. */
export interface Trial {
  id: string;
  order: { label: string; provider: ProviderInfo }[];
  done: Record<string, string>; // label -> saved run id
  minutes: number;
}

const KEY = "ingleis.trial";
const LABELS = ["A", "B", "C", "D"];

export function loadTrial(): Trial | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

export function saveTrial(t: Trial | null) {
  if (t) localStorage.setItem(KEY, JSON.stringify(t));
  else localStorage.removeItem(KEY);
}

/** crypto.randomUUID only exists on secure pages (HTTPS or localhost). */
export function uid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function newTrial(providers: ProviderInfo[], minutes: number): Trial {
  const shuffled = providers.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return {
    id: uid(),
    order: shuffled.map((p, i) => ({ label: LABELS[i], provider: p })),
    done: {},
    minutes,
  };
}

export interface ProviderInfo {
  id: string;
  label: string;
  model: string;
  voice: string;
  transport: "webrtc-relay" | "webrtc-token" | "websocket-token" | "browser";
  price_per_min_usd: number;
}

export interface Credential {
  provider: string;
  transport: string;
  model: string;
  voice: string;
  token: string;
  connect_url: string;
  expires_at: string;
  extra: { script?: string[]; setup?: Record<string, unknown> };
}

export interface Profile {
  level: string;
  role: string;
  goal: string;
  opener: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

const CODE_KEY = "ingleis.labCode";
export const labCode = {
  get: () => localStorage.getItem(CODE_KEY) ?? "",
  set: (v: string) => localStorage.setItem(CODE_KEY, v),
};

import { auth } from "../lib/auth";

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (labCode.get()) headers.set("X-Lab-Code", labCode.get());
  const token = auth.token();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  let r: Response;
  try {
    r = await fetch(path, { ...init, headers, body });
  } catch {
    throw new ApiError(0, "network");
  }
  if (r.status === 401 && token && !path.startsWith("/v1/auth/")) {
    // Expired or revoked: back to the login screen.
    auth.clear();
    location.assign("/login");
  }
  if (r.status === 204) return undefined as T;
  if (!r.ok) {
    let code = `http_${r.status}`;
    try {
      const j = await r.json();
      code = j?.detail?.code ?? code;
    } catch {
      /* not json */
    }
    throw new ApiError(r.status, code);
  }
  return r.json() as Promise<T>;
}

// --- App types ---

export interface Option {
  id: string;
  label: string;
  hint?: string;
  role?: string;
  interests?: string[];
}

export interface Options {
  roles: Option[];
  goals: Option[];
  comfort: Option[];
  levels: Option[];
  interests: Option[];
}

export interface UserProfile {
  role: string | null;
  industry: string | null;
  goal: string | null;
  goal_detail: string | null;
  comfort: string | null;
  level_declared: string | null;
  interests: string[];
  ui_language: string;
  daily_minutes: number;
  onboarded: boolean;
}

export interface Today {
  mode: string;
  minutes: number;
  title: string;
  detail: string;
  reviews: number;
  plan?: Record<string, unknown>;
}

export interface PracticeSession {
  id: string;
  mode: string;
  status: string;
  planned_minutes: number;
  plan: Record<string, unknown>;
  provider: string | null;
  active_ms: number;
  user_speech_ms: number;
  tutor_speech_ms: number;
  summary: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
}

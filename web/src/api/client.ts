export interface ProviderInfo {
  id: string;
  label: string;
  model: string;
  voice: string;
  transport: "webrtc-relay" | "webrtc-token" | "websocket-token" | "local-ws" | "browser";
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
    /** The server's human message, when it sent one (already in the learner's language). */
    public detail = "",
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
import { getLang } from "../lib/i18n";

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (labCode.get()) headers.set("X-Lab-Code", labCode.get());
  const token = auth.token();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  headers.set("X-UI-Lang", getLang());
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
    let detail = "";
    try {
      const j = await r.json();
      code = j?.detail?.code ?? code;
      detail = typeof j?.detail?.message === "string" ? j.detail.message : "";
    } catch {
      /* not json */
    }
    throw new ApiError(r.status, code, detail);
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
  /** One or more goal ids; "other" comes with goal_detail. */
  goals: string[];
  goal_detail: string | null;
  /** One or more comfort ids; together they set the partner's patience. */
  comforts: string[];
  level_declared: string | null;
  interests: string[];
  /** What the interface shows now. */
  ui_language: "es" | "en";
  /** auto: Spanish until the evaluator measures `english_from`, then English for good. */
  ui_language_mode: "auto" | "es" | "en";
  measured_level: string | null;
  english_from: string;
  daily_minutes: number;
  sessions_per_week: number;
  onboarded: boolean;
}

export interface PlanSlot {
  mode: string;
  label: string;
  status: "done" | "next" | "pending";
}

export interface Range {
  start: number | null;
  now: number | null;
  target: number | null;
}

export interface WeekNumbers {
  index: number;
  focus: string | null;
  focus_name: string | null;
  sessions: number;
  closed: boolean;
  wpm?: number;
  filler_per_min?: number;
  words_per_unit?: number;
}

/** GET /v1/plan: the study plan (4-week cycle with a goal, this week's focus and sessions). */
export interface StudyPlan {
  ready: boolean;
  cycle?: {
    number: number;
    start_level: string;
    target_level: string;
    week: number;
    weeks: number;
    goal: {
      progress: number;
      met: boolean;
      skills: { key: string; name: string; score: number | null; part: number }[];
      fillers: Range & { part: number | null };
      fluency: { wpm: Range; words_per_unit: Range; part: number | null };
    };
  };
  week?: { index: number; focus: string | null; focus_name: string | null; slots: PlanSlot[]; done: number; total: number };
  difficulty?: { value: number; label: string };
  history?: WeekNumbers[];
  warmup?: { phrases: number; today: number; due_words: number };
}

export interface ShadowPhrase {
  id: string;
  text: string;
  source: "pronunciation" | "focus" | "yours" | "goal";
  why_es: string;
  note_es: string;
  review_id: string | null;
  words: string[];
}

export interface ShadowRound {
  voice: "gemini_tts" | "openai_tts" | "browser";
  focus: string | null;
  focus_name: string | null;
  phrases: ShadowPhrase[];
  today: number;
  due_words: number;
  week_avg: number | null;
}

export interface ShadowWord {
  w: string;
  status: "good" | "unclear" | "missed";
  heard: string | null;
  prob: number | null;
}

export interface ShadowResult {
  words: ShadowWord[];
  weak: string[];
  heard: string;
  scores: { words: number; rhythm: number | null; intonation: number | null; overall: number };
  pace: { you_ms: number; model_ms: number; ratio: number } | null;
  tips: string[];
  model_times: ([number, number] | null)[] | null;
  card: "added" | "fixed" | "good" | "again" | null;
  today: number;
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

export interface ReviewItem {
  id: string;
  session_id: string | null;
  skill_key: string | null;
  skill_name: string | null;
  category: string;
  said: string;
  better: string;
  why: string;
  t_ms: number;
  severity: number;
  status: string;
  step: number;
  reps: number;
  due_at: string;
  has_audio?: boolean;
}

export interface Delivery {
  speaking_ms: number;
  words: number;
  wpm: number;
  long_pauses: { start_ms: number; duration_ms: number }[];
  fillers: Record<string, number>;
  filler_total: number;
  filler_per_min: number;
}

export interface EvaluationContent {
  summary_es: string;
  level_estimate: string;
  strength: { t_ms: number; quote: string; note_es: string };
  corrections: { t_ms: number; said: string; better: string; category: string; skill: string; why_es: string; severity: number }[];
  skills: { key: string; score: number; evidence_es: string }[];
  next_steps_es: string[];
}

export interface Evaluation {
  status: "queued" | "done" | "failed";
  session_status: string;
  insufficient: boolean;
  error: string | null;
  attempts: number;
  content: EvaluationContent | null;
  delivery: Delivery | null;
  caf: { accuracy?: number; words_per_unit?: number; clauses_per_unit?: number; wpm?: number } | null;
  turns: { speaker: string; t_ms: number; text: string }[];
  duration_ms: number;
  transcriber: string | null;
  corrections: ReviewItem[];
}

export interface ReviewDeck {
  due: number;
  active: number;
  mastered: number;
  items: ReviewItem[];
}

export interface Skill {
  key: string;
  kind: string;
  cefr: string;
  name: string;
  name_en: string;
  score: number | null;
  samples: number;
  errors: number;
  due_reviews: number;
  level: "unseen" | "new" | "practicing" | "mastered";
  active_items: number;
  last_seen_at: string | null;
  last_said: string | null;
}

export interface SkillDetail extends Skill {
  uses: { session_id: string; date: string; title: string; score: number; evidence: string | null }[];
  sentences: { id: string; said: string; better: string; why: string; status: string; date: string; session_title: string | null }[];
}

export interface Progress {
  sessions: number;
  minutes_total: number;
  minutes_week: number;
  speaking_minutes_total: number;
  level: string | null;
  points: {
    session_id: string;
    date: string;
    mode: string;
    title: string;
    minutes: number;
    talk_share: number | null;
    wpm: number | null;
    filler_per_min: number | null;
    accuracy: number | null;
    words_per_unit: number | null;
    level: string | null;
  }[];
}

export type SayResult = {
  heard: string;
  score: number;
  ok: boolean;
  words: { w: string; hit: boolean; fix: boolean }[];
};

export type NewsItem = {
  id: string;
  topic: string;
  title: string;
  url: string;
  domain: string;
  source: string;
  published_at: string;
};

export type NewsFeed = { url: string; title: string; site: string };

export type NewsSources = {
  general: boolean;
  custom: boolean;
  max_feeds: number;
  feeds: NewsFeed[];
  suggested: NewsFeed[];
};

export type Usage = {
  month_usd: number;
  voice_usd: number;
  evaluation_usd: number;
  budget_usd: number;
  cheap: boolean;
  cheap_from_usd: number;
};

export type MeetingSpeaker = { id: number; talk_ms: number; lines: number; sample_text: string | null };
export type MeetingLine = { i: number; start_ms: number; end_ms: number; text: string; speaker: number };
export type Meeting = {
  session_id: string;
  status: string;
  title: string;
  duration_ms: number;
  bytes: number;
  created_at: string;
  speakers: MeetingSpeaker[];
  guess: number | null;
  confident: boolean;
  lines: MeetingLine[];
  audio: boolean;
  chosen: number[] | null;
  error: string | null;
};

export type KeySource = "own" | "server" | "none";

export type Setup = {
  keys: {
    id: "openai" | "anthropic" | "gemini";
    name: string;
    env: string;
    use: string;
    url: string;
    hint: string;
    source: KeySource;
    last4: string | null;
    verified: boolean | null;
    broken: boolean;
  }[];
  server_keys: boolean;
  voice_ready: boolean;
  evaluation_ready: boolean;
  /** Free mode: this server runs its own voice and/or evaluation models. */
  local?: { voice: boolean; evaluation: boolean };
  voice: { id: string; label: string };
  monthly_budget_usd: number;
};

export type UsageDetail = Usage & {
  days: { day: number; usd: number }[];
  voice_minutes: number;
  llm_tokens: number;
  sessions: number;
  previous: { month: string; usd: number }[];
  paid_by: Record<string, KeySource>;
  accounts: { email: string; month_usd: number; own_keys: boolean; server_keys: boolean }[] | null;
};

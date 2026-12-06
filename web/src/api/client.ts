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

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (labCode.get()) headers.set("X-Lab-Code", labCode.get());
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

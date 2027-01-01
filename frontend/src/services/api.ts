import type { User } from "@/types/api";

const BASE = "/api/v1";
let accessToken: string | null = null; // kept in memory only, never in web storage
let refreshing: Promise<User | null> | null = null;
let onSessionLost: () => void = () => {};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public requestId?: string,
    public fields: { field: string; message: string }[] = [],
  ) {
    super(message);
  }
}

export const setSessionLostHandler = (handler: () => void) => {
  onSessionLost = handler;
};
export const clearToken = () => {
  accessToken = null;
};

async function toError(response: Response): Promise<ApiError> {
  const body = await response.json().catch(() => null);
  const e = body?.error;
  const fallback = response.status >= 502 ? "The service is not reachable right now." : "Something went wrong.";
  return new ApiError(response.status, e?.code ?? "unknown", e?.message ?? fallback, e?.request_id, e?.details ?? []);
}

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  try {
    return await fetch(BASE + path, { ...init, headers, credentials: "same-origin" });
  } catch {
    if (init.signal?.aborted) throw new ApiError(0, "timeout", "The request timed out. Check history before retrying.");
    throw new ApiError(0, "network", "Cannot reach the server. Check your connection and try again.");
  }
}

interface Session {
  access_token: string;
  user: User;
}

/** One refresh at a time in this tab, and across tabs, because refresh tokens can be used only once. */
export function refreshSession(): Promise<User | null> {
  const run = async () => {
    const response = await send("/auth/refresh", { method: "POST" });
    if (response.status === 401) return null;
    if (!response.ok) throw await toError(response);
    const session: Session = await response.json();
    accessToken = session.access_token;
    return session.user;
  };
  refreshing ??= (navigator.locks ? navigator.locks.request("session-refresh", run) : run()).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export async function login(username: string, password: string, remember: boolean): Promise<User> {
  accessToken = null;
  const response = await send("/auth/login", { method: "POST", body: JSON.stringify({ username, password, remember }) });
  if (!response.ok) throw await toError(response);
  const session: Session = await response.json();
  accessToken = session.access_token;
  return session.user;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const used = accessToken;
  let response = await send(path, init);
  if (response.status === 401 && used) {
    // Several requests can expire together. Only the first refreshes; the rest use the token it brings back.
    if (accessToken === used) accessToken = null;
    if (accessToken || (await refreshSession())) response = await send(path, init);
    else onSessionLost();
  }
  if (!response.ok) throw await toError(response);
  return response;
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await request(path, init);
  return response.status === 204 ? (undefined as T) : response.json();
}

type Params = Record<string, string | number | undefined | null>;
export const query = (params: Params) => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : "";
};

const withBody = (method: string) => <T>(path: string, body?: unknown, signal?: AbortSignal) =>
  json<T>(path, { method, signal, body: body === undefined ? undefined : JSON.stringify(body) });

export const api = {
  get: <T>(path: string, params: Params = {}) => json<T>(path + query(params)),
  post: withBody("POST"),
  put: withBody("PUT"),
  patch: withBody("PATCH"),
  upload: <T>(path: string, form: FormData) => json<T>(path, { method: "POST", body: form }),
  async download(path: string, fallbackName: string) {
    const response = await request(path);
    const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
    const url = URL.createObjectURL(await response.blob());
    const link = Object.assign(document.createElement("a"), { href: url, download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
};

import type { ApiError as ApiErrorBody } from "../../shared/types";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details: string[] = [],
  ) {
    super(message);
  }
}

/**
 * Fired when a signed-in request is rejected with 401: the session ended elsewhere (password
 * reset, account deleted, expired). AuthProvider listens and signs this screen out.
 */
export const SESSION_ENDED_EVENT = "hustle:session-ended";

/** JSON fetch against the same-origin /api. Cookies carry the session; the browser adds Origin for CSRF checks. */
export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    credentials: "same-origin",
    headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    // /auth/* answers 401 for a wrong password at sign-in, which isn't a session ending.
    if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
    const e = (data ?? {}) as Partial<ApiErrorBody>;
    throw new ApiError(res.status, e.error ?? `Request failed (${res.status})`, e.details ?? []);
  }
  return data as T;
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.details.length ? `${e.message}: ${e.details.join(", ")}` : e.message;
  return "Something went wrong. Please try again.";
}

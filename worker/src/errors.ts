/** An error that maps to an HTTP status and a message safe to show the user. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: string[],
  ) {
    super(message);
    this.name = "AppError";
  }
}

/**
 * Durable Object RPC only preserves an error's message across the boundary, so DO
 * methods return this envelope instead of throwing, and the Worker unwraps it.
 */
export type RpcResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string; details?: string[] };

export async function capture<T>(fn: () => Promise<T> | T): Promise<RpcResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, status: e.status, error: e.message, details: e.details };
    throw e;
  }
}

export async function unwrap<T>(p: Promise<RpcResult<T>> | RpcResult<T>): Promise<T> {
  const r = await p;
  if (r.ok) return r.value;
  throw new AppError(r.status, r.error, r.details);
}

export const notFound = (what = "Not found") => new AppError(404, what);
export const forbidden = (why = "You do not have access to that") => new AppError(403, why);
export const badRequest = (why: string, details?: string[]) => new AppError(400, why, details);
export const conflict = (why: string) => new AppError(409, why);

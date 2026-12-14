import { AppError } from "./errors";

export const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Cache-Control": "no-store",
};

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!headers.has(k)) headers.set(k, v);
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function errorResponse(e: unknown): Response {
  if (e instanceof AppError) {
    return json({ error: e.message, ...(e.details ? { details: e.details } : {}) }, { status: e.status });
  }
  console.error("Unhandled error", e);
  return json({ error: "Something went wrong" }, { status: 500 });
}

export function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location, ...SECURITY_HEADERS });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

export async function readJson(request: Request, maxBytes = 16_384): Promise<Record<string, unknown>> {
  const len = Number(request.headers.get("Content-Length") ?? "0");
  if (len > maxBytes) throw new AppError(413, "Request too large");
  const text = await request.text();
  if (text.length > maxBytes) throw new AppError(413, "Request too large");
  try {
    const v = JSON.parse(text || "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new AppError(400, "Invalid JSON body");
  }
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export interface CookieOptions {
  maxAgeSeconds?: number;
  path?: string;
  /** Defaults to true. Only disabled for plain-http localhost development. */
  secure?: boolean;
}

export function serializeCookie(name: string, value: string, opts: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${opts.path ?? "/"}`, "HttpOnly", "SameSite=Lax"];
  if (opts.secure !== false) parts.push("Secure");
  if (opts.maxAgeSeconds !== undefined) parts.push(`Max-Age=${opts.maxAgeSeconds}`);
  return parts.join("; ");
}

/**
 * The caller's address as Cloudflare's edge saw it (clients can't set this header). IPv6 is
 * cut to its /64, the block one home or server gets, so rotating addresses inside it doesn't
 * count as a new caller. Null when the header is missing (local tools).
 */
export function clientAddress(request: Request): string | null {
  const ip = request.headers.get("CF-Connecting-IP")?.trim();
  if (!ip) return null;
  if (!ip.includes(":")) return ip;
  const addr = (ip.split("%")[0] ?? "").toLowerCase();
  const last = addr.slice(addr.lastIndexOf(":") + 1);
  if (last.includes(".")) return last; // IPv4-mapped (::ffff:1.2.3.4)
  const [head = "", tail] = addr.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "") || "0").join(":")}::/64`;
}

/**
 * CSRF defence for state-changing requests: browsers always send Origin on
 * cross-site POST/PATCH/DELETE, so we require it to match the app's origin.
 * Combined with SameSite=Lax cookies this blocks cross-site form posts.
 */
export function assertSameOrigin(request: Request, appOrigin: string): void {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  const origin = request.headers.get("Origin");
  if (origin !== appOrigin) throw new AppError(403, "Cross-site request blocked");
}

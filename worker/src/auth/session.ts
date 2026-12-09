import { importHmacSecret } from "../crypto/keys";
import { signToken, verifyToken } from "../crypto/tokens";
import { parseCookies, serializeCookie } from "../http";

export const SESSION_COOKIE = "wb_session";
export const SESSION_TTL_MS = 7 * 24 * 3_600_000;

export interface Session {
  userId: string;
  username: string;
}

interface SessionPayload {
  sub: string;
  usr: string;
  exp: number;
  [k: string]: unknown;
}

let cached: { secret: string; key: Promise<CryptoKey> } | undefined;
export function sessionKey(secret: string): Promise<CryptoKey> {
  if (!cached || cached.secret !== secret) cached = { secret, key: importHmacSecret(secret) };
  return cached.key;
}

export async function createSessionCookie(secret: string, s: Session, now: number, secure: boolean): Promise<string> {
  const token = await signToken(await sessionKey(secret), { sub: s.userId, usr: s.username, exp: now + SESSION_TTL_MS });
  return serializeCookie(SESSION_COOKIE, token, { maxAgeSeconds: SESSION_TTL_MS / 1000, secure });
}

export function clearSessionCookie(secure: boolean): string {
  return serializeCookie(SESSION_COOKIE, "", { maxAgeSeconds: 0, secure });
}

export async function readSession(request: Request, secret: string, now: number): Promise<Session | null> {
  const token = parseCookies(request.headers.get("Cookie"))[SESSION_COOKIE];
  const p = await verifyToken<SessionPayload>(await sessionKey(secret), token, now);
  return p ? { userId: p.sub, username: p.usr } : null;
}

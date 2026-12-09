import { fromBase64Url, fromUtf8, toBase64Url, utf8 } from "./encoding";

/**
 * Compact signed tokens: base64url(JSON payload) + "." + base64url(HMAC-SHA256).
 * Used for the session cookie and short-lived OAuth state. Payloads are signed,
 * not encrypted, so they must never contain secrets.
 */
export interface TokenPayload {
  exp: number; // ms epoch
  [k: string]: unknown;
}

export async function signToken(key: CryptoKey, payload: TokenPayload): Promise<string> {
  const body = toBase64Url(utf8(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(body)));
  return `${body}.${toBase64Url(sig)}`;
}

export async function verifyToken<T extends TokenPayload>(key: CryptoKey, token: string | undefined, now: number): Promise<T | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  let valid: boolean;
  try {
    valid = await crypto.subtle.verify("HMAC", key, fromBase64Url(sig), utf8(body));
  } catch {
    return null;
  }
  if (!valid) return null;
  try {
    const payload = JSON.parse(fromUtf8(fromBase64Url(body))) as T;
    if (typeof payload.exp !== "number" || payload.exp <= now) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Deterministic keyed hash (blind index) so we can look up encrypted values like emails. */
export async function blindIndex(key: CryptoKey, value: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(value))));
}

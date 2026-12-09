import { fromBase64, utf8 } from "./encoding";

/**
 * Key hierarchy
 * -------------
 * MASTER_KEY (Worker secret, 32 random bytes, base64) is never used directly.
 * HKDF-SHA256 derives purpose-bound keys from it:
 *   - "do:<namespace>:<objectId>"  -> AES-256-GCM key for one Durable Object's storage
 *   - "email-index"                -> HMAC-SHA256 key for the email blind index
 * Every Durable Object therefore has its own data key; compromise of one derived
 * key does not expose others, and the master key can be rotated by re-encrypting.
 */
export async function importMasterKey(base64: string | undefined): Promise<CryptoKey> {
  if (!base64) throw new Error("MASTER_KEY secret is not configured");
  const raw = fromBase64(base64);
  if (raw.length !== 32) throw new Error("MASTER_KEY must be 32 bytes (base64-encoded)");
  return crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
}

const SALT = utf8("webugeting/v1");

export function deriveAesKey(master: CryptoKey, info: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: SALT, info: utf8(info) },
    master,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export function deriveHmacKey(master: CryptoKey, info: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: SALT, info: utf8(info) },
    master,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"],
  );
}

/** HMAC key for the email blind index. One definition, so the Worker and Durable Objects always agree. */
export function emailIndexKey(master: CryptoKey): Promise<CryptoKey> {
  return deriveHmacKey(master, "email-index");
}

export async function importHmacSecret(secret: string | undefined): Promise<CryptoKey> {
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  return crypto.subtle.importKey("raw", utf8(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

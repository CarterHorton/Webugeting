import { fromUtf8, randomBytes, utf8 } from "./encoding";

/**
 * AES-256-GCM envelope: [version(1) | iv(12) | ciphertext+tag].
 * `aad` (additional authenticated data) binds a ciphertext to where it is stored
 * (e.g. the storage key), so a value cannot be swapped into another slot unnoticed.
 */
const VERSION = 1;
const IV_BYTES = 12;

export async function encryptBytes(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  const iv = randomBytes(IV_BYTES);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8(aad) }, key, plain),
  );
  const out = new Uint8Array(1 + IV_BYTES + ct.length);
  out[0] = VERSION;
  out.set(iv, 1);
  out.set(ct, 1 + IV_BYTES);
  return out;
}

export async function decryptBytes(key: CryptoKey, envelope: Uint8Array, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  if (envelope[0] !== VERSION) throw new Error(`Unsupported ciphertext version ${envelope[0]}`);
  const iv = envelope.slice(1, 1 + IV_BYTES);
  const ct = envelope.slice(1 + IV_BYTES);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: utf8(aad) }, key, ct));
}

export async function encryptJson(key: CryptoKey, value: unknown, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  return encryptBytes(key, utf8(JSON.stringify(value)), aad);
}

export async function decryptJson<T>(key: CryptoKey, envelope: Uint8Array, aad: string): Promise<T> {
  return JSON.parse(fromUtf8(await decryptBytes(key, envelope, aad))) as T;
}

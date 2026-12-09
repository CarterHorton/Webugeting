import { decryptJson, encryptJson } from "../crypto/aes";

/**
 * The subset of DurableObjectStorage we rely on. Keeping it small lets unit
 * tests use an in-memory implementation (see tests/worker/memory-storage.ts).
 */
export interface RawStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  list(options: { prefix?: string; start?: string; end?: string; reverse?: boolean; limit?: number }): Promise<Map<string, unknown>>;
}

/**
 * Transparent AES-256-GCM encryption for every value written to Durable Object storage.
 * Keys (storage key names) stay in plaintext so we can do prefix/range listing; they
 * are designed to never contain sensitive data (ids, dates, timestamps only).
 * The storage key is used as AAD so ciphertexts cannot be moved between slots.
 */
export class EncryptedStore {
  constructor(
    private readonly raw: RawStorage,
    private readonly key: CryptoKey,
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    const v = await this.raw.get(key);
    if (v === undefined) return undefined;
    return decryptJson<T>(this.key, toBytes(v), key);
  }

  async put(key: string, value: unknown): Promise<void> {
    await this.raw.put(key, await encryptJson(this.key, value, key));
  }

  async delete(key: string): Promise<boolean> {
    return this.raw.delete(key);
  }

  async list<T>(options: { prefix?: string; start?: string; end?: string; reverse?: boolean; limit?: number }): Promise<[string, T][]> {
    const rows = await this.raw.list(options);
    const out: [string, T][] = [];
    for (const [k, v] of rows) out.push([k, await decryptJson<T>(this.key, toBytes(v), k)]);
    return out;
  }
}

function toBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  throw new Error("Stored value is not an encrypted envelope");
}

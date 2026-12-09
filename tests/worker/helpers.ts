import { deriveAesKey, importMasterKey } from "../../worker/src/crypto/keys";
import { toBase64Url } from "../../worker/src/crypto/encoding";
import { EncryptedStore, type RawStorage } from "../../worker/src/storage/encrypted-store";

/** In-memory stand-in for DurableObjectStorage with the same ordering semantics for list(). */
export class MemoryStorage implements RawStorage {
  readonly data = new Map<string, unknown>();

  async get(key: string) {
    return this.data.get(key);
  }
  async put(key: string, value: unknown) {
    this.data.set(key, value);
  }
  async delete(key: string) {
    return this.data.delete(key);
  }
  async list(o: { prefix?: string; start?: string; end?: string; reverse?: boolean; limit?: number }) {
    let keys = [...this.data.keys()].sort();
    if (o.prefix) keys = keys.filter((k) => k.startsWith(o.prefix as string));
    if (o.start) keys = keys.filter((k) => k >= (o.start as string));
    if (o.end) keys = keys.filter((k) => k < (o.end as string));
    if (o.reverse) keys.reverse();
    if (o.limit) keys = keys.slice(0, o.limit);
    return new Map(keys.map((k) => [k, this.data.get(k)]));
  }
}

export const TEST_MASTER_KEY = toBase64Url(new Uint8Array(32).fill(7));

export async function makeStore(info = "test"): Promise<{ raw: MemoryStorage; store: EncryptedStore }> {
  const raw = new MemoryStorage();
  const key = await deriveAesKey(await importMasterKey(TEST_MASTER_KEY), info);
  return { raw, store: new EncryptedStore(raw, key) };
}

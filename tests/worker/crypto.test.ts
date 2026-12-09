import { describe, expect, it } from "vitest";
import { decryptJson, encryptJson } from "../../worker/src/crypto/aes";
import { fromBase64Url, toBase64Url, utf8 } from "../../worker/src/crypto/encoding";
import { deriveAesKey, deriveHmacKey, importHmacSecret, importMasterKey } from "../../worker/src/crypto/keys";
import { hashPassword, verifyPassword } from "../../worker/src/crypto/password";
import { blindIndex, signToken, verifyToken } from "../../worker/src/crypto/tokens";
import { makeStore, TEST_MASTER_KEY } from "./helpers";

const master = () => importMasterKey(TEST_MASTER_KEY);

describe("base64url", () => {
  it("round-trips arbitrary bytes", () => {
    const bytes = new Uint8Array([0, 255, 62, 63, 128, 1, 2]);
    expect([...fromBase64Url(toBase64Url(bytes))]).toEqual([...bytes]);
  });
});

describe("master key", () => {
  it("requires exactly 32 bytes", async () => {
    await expect(importMasterKey(undefined)).rejects.toThrow(/not configured/);
    await expect(importMasterKey(toBase64Url(new Uint8Array(16)))).rejects.toThrow(/32 bytes/);
  });
});

describe("AES-256-GCM", () => {
  it("round-trips JSON and produces fresh ciphertext each time", async () => {
    const key = await deriveAesKey(await master(), "a");
    const c1 = await encryptJson(key, { cents: 100 }, "slot");
    const c2 = await encryptJson(key, { cents: 100 }, "slot");
    expect(toBase64Url(c1)).not.toBe(toBase64Url(c2));
    expect(await decryptJson(key, c1, "slot")).toEqual({ cents: 100 });
  });

  it("rejects tampering, wrong AAD, and keys derived for another object", async () => {
    const m = await master();
    const key = await deriveAesKey(m, "do:user:1");
    const other = await deriveAesKey(m, "do:user:2");
    const ct = await encryptJson(key, "secret", "profile");
    await expect(decryptJson(key, ct, "entry:1")).rejects.toThrow();
    await expect(decryptJson(other, ct, "profile")).rejects.toThrow();
    const tampered = ct.slice();
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    await expect(decryptJson(key, tampered, "profile")).rejects.toThrow();
  });
});

describe("EncryptedStore", () => {
  it("never writes plaintext to raw storage", async () => {
    const { raw, store } = await makeStore();
    await store.put("profile", { email: "alice@example.com" });
    const stored = raw.data.get("profile") as Uint8Array;
    expect(stored).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(stored)).not.toContain("alice");
    expect(await store.get("profile")).toEqual({ email: "alice@example.com" });
  });

  it("detects values moved between keys", async () => {
    const { raw, store } = await makeStore();
    await store.put("a", 1);
    raw.data.set("b", raw.data.get("a"));
    await expect(store.get("b")).rejects.toThrow();
  });

  it("lists by prefix in key order", async () => {
    const { store } = await makeStore();
    await store.put("entry:2", 2);
    await store.put("entry:1", 1);
    await store.put("other", 0);
    expect(await store.list({ prefix: "entry:" })).toEqual([["entry:1", 1], ["entry:2", 2]]);
  });
});

describe("password hashing", () => {
  it("verifies correct passwords and rejects wrong ones", async () => {
    const h = await hashPassword("Tr4il-Mix-Sunrise", 1000);
    expect(h).toMatch(/^pbkdf2-sha256\$1000\$/);
    expect(await verifyPassword("Tr4il-Mix-Sunrise", h)).toBe(true);
    expect(await verifyPassword("tr4il-mix-sunrise", h)).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword("same", 1000)).not.toBe(await hashPassword("same", 1000));
  });

  it("rejects malformed or over-limit hash strings", async () => {
    expect(await verifyPassword("x", "md5$abc")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2-sha256$999999999$AA$AA")).toBe(false);
  });
});

describe("signed tokens", () => {
  it("verifies, expires, and rejects forgeries", async () => {
    const key = await importHmacSecret("x".repeat(32));
    const t = await signToken(key, { sub: "u1", exp: 2000 });
    expect(await verifyToken(key, t, 1000)).toMatchObject({ sub: "u1" });
    expect(await verifyToken(key, t, 2000)).toBeNull();
    const [body, sig] = t.split(".");
    const forged = toBase64Url(utf8(JSON.stringify({ sub: "admin", exp: 9999 }))) + "." + sig;
    expect(await verifyToken(key, forged, 1000)).toBeNull();
    expect(await verifyToken(key, `${body}.`, 1000)).toBeNull();
    expect(await verifyToken(key, "garbage", 1000)).toBeNull();
    const otherKey = await importHmacSecret("y".repeat(32));
    expect(await verifyToken(otherKey, t, 1000)).toBeNull();
  });

  it("rejects short session secrets", async () => {
    await expect(importHmacSecret("short")).rejects.toThrow();
  });

  it("blind index is deterministic per key", async () => {
    const m = await master();
    const k1 = await deriveHmacKey(m, "email-index");
    const k2 = await deriveHmacKey(m, "google-index");
    expect(await blindIndex(k1, "a@b.co")).toBe(await blindIndex(k1, "a@b.co"));
    expect(await blindIndex(k1, "a@b.co")).not.toBe(await blindIndex(k2, "a@b.co"));
  });
});

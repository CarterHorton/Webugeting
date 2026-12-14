import { describe, expect, it } from "vitest";
import { TOO_MANY_ATTEMPTS, enforceAuthLimits, enforceWriteLimits, type RateLimiter, type WriteLimiters } from "../../worker/src/auth/rate-limit";
import { AppError } from "../../worker/src/errors";

/** A limiter that allows `max` calls per key and records the keys it saw. */
function fakeLimiter(max: number): RateLimiter & { keys: string[] } {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  return {
    keys,
    async limit({ key }) {
      keys.push(key);
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { success: n <= max };
    },
  };
}

function post(path: string, ip: string | null, method = "POST"): [Request, string] {
  const headers = new Headers();
  if (ip) headers.set("CF-Connecting-IP", ip);
  return [new Request(`https://app.test${path}`, { method, headers }), path];
}

async function statusOf(p: Promise<void>): Promise<number | "ok"> {
  try {
    await p;
    return "ok";
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).message).toBe(TOO_MANY_ATTEMPTS);
    return (e as AppError).status;
  }
}

describe("enforceAuthLimits", () => {
  it("limits sign-in attempts per address and leaves other addresses alone", async () => {
    const AUTH_LIMITER = fakeLimiter(2);
    const run = (ip: string) => statusOf(enforceAuthLimits(...post("/api/auth/login", ip), { AUTH_LIMITER }));
    expect(await run("203.0.113.9")).toBe("ok");
    expect(await run("203.0.113.9")).toBe("ok");
    expect(await run("203.0.113.9")).toBe(429);
    expect(await run("198.51.100.4")).toBe("ok");
  });

  it("counts a whole IPv6 /64 as one address", async () => {
    const AUTH_LIMITER = fakeLimiter(1);
    const run = (ip: string) => statusOf(enforceAuthLimits(...post("/api/auth/login", ip), { AUTH_LIMITER }));
    expect(await run("2001:db8:85a3:42::1")).toBe("ok");
    expect(await run("2001:db8:85a3:42::beef")).toBe(429);
  });

  it("adds the stricter sign-up limit only on the account-creating routes", async () => {
    const AUTH_LIMITER = fakeLimiter(100);
    const SIGNUP_LIMITER = fakeLimiter(1);
    const limits = { AUTH_LIMITER, SIGNUP_LIMITER };
    const ip = "203.0.113.9";
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/register", ip), limits))).toBe("ok");
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/register", ip), limits))).toBe(429);
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/google/complete", ip), limits))).toBe(429);
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/login", ip), limits))).toBe("ok");
    expect(SIGNUP_LIMITER.keys).toHaveLength(3);
  });

  it("ignores reads, sign-out, other routes, loopback, unknown addresses and missing bindings", async () => {
    const AUTH_LIMITER = fakeLimiter(0);
    const limits = { AUTH_LIMITER };
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/me", "203.0.113.9", "GET"), limits))).toBe("ok");
    expect(await statusOf(enforceAuthLimits(...post("/api/groups", "203.0.113.9"), limits))).toBe("ok");
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/logout", "203.0.113.9"), limits))).toBe("ok");
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/logout-everywhere", "203.0.113.9"), limits))).toBe("ok");
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/login", "127.0.0.1"), limits))).toBe("ok");
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/login", "::1"), limits))).toBe("ok");
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/login", null), limits))).toBe("ok");
    expect(AUTH_LIMITER.keys).toHaveLength(0);
    expect(await statusOf(enforceAuthLimits(...post("/api/auth/login", "203.0.113.9"), {}))).toBe("ok");
  });
});

describe("enforceWriteLimits", () => {
  const write = (method: string, path: string, userId: string | null, limits: WriteLimiters, ip = "203.0.113.9") =>
    statusOf(enforceWriteLimits(post(path, ip, method)[0], path, userId, limits));

  it("counts per account, so one account's spam doesn't block another on the same network", async () => {
    const WRITE_LIMITER = fakeLimiter(2);
    expect(await write("PATCH", "/api/me", "u1", { WRITE_LIMITER })).toBe("ok");
    expect(await write("POST", "/api/me/onboarding/finish", "u1", { WRITE_LIMITER })).toBe("ok");
    expect(await write("DELETE", "/api/friends/u9", "u1", { WRITE_LIMITER })).toBe(429);
    expect(await write("PATCH", "/api/me", "u2", { WRITE_LIMITER })).toBe("ok");
  });

  it("falls back to the address when there's no session", async () => {
    const WRITE_LIMITER = fakeLimiter(1);
    expect(await write("POST", "/api/reports", null, { WRITE_LIMITER })).toBe("ok");
    expect(await write("POST", "/api/reports", null, { WRITE_LIMITER })).toBe(429);
    expect(WRITE_LIMITER.keys).toEqual(["ip:203.0.113.9", "ip:203.0.113.9"]);
  });

  it("adds the stricter limit for each spam-prone kind of write", async () => {
    const cases: Array<[keyof WriteLimiters, string, string]> = [
      ["MESSAGE_LIMITER", "POST", "/api/dms/bob/messages"],
      ["MESSAGE_LIMITER", "POST", "/api/groups/g1/messages"],
      ["ENTRY_LIMITER", "POST", "/api/me/entries"],
      ["ENTRY_LIMITER", "DELETE", "/api/me/entries/e1"],
      ["SOCIAL_LIMITER", "POST", "/api/friends/requests"],
      ["SOCIAL_LIMITER", "POST", "/api/friends/requests/u9/accept"],
      ["SOCIAL_LIMITER", "POST", "/api/blocks"],
      ["SOCIAL_LIMITER", "POST", "/api/groups/g1/invite"],
      ["SOCIAL_LIMITER", "POST", "/api/groups/g1/invite-friend"],
      ["SOCIAL_LIMITER", "POST", "/api/invites/abc/join"],
      ["SOCIAL_LIMITER", "POST", "/api/me/group-invites/g1/accept"],
      ["GROUP_CREATE_LIMITER", "POST", "/api/groups"],
    ];
    for (const [name, method, path] of cases) {
      const limiter = fakeLimiter(0);
      expect(await write(method, path, "u1", { WRITE_LIMITER: fakeLimiter(100), [name]: limiter }), `${method} ${path}`).toBe(429);
      expect(limiter.keys).toEqual(["u:u1"]);
    }
  });

  it("leaves reads, sign-in routes, other kinds of write and loopback alone", async () => {
    const strict = { WRITE_LIMITER: fakeLimiter(100), MESSAGE_LIMITER: fakeLimiter(0), GROUP_CREATE_LIMITER: fakeLimiter(0) };
    expect(await write("GET", "/api/groups/g1/messages", "u1", strict)).toBe("ok");
    expect(await write("PATCH", "/api/groups/g1", "u1", strict)).toBe("ok");
    expect(await write("POST", "/api/groups/g1/leave", "u1", strict)).toBe("ok");
    const none = { WRITE_LIMITER: fakeLimiter(0) };
    expect(await write("POST", "/api/auth/login", null, none)).toBe("ok");
    expect(await write("POST", "/api/groups", "u1", none, "127.0.0.1")).toBe("ok");
    expect(await write("POST", "/api/groups", "u1", none, "::1")).toBe("ok");
    expect(await write("POST", "/api/groups", "u1", {})).toBe("ok");
  });
});

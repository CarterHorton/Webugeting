import { describe, expect, it } from "vitest";
import { TOO_MANY_ATTEMPTS, enforceAuthLimits, type RateLimiter } from "../../worker/src/auth/rate-limit";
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

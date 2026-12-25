import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWeeklySnapshot } from "../../shared/leaderboard";
import { createSessionCookie, readSession } from "../../worker/src/auth/session";
import { GoogleStrategy, LocalStrategy } from "../../worker/src/auth/strategies";
import { hashPassword } from "../../worker/src/crypto/password";
import { runDaily, type CronDeps } from "../../worker/src/cron";
import { buildBudgetSnapshot } from "../../shared/budget";
import { LogSender, ResendSender, budgetLeaderEmail, emailSenderFor, googleOnlyResetEmail, passwordResetEmail, weeklyLeaderEmail, type EmailMessage } from "../../worker/src/email";
import { assertSameOrigin, clientAddress, parseCookies, serializeCookie } from "../../worker/src/http";
import { Router } from "../../worker/src/router";

const SECRET = "s".repeat(40);

describe("Router", () => {
  const r = new Router<null>()
    .on("GET", "/api/groups/:id", async () => new Response("get"))
    .on("POST", "/api/groups", async () => new Response("post"));

  it("matches params and distinguishes 404 from 405", () => {
    const m = r.match("GET", "/api/groups/abc%20d");
    expect(m && m !== "method-not-allowed" && m.params).toEqual({ id: "abc d" });
    expect(r.match("DELETE", "/api/groups/abc")).toBe("method-not-allowed");
    expect(r.match("GET", "/api/nope")).toBeNull();
    expect(r.match("GET", "/api/groups/%E0%A4%A")).toBeNull();
  });
});

describe("cookies + CSRF", () => {
  it("serializes secure, httpOnly, lax cookies", () => {
    const c = serializeCookie("a", "b c", { maxAgeSeconds: 10 });
    expect(c).toBe("a=b%20c; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=10");
    expect(parseCookies("a=b%20c; x=1")).toEqual({ a: "b c", x: "1" });
  });

  it("blocks cross-origin state changes but allows reads", () => {
    const app = "https://app.example";
    expect(() => assertSameOrigin(new Request("https://x/api", { method: "GET" }), app)).not.toThrow();
    expect(() => assertSameOrigin(new Request("https://x/api", { method: "POST", headers: { Origin: app } }), app)).not.toThrow();
    expect(() => assertSameOrigin(new Request("https://x/api", { method: "POST", headers: { Origin: "https://evil.example" } }), app)).toThrow();
    expect(() => assertSameOrigin(new Request("https://x/api", { method: "POST" }), app)).toThrow();
  });
});

describe("clientAddress", () => {
  const from = (ip?: string) => clientAddress(new Request("https://x/", ip ? { headers: { "CF-Connecting-IP": ip } } : {}));

  it("uses Cloudflare's address, cutting IPv6 to its /64", () => {
    expect(from("203.0.113.7")).toBe("203.0.113.7");
    expect(from("2001:db8:85a3:0042:1000:8a2e:0370:7334")).toBe("2001:db8:85a3:42::/64");
    expect(from("2001:DB8:85A3:42::1")).toBe(from("2001:db8:85a3:42:ffff::2"));
    expect(from("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(from("::ffff:198.51.100.4")).toBe("198.51.100.4");
    expect(from()).toBeNull();
  });
});

describe("sessions", () => {
  it("round-trips through the cookie and expires", async () => {
    const cookie = await createSessionCookie(SECRET, { userId: "u1", username: "alice", version: 3 }, 1000, true);
    const req = new Request("https://x/", { headers: { Cookie: cookie.split(";")[0]! } });
    expect(await readSession(req, SECRET, 2000)).toEqual({ userId: "u1", username: "alice", version: 3 });
    expect(await readSession(req, SECRET, 1000 + 8 * 24 * 3_600_000)).toBeNull();
    expect(await readSession(req, "t".repeat(40), 2000)).toBeNull();
  });
});

describe("LocalStrategy", () => {
  async function strategy(hash: string | null, record = vi.fn(async () => {})) {
    return {
      record,
      s: new LocalStrategy({
        findUserId: async (id) => (id === "alice" ? "u1" : undefined),
        getPasswordHash: async () => hash,
        recordResult: record,
        getUsername: async () => "alice",
      }),
    };
  }

  it("succeeds with the right password and records the result", async () => {
    const { s, record } = await strategy(await hashPassword("Correct-Horse-9", 1000));
    expect(await s.authenticate({ identifier: "alice", password: "Correct-Horse-9" }, 1)).toEqual({ kind: "success", userId: "u1", username: "alice" });
    expect(record).toHaveBeenCalledWith("u1", true, 1);
  });

  it("uses one generic message for unknown users and wrong passwords", async () => {
    const { s, record } = await strategy(await hashPassword("Correct-Horse-9", 1000));
    const wrong = await s.authenticate({ identifier: "alice", password: "nope" }, 1);
    const unknown = await s.authenticate({ identifier: "mallory", password: "nope" }, 1);
    expect(wrong).toEqual(unknown);
    expect(record).toHaveBeenCalledWith("u1", false, 1);
  });

  it("refuses password login for Google-only accounts", async () => {
    const { s } = await strategy(null);
    expect((await s.authenticate({ identifier: "alice", password: "anything" }, 1)).kind).toBe("fail");
  });
});

describe("GoogleStrategy (Arctic)", () => {
  const cfg = { clientId: "cid", clientSecret: "csecret", redirectUri: "https://app/api/auth/google/callback" };
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const idToken = (claims: object) => `${b64({ alg: "RS256" })}.${b64(claims)}.sig`;
  const goodClaims = { iss: "https://accounts.google.com", aud: "cid", sub: "123", email: "a@b.co", email_verified: true };

  function stubTokenEndpoint(body: object, status = 200) {
    const fetchMock = vi.fn(async (_req: Request) => Response.json(body, { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  afterEach(() => vi.unstubAllGlobals());

  it("builds a Google authorization URL with state, PKCE and the openid+email scopes", () => {
    const { url, state, codeVerifier } = new GoogleStrategy(cfg).begin();
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("state")).toBe(state);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("scope")).toBe("openid email");
    expect(u.searchParams.get("redirect_uri")).toBe(cfg.redirectUri);
    expect(u.searchParams.get("prompt")).toBe("select_account");
    expect(codeVerifier.length).toBeGreaterThan(40);
  });

  it("exchanges the code with the PKCE verifier and reads the ID token", async () => {
    const fetchMock = stubTokenEndpoint({ access_token: "at", token_type: "Bearer", id_token: idToken(goodClaims) });
    expect(await new GoogleStrategy(cfg).profile("the-code", "the-verifier")).toEqual({ sub: "123", email: "a@b.co", emailVerified: true });
    const req = fetchMock.mock.calls[0]![0];
    expect(req.url).toBe("https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(await req.text());
    expect(form.get("code")).toBe("the-code");
    expect(form.get("code_verifier")).toBe("the-verifier");
  });

  it("rejects ID tokens minted for another app or by another issuer", async () => {
    stubTokenEndpoint({ access_token: "at", token_type: "Bearer", id_token: idToken({ ...goodClaims, aud: "someone-else" }) });
    await expect(new GoogleStrategy(cfg).profile("c", "v")).rejects.toThrow(/different app/);
    stubTokenEndpoint({ access_token: "at", token_type: "Bearer", id_token: idToken({ ...goodClaims, iss: "https://evil.example" }) });
    await expect(new GoogleStrategy(cfg).profile("c", "v")).rejects.toThrow(/issuer/);
  });

  it("fails closed when Google rejects the code", async () => {
    stubTokenEndpoint({ error: "invalid_grant" }, 400);
    await expect(new GoogleStrategy(cfg).profile("c", "v")).rejects.toThrow();
  });
});

describe("weekly email", () => {
  const members = [{ userId: "u1", username: "alice" }, { userId: "u2", username: "bob" }];

  it("announces the leader and escapes HTML", () => {
    const snap = buildWeeklySnapshot("2026-12-06", members, [{ userId: "u2", amountCents: 1234, categoryId: "other", date: "2026-12-07" }], 1);
    const m = weeklyLeaderEmail("x@y.co", "<Hustlers>", "https://app/groups/g1", snap);
    expect(m.text).toContain("@bob took the lead with $12.34");
    expect(m.html).not.toContain("<Hustlers>");
    expect(m.subject).toBe("<Hustlers>: week of 2026-12-06 results");
  });

  it("says 'in profit' for groups ranked by profit", () => {
    const snap = buildWeeklySnapshot("2026-12-06", members, [{ userId: "u2", amountCents: 1000, expenseCents: 400, categoryId: "other", date: "2026-12-07" }], 1, false, "profit");
    expect(weeklyLeaderEmail("x@y.co", "G", "u", snap).text).toContain("@bob took the lead with $6.00 in profit");
  });

  it("handles a week with no earnings", () => {
    const snap = buildWeeklySnapshot("2026-12-06", members, [], 1);
    expect(weeklyLeaderEmail("x@y.co", "G", "u", snap).text).toContain("Nobody logged earnings");
  });
});

describe("runDaily", () => {
  function deps(overrides: Partial<CronDeps> = {}): CronDeps & { sent: string[] } {
    const sent: string[] = [];
    const snap = buildWeeklySnapshot("2026-12-06", [{ userId: "u1", username: "alice" }], [], 1);
    return {
      sent,
      publishGlobal: async () => {},
      listActiveGroups: async () => ["g1", "g2"],
      tickGroup: async (id) => ({ name: id, published: id === "g1" ? snap : null, budgetPublished: null, memberIds: ["u1", "u2"], done: id === "g2" }),
      retireGroup: async () => {},
      getNotificationEmail: async (u) => (u === "u1" ? { email: "a@x.co", username: "alice" } : null),
      sendEmail: async (m) => void sent.push(m.to),
      groupUrl: (id) => `https://app/groups/${id}`,
      listRecurringUsers: async () => [],
      runRecurring: async () => ({ created: 0, rules: 0, dates: [] }),
      syncSpending: async () => {},
      forgetRecurringUser: async () => {},
      ...overrides,
    };
  }

  it("emails opted-in members of groups with a new snapshot and retires finished groups", async () => {
    const d = deps();
    const r = await runDaily(d, 1);
    expect(d.sent).toEqual(["a@x.co"]);
    expect(r).toMatchObject({ groupsTicked: 2, snapshotsPublished: 1, emailsSent: 1, groupsRetired: 1, errors: [] });
  });

  it("emails a budget group's leader and how far under budget they finished", async () => {
    const member = (userId: string, username: string, days: [string, number][]) => ({
      userId, username, dailyAllowanceCents: 1000, joinDate: "2026-12-01",
      days: new Map(days.map(([d, c]) => [d, { countingCents: c, logged: true, checkIn: false }])),
    });
    const week = ["06", "07", "08", "09", "10", "11", "12"].map((d) => `2026-12-${d}`);
    const window = { startDate: "2026-12-06", endDate: "2026-12-20" };
    // Alice spent $46.20 of $70: 34% left. Bob spent $70 of $70: 0% left, so not a leader.
    const snap = buildBudgetSnapshot("2026-12-06", [member("u1", "alice", week.map((d) => [d, 660])), member("u2", "bob", week.map((d) => [d, 1000]))], window, 1);
    const messages: EmailMessage[] = [];
    const d = deps({
      listActiveGroups: async () => ["g3"],
      tickGroup: async () => ({ name: "No-Takeout", published: null, budgetPublished: snap, memberIds: ["u1"], done: false }),
      sendEmail: async (m) => void messages.push(m),
    });
    expect(await runDaily(d, 1)).toMatchObject({ snapshotsPublished: 1, emailsSent: 1 });
    expect(messages[0]?.subject).toBe("No-Takeout: week of 2026-12-06 results");
    expect(messages[0]?.text).toContain("@alice finished 34% under budget.");
  });

  it("says when a budget group's week had no leader", () => {
    // Sunday before joining counts the $10 allowance, then $70 on Tuesday: $80 of $70.
    const days = new Map([["2026-12-08", { countingCents: 7000, logged: true, checkIn: false }]]);
    const over = { userId: "u2", username: "bob", dailyAllowanceCents: 1000, joinDate: "2026-12-07", days };
    const snap = buildBudgetSnapshot("2026-12-06", [over], { startDate: "2026-12-06", endDate: "2026-12-20" }, 1);
    expect(budgetLeaderEmail("x@y.co", "<Savers>", "u", snap).text).toContain("No leader this week: everyone finished at or over budget.");
    expect(budgetLeaderEmail("x@y.co", "<Savers>", "u", snap).html).not.toContain("<Savers>");
  });

  it("keeps going when one group or the global job fails", async () => {
    const d = deps({
      publishGlobal: async () => {
        throw new Error("boom");
      },
      tickGroup: async (id) => {
        if (id === "g1") throw new Error("bad group");
        return { name: id, published: null, budgetPublished: null, memberIds: [], done: false };
      },
    });
    const r = await runDaily(d, 1);
    expect(r.groupsTicked).toBe(1);
    expect(r.errors).toHaveLength(2);
  });
});

describe("password reset emails", () => {
  it("links to the reset page and escapes HTML", () => {
    const m = passwordResetEmail("a@b.co", "alice", "https://x.test/reset-password#u=1&t=abc", 30);
    expect(m.subject).toContain("Reset");
    expect(m.text).toContain("https://x.test/reset-password#u=1&t=abc");
    expect(m.text).toContain("30 minutes");
    expect(m.html).toContain('href="https://x.test/reset-password#u=1&amp;t=abc"');
    expect(passwordResetEmail("a@b.co", "<b>x", "https://x", 30).html).not.toContain("<b>x");
  });

  it("tells Google-only users to sign in with Google", () => {
    const m = googleOnlyResetEmail("a@b.co", "alice", "https://x.test/login");
    expect(m.text).toContain("sign in with Google");
    expect(m.html).toContain("https://x.test/login");
  });
});

describe("emailSenderFor", () => {
  it("uses Resend only when fully configured, and logs bodies only in development", async () => {
    expect(emailSenderFor({ RESEND_API_KEY: "k", EMAIL_FROM: "a@b.co" })).toBeInstanceOf(ResendSender);
    expect(emailSenderFor({ RESEND_API_KEY: "k" })).toBeInstanceOf(LogSender);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const msg = { to: "a@b.co", subject: "S", text: "secret-link", html: "" };
    await emailSenderFor({ ENVIRONMENT: "production" }).send(msg);
    await emailSenderFor({ ENVIRONMENT: "development" }).send(msg);
    expect(log.mock.calls.map((c) => String(c[0]))).toEqual(['[email] would send "S"', '[email] would send "S"\nsecret-link']);
    log.mockRestore();
  });
});

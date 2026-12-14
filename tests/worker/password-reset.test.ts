import { describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { RESET_EMAILS_PER_HOUR, RESET_TTL_MS } from "../../worker/src/services/password-reset";
import { UserService } from "../../worker/src/services/user-service";
import { makeStore } from "./helpers";

const t0 = 1_800_000_000_000;

async function expectAppError(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === status);
}

async function user(passwordHash: string | null = "old-hash") {
  const { raw, store } = await makeStore();
  const u = new UserService(store);
  await u.create({ userId: "u1", username: "alice", email: "alice@example.com", passwordHash, googleLinked: passwordHash === null, emailOptIn: false, now: t0 });
  return { u, raw };
}

async function linkToken(u: UserService, now = t0): Promise<string> {
  const r = await u.requestPasswordReset(now);
  if (r.kind !== "link") throw new Error(`expected a link, got ${r.kind}`);
  return r.token;
}

describe("password reset", () => {
  it("a link resets the password once and clears a login lock", async () => {
    const { u } = await user();
    for (let i = 0; i < 5; i++) await u.recordLoginResult(false, t0, "c1");
    expect(await u.getPasswordHash(t0, "c1")).toBeNull();

    const token = await linkToken(u);
    expect(await u.checkPasswordReset(token, t0 + 1000)).toEqual({ username: "alice", email: "alice@example.com" });
    await u.completePasswordReset(token, "new-hash", t0 + 2000);
    expect(await u.getPasswordHash(t0 + 3000, "c1")).toBe("new-hash");
    await expectAppError(u.completePasswordReset(token, "again", t0 + 4000), 400); // single use
  });

  it("signs out every existing session: their version stops being valid", async () => {
    const { u } = await user();
    const before = await u.sessionVersion();
    expect(await u.isSessionValid(before)).toBe(true);
    const after = await u.completePasswordReset(await linkToken(u), "new-hash", t0 + 1000);
    expect(after).not.toBe(before);
    expect(await u.isSessionValid(before)).toBe(false);
    expect(await u.isSessionValid(after)).toBe(true);
    expect(await u.sessionVersion()).toBe(after);
  });

  it("log out of all devices revokes every session, including this one", async () => {
    const { u } = await user();
    const before = await u.sessionVersion();
    await u.revokeSessions();
    expect(await u.isSessionValid(before)).toBe(false);
    expect(await u.sessionVersion()).toBe(before + 1);
  });

  it("lists every live connection to close on reset", async () => {
    const { u } = await user();
    await u.addGroup({ id: "g1", name: "One" });
    await u.inbox.touch({ userId: "u2", username: "bob" }, t0, true);
    expect(await u.liveConnectionTargets()).toEqual({ groupIds: ["g1"], peerIds: ["u2"] });
  });

  it("rejects wrong, malformed and expired tokens", async () => {
    const { u } = await user();
    const token = await linkToken(u);
    await expectAppError(u.checkPasswordReset(token.slice(0, -2) + "xx", t0), 400);
    await expectAppError(u.checkPasswordReset(undefined, t0), 400);
    await expectAppError(u.checkPasswordReset("short", t0), 400);
    await expectAppError(u.checkPasswordReset(token, t0 + RESET_TTL_MS), 400);
  });

  it("a newer link replaces the older one", async () => {
    const { u } = await user();
    const first = await linkToken(u);
    const second = await linkToken(u, t0 + 1);
    await expectAppError(u.checkPasswordReset(first, t0 + 2), 400);
    await u.checkPasswordReset(second, t0 + 2);
  });

  it("only stores a hash of the token", async () => {
    const { u, raw } = await user();
    const token = await linkToken(u);
    expect(JSON.stringify([...raw.data.entries()])).not.toContain(token);
  });

  it(`sends at most ${RESET_EMAILS_PER_HOUR} emails per hour`, async () => {
    const { u } = await user();
    for (let i = 0; i < RESET_EMAILS_PER_HOUR; i++) expect((await u.requestPasswordReset(t0 + i)).kind).toBe("link");
    expect((await u.requestPasswordReset(t0 + 10)).kind).toBe("throttled");
    expect((await u.requestPasswordReset(t0 + 60 * 60_000 + 10)).kind).toBe("link");
  });

  it("a link for an account that doesn't exist fails like any other bad link", async () => {
    const nobody = new UserService((await makeStore()).store);
    await expectAppError(nobody.checkPasswordReset("x".repeat(43), t0), 400);
    await expectAppError(nobody.completePasswordReset("x".repeat(43), "hash", t0), 400);
  });

  it("Google-only accounts are pointed to Google instead of getting a link", async () => {
    const { u } = await user(null);
    expect(await u.requestPasswordReset(t0)).toEqual({ kind: "google-only", email: "alice@example.com", username: "alice" });
    await expectAppError(u.checkPasswordReset("x".repeat(43), t0), 400);
  });
});

import { describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { GlobalStatsService } from "../../worker/src/services/global-stats-service";
import { INITIAL_LOGIN_STATE, isLocked, LOCK_MS, MAX_FAILURES, nextLoginState } from "../../worker/src/services/lockout";
import { RegistryService } from "../../worker/src/services/registry-service";
import { UserService } from "../../worker/src/services/user-service";
import { makeStore } from "./helpers";

const at = (iso: string) => Date.parse(iso);

describe("RegistryService", () => {
  it("keeps usernames, emails and Google accounts unique", async () => {
    const r = new RegistryService((await makeStore()).store);
    await r.claimAccount({ userId: "u1", username: "alice", emailIndex: "e1" });
    await expect(r.claimAccount({ userId: "u2", username: "alice", emailIndex: "e2" })).rejects.toThrow(/username is taken/);
    await expect(r.claimAccount({ userId: "u2", username: "bob", emailIndex: "e1" })).rejects.toThrow(/email/);
    expect(await r.lookupUsername("alice")).toBe("u1");
    expect(await r.isUsernameAvailable("bob")).toBe(true);
  });

  it("a failed claim leaves nothing behind", async () => {
    const r = new RegistryService((await makeStore()).store);
    await r.claimAccount({ userId: "u1", username: "alice", emailIndex: "e1", googleIndex: "g1" });
    await expect(r.claimAccount({ userId: "u2", username: "bob", emailIndex: "e2", googleIndex: "g1" })).rejects.toThrow();
    expect(await r.lookupUsername("bob")).toBeUndefined();
    expect(await r.lookupEmail("e2")).toBeUndefined();
  });

  it("release only removes entries owned by that user", async () => {
    const r = new RegistryService((await makeStore()).store);
    await r.claimAccount({ userId: "u1", username: "alice", emailIndex: "e1" });
    await r.releaseAccount({ userId: "u2", username: "alice", emailIndex: "e1" });
    expect(await r.lookupUsername("alice")).toBe("u1");
    await r.releaseAccount({ userId: "u1", username: "alice", emailIndex: "e1" });
    expect(await r.lookupUsername("alice")).toBeUndefined();
  });

  it("tracks active groups and invites", async () => {
    const r = new RegistryService((await makeStore()).store);
    await r.registerGroup("g1", "code1");
    await r.registerGroup("g2", "code2");
    await r.retireGroup("g1");
    expect(await r.listActiveGroups()).toEqual(["g2"]);
    expect(await r.lookupInvite("code2")).toBe("g2");
    await expect(r.setInvite("code2", "g3")).rejects.toThrow();
  });
});

describe("login lockout", () => {
  it("locks after MAX_FAILURES and resets on success or expiry", () => {
    let s = INITIAL_LOGIN_STATE;
    for (let i = 0; i < MAX_FAILURES; i++) s = nextLoginState(s, false, 1000);
    expect(isLocked(s, 1000)).toBe(true);
    expect(isLocked(s, 1000 + LOCK_MS)).toBe(false);
    const afterExpiry = nextLoginState(s, false, 1000 + LOCK_MS);
    expect(afterExpiry).toEqual({ failures: 1, lockedUntil: 0 });
    expect(nextLoginState(s, true, 1000)).toEqual(INITIAL_LOGIN_STATE);
  });
});

describe("UserService", () => {
  it("is active only while the account exists", async () => {
    const u = new UserService((await makeStore()).store);
    expect(await u.isActive()).toBe(false);
    await u.create({ userId: "u1", username: "alice", email: "alice@example.com", passwordHash: null, googleLinked: true, googleIndex: "gi", emailOptIn: false, now: 1 });
    expect(await u.isActive()).toBe(true);
  });

  async function newUser() {
    const u = new UserService((await makeStore()).store);
    await u.create({ userId: "u1", username: "alice", email: "alice@example.com", passwordHash: "h", googleLinked: false, emailOptIn: false, now: 1 });
    return u;
  }

  it("rejects duplicate creation", async () => {
    const u = await newUser();
    await expect(u.create({ userId: "u1", username: "x", email: "x@y.co", passwordHash: null, googleLinked: true, emailOptIn: false, now: 1 })).rejects.toThrow();
  });

  it("does not expose the email or password hash through getMe", async () => {
    const me = await (await newUser()).getMe();
    expect(JSON.stringify(me)).not.toContain("alice@example.com");
    expect(me).not.toHaveProperty("passwordHash");
    expect(me.hasPassword).toBe(true);
  });

  it("only returns a notification email when opted in", async () => {
    const u = await newUser();
    expect(await u.getNotificationEmail()).toBeNull();
    await u.updateProfile({ emailOptIn: true });
    expect(await u.getNotificationEmail()).toEqual({ email: "alice@example.com", username: "alice" });
  });

  it("validates profile edits", async () => {
    const u = await newUser();
    await expect(u.updateProfile({ bio: "x".repeat(281) })).rejects.toBeInstanceOf(AppError);
    const me = await u.updateProfile({ displayName: "  Alice ", privacy: { showBio: true, bogus: 1 } });
    expect(me.displayName).toBe("Alice");
    expect(me.privacy.showBio).toBe(true);
    expect(me.privacy).not.toHaveProperty("bogus");
  });

  it("throws 429 while locked out", async () => {
    const u = await newUser();
    for (let i = 0; i < MAX_FAILURES; i++) await u.recordLoginResult(false, 1000);
    await expect(u.getPasswordHash(1000)).rejects.toMatchObject({ status: 429 });
    expect(await u.getPasswordHash(1000 + LOCK_MS)).toBe("h");
  });

  it("locks entry deletion after the week is published", async () => {
    const u = await newUser();
    await u.addEntry({ id: "e1", amountCents: 100, categoryId: "other", date: "2026-12-05", note: "", shareNote: true, groupIds: [], createdAt: 1 });
    await expect(u.deleteEntry("e1", at("2026-12-06T09:00:00Z"))).rejects.toMatchObject({ status: 400 });
    expect((await u.deleteEntry("e1", at("2026-12-06T08:59:00Z"))).id).toBe("e1");
  });

  it("public profile respects privacy and only shares notes marked shareable", async () => {
    const u = await newUser();
    await u.addEntry({ id: "e1", amountCents: 500, categoryId: "food", date: "2026-12-07", note: "bake sale", shareNote: true, groupIds: [], createdAt: 1 });
    await u.addEntry({ id: "e2", amountCents: 700, categoryId: "food", date: "2026-12-08", note: "private", shareNote: false, groupIds: [], createdAt: 2 });
    expect(await u.getPublicProfile()).toEqual({ username: "alice", joinedAt: 1 });
    await u.updateProfile({ privacy: { showTotalEarnings: true, showRecentNotes: true, showCategoryBreakdown: true } });
    const p = await u.getPublicProfile();
    expect(p.totalCents).toBe(1200);
    expect(p.categories).toEqual([{ categoryId: "food", totalCents: 1200 }]);
    expect(p.recentNotes?.map((n) => n.note)).toEqual(["bake sale"]);
  });
});

describe("GlobalStatsService", () => {
  it("publishes the top five categories over the trailing 30 days, anonymously", async () => {
    const { raw, store } = await makeStore();
    const g = new GlobalStatsService(store);
    await g.record("delivery", 500, "2026-12-07");
    await g.record("c-snow-shoveling", 900, "2026-12-07"); // custom -> "other"
    await g.record("food", 100, "2026-10-01"); // outside the window
    await g.record("reselling", 300, "2026-12-01");
    await g.record("reselling", -300, "2026-12-01"); // entry deleted
    const stats = await g.publish(at("2026-12-08T09:00:00Z"));
    expect(stats.top).toEqual([
      { categoryId: "other", totalCents: 900 },
      { categoryId: "delivery", totalCents: 500 },
    ]);
    expect(await g.get()).toEqual(stats);
    expect(raw.data.has("day:2026-10-01")).toBe(false); // pruned after 60 days
  });

  it("returns an empty board before the first publish", async () => {
    const g = new GlobalStatsService((await makeStore()).store);
    expect((await g.get()).top).toEqual([]);
  });
});

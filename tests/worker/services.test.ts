import { describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { GlobalStatsService, MIN_GLOBAL_ENTRIES } from "../../worker/src/services/global-stats-service";
import { INITIAL_LOGIN_STATE, isClientLocked, isLocked, LOCK_MS, MAX_FAILURES, MAX_TRACKED_CLIENTS, nextLoginState, recordAttempt, type LoginBook } from "../../worker/src/services/lockout";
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
    expect(afterExpiry).toEqual({ failures: 1, lockedUntil: 0, lastFailureAt: 1000 + LOCK_MS });
    expect(nextLoginState(s, true, 1000)).toEqual(INITIAL_LOGIN_STATE);
  });

  it("starts a fresh count after a quiet spell", () => {
    let s = INITIAL_LOGIN_STATE;
    for (let i = 0; i < MAX_FAILURES - 1; i++) s = nextLoginState(s, false, 1000);
    expect(nextLoginState(s, false, 1000 + LOCK_MS).failures).toBe(1);
  });

  it("locks one client without locking the others", () => {
    let book: LoginBook = {};
    for (let i = 0; i < MAX_FAILURES; i++) book = recordAttempt(book, "stranger", false, 1000);
    expect(isClientLocked(book, "stranger", 1000)).toBe(true);
    expect(isClientLocked(book, "owner", 1000)).toBe(false);
    book = recordAttempt(book, "owner", true, 1000);
    expect(isClientLocked(book, "stranger", 1000)).toBe(true);
  });

  it("forgets stale clients and caps how many it remembers", () => {
    let book: LoginBook = {};
    book = recordAttempt(book, "old", false, 1000);
    book = recordAttempt(book, "new", false, 1000 + LOCK_MS);
    expect(Object.keys(book)).toEqual(["new"]);
    for (let i = 0; i < MAX_TRACKED_CLIENTS + 20; i++) book = recordAttempt(book, `c${i}`, false, 2000 + LOCK_MS + i);
    expect(Object.keys(book)).toHaveLength(MAX_TRACKED_CLIENTS);
    expect(book[`c${MAX_TRACKED_CLIENTS + 19}`]).toBeDefined();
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
    expect(me.privacy.showBio).toEqual({ members: true, friends: true, public: true });
    expect(me.privacy).not.toHaveProperty("bogus");
  });

  it("answers a locked-out client like a wrong password, and only that client", async () => {
    const u = await newUser();
    for (let i = 0; i < MAX_FAILURES; i++) await u.recordLoginResult(false, 1000, "stranger");
    expect(await u.getPasswordHash(1000, "stranger")).toBeNull();
    expect(await u.getPasswordHash(1000, "owner")).toBe("h");
    expect(await u.getPasswordHash(1000 + LOCK_MS, "stranger")).toBe("h");
  });

  it("locks entry deletion after the week is published", async () => {
    const u = await newUser();
    await u.addEntry({ id: "e1", amountCents: 100, categoryId: "other", date: "2026-12-05", note: "", shareNote: true, groupIds: [], createdAt: 1 });
    await expect(u.deleteEntry("e1", at("2026-12-06T09:00:00Z"))).rejects.toMatchObject({ status: 400 });
    expect((await u.deleteEntry("e1", at("2026-12-06T08:59:00Z"))).id).toBe("e1");
  });

  it("lets private income be deleted in a published week, up to 90 days back", async () => {
    const u = await newUser();
    const income = { amountCents: 100, categoryId: "job-income", note: "", shareNote: false, groupIds: [], createdAt: 1, kind: "income" as const };
    await u.addEntry({ ...income, id: "i1", date: "2026-12-05" });
    await u.addEntry({ ...income, id: "i2", date: "2026-09-01" });
    expect((await u.deleteEntry("i1", at("2026-12-14T12:00:00Z"))).id).toBe("i1");
    await expect(u.deleteEntry("i2", at("2026-12-14T12:00:00Z"))).rejects.toMatchObject({ status: 400 });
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
    await g.record("delivery", 500, "2026-12-07", 1);
    await g.record("c-snow-shoveling", 900, "2026-12-07", 1); // custom -> "other"
    await g.record("food", 100, "2026-10-01", 1); // outside the window
    await g.record("reselling", 300, "2026-12-01", 1);
    await g.record("reselling", -300, "2026-12-01", -1); // entry deleted
    await g.record("tutoring", 0, "2026-12-02", MIN_GLOBAL_ENTRIES - 2); // break-even entries: counted, add no money
    const stats = await g.publish(at("2026-12-08T09:00:00Z"));
    expect(stats.top).toEqual([
      { categoryId: "other", totalCents: 900 },
      { categoryId: "delivery", totalCents: 500 },
    ]);
    expect(await g.get()).toEqual(stats);
    expect(raw.data.has("day:2026-10-01")).toBe(false); // pruned after 60 days
    expect(raw.data.has("count:2026-10-01")).toBe(false);
  });

  it("keeps the top five private until the window holds enough shared entries to hide any one person", async () => {
    const g = new GlobalStatsService((await makeStore()).store);
    await g.record("delivery", 64000, "2026-12-07", 1);
    await g.record("tutoring", 0, "2026-12-07", MIN_GLOBAL_ENTRIES - 2);
    await g.record("food", 100, "2026-10-01", 50); // outside the window: doesn't count toward the floor
    const early = await g.publish(at("2026-12-08T09:00:00Z"));
    expect(early.top).toEqual([]);
    expect(early.updatedAt).not.toBeNull();
    expect(JSON.stringify(early)).not.toMatch(/64000|delivery/);

    await g.record("delivery", 100, "2026-12-08", 1);
    expect((await g.publish(at("2026-12-08T10:00:00Z"))).top[0]).toEqual({ categoryId: "delivery", totalCents: 64100 });
  });

  it("never serves a top five saved before the privacy floor existed", async () => {
    const { store } = await makeStore();
    await store.put("published", { updatedAt: 1, windowDays: 30, top: [{ categoryId: "delivery", totalCents: 64000 }] });
    expect((await new GlobalStatsService(store).get()).top).toEqual([]);
  });

  it("returns an empty board before the first publish", async () => {
    const g = new GlobalStatsService((await makeStore()).store);
    expect((await g.get()).top).toEqual([]);
  });
});

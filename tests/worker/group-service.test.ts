import { beforeEach, describe, expect, it } from "vitest";
import type { NewBudgetRules } from "../../shared/budget-group";
import { GroupService, groupStatus } from "../../worker/src/services/group-service";
import { AppError } from "../../worker/src/errors";
import { makeStore } from "./helpers";

const at = (iso: string) => Date.parse(iso);
const alice = { userId: "u-alice", username: "alice" };
const bob = { userId: "u-bob", username: "bob" };
const eve = { userId: "u-eve", username: "eve" };

async function expectAppError(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toBeInstanceOf(AppError);
  await p.catch((e: AppError) => expect(e.status).toBe(status));
}

describe("GroupService", () => {
  let g: GroupService;
  const created = at("2026-12-01T12:00:00Z"); // Tuesday

  beforeEach(async () => {
    g = new GroupService((await makeStore()).store);
    await g.create({
      id: "g1",
      type: "hustle",
      name: "Winter Hustle",
      description: "",
      startDate: "2026-12-01",
      endDate: "2026-12-22", // 3 weeks
      inviteCode: "invite-code-1",
      owner: alice,
      now: created,
    });
  });

  const entry = (id: string, date: string, amountCents: number, extra: Record<string, unknown> = {}) => ({
    id,
    createdAt: created,
    amountCents,
    categoryId: "freelance",
    date,
    note: "",
    ...extra,
  });

  it("computes status from dates", () => {
    const meta = { startDate: "2026-12-01", endDate: "2026-12-22", archivedAt: null };
    expect(groupStatus(meta, at("2026-11-30T23:00:00Z"))).toBe("upcoming");
    expect(groupStatus(meta, at("2026-12-21T23:59:00Z"))).toBe("active");
    expect(groupStatus(meta, at("2026-12-22T00:00:00Z"))).toBe("archived");
  });

  describe("challenge type", () => {
    it("keeps the type chosen at creation", async () => {
      const bg = new GroupService((await makeStore()).store);
      const base = { id: "g9", name: "No-Takeout Month", description: "", startDate: "2026-12-01", endDate: "2026-12-29", inviteCode: "invite-9", owner: alice, now: created };
      const budget = { rules: { whatCounts: "non-essentials", categoryIds: [], mode: "shared", period: "month", amountCents: 30_000 }, ownerBudgetCents: 30_000 } satisfies NewBudgetRules;
      expect((await bg.create({ ...base, type: "budget", budget })).type).toBe("budget");
      expect((await bg.detail(alice.userId, created)).type).toBe("budget");
      expect((await bg.invitePreview("invite-9", created)).type).toBe("budget");
      expect((await g.summary(created)).type).toBe("hustle");
    });

    it("reads groups stored before types existed as hustle challenges", async () => {
      const { store } = await makeStore();
      await store.put("meta", {
        id: "old", name: "Fall Hustle", description: "", ownerId: alice.userId, startDate: "2026-09-01", endDate: "2026-12-29",
        createdAt: 0, inviteCode: "invite-old", archivedAt: null, lastPublishedWeek: null,
      });
      await store.put("members", [{ ...alice, role: "owner", joinedAt: 0 }]);
      const old = new GroupService(store);
      expect((await old.summary(created)).type).toBe("hustle");
      expect((await old.detail(alice.userId, created)).type).toBe("hustle");
    });
  });

  it("joins only with the current invite code, idempotently", async () => {
    await expectAppError(g.join(bob, "wrong", created), 404);
    expect((await g.join(bob, "invite-code-1", created)).memberCount).toBe(2);
    expect((await g.join(bob, "invite-code-1", created)).memberCount).toBe(2);
  });

  it("hides the group from non-members and shows the invite code only to the owner", async () => {
    await g.join(bob, "invite-code-1", created);
    await expectAppError(g.detail(eve.userId, created), 404);
    expect((await g.detail(alice.userId, created)).inviteCode).toBe("invite-code-1");
    expect((await g.detail(bob.userId, created)).inviteCode).toBeUndefined();
  });

  it("only the owner can rotate invites, and the old code stops working", async () => {
    await g.join(bob, "invite-code-1", created);
    await expectAppError(g.rotateInvite(bob.userId, "new"), 403);
    expect(await g.rotateInvite(alice.userId, "invite-code-2")).toEqual({ oldCode: "invite-code-1", newCode: "invite-code-2" });
    await expectAppError(g.join(eve, "invite-code-1", created), 404);
  });

  it("owner cannot leave while others remain", async () => {
    await g.join(bob, "invite-code-1", created);
    await expectAppError(g.leave(alice.userId), 400);
    await g.leave(bob.userId);
    await g.leave(alice.userId);
  });

  it("rejects entries from non-members, outside the window, or with unknown categories", async () => {
    await expectAppError(g.addEntry(eve, entry("e1", "2026-12-01", 100), created), 404);
    await expectAppError(g.addEntry(alice, entry("e1", "2026-11-30", 100), created), 400);
    await expectAppError(g.addEntry(alice, entry("e1", "2026-12-01", 100, { categoryId: "c-snow" }), created), 400);
    await g.addCategory(alice.userId, "Snow", created);
    expect((await g.addEntry(alice, entry("e1", "2026-12-01", 100, { categoryId: "c-snow" }), created)).categoryId).toBe("c-snow");
  });

  it("accepts start-day entries from users whose local date is ahead of UTC", async () => {
    const g2 = new GroupService((await makeStore()).store);
    await g2.create({
      id: "g2", type: "hustle", name: "Tokyo Start", description: "", startDate: "2026-12-02", endDate: "2026-12-23",
      inviteCode: "invite-code-2", owner: alice, now: created,
    });
    // 20:00 UTC on Dec 1 is already Dec 2 in Tokyo.
    const e = await g2.addEntry(alice, entry("t1", "2026-12-02", 100), at("2026-12-01T20:00:00Z"));
    expect(e.date).toBe("2026-12-02");
    // Still no entries dated before the start.
    await expectAppError(g2.addEntry(alice, entry("t2", "2026-12-01", 100), at("2026-12-01T20:00:00Z")), 400);
  });

  describe("account deletion", () => {
    it("removes the person's membership, entries, messages and leaderboard rows", async () => {
      await g.join(bob, "invite-code-1", created);
      await g.addEntry(alice, entry("a1", "2026-12-01", 900, { note: "alice's secret" }), created);
      await g.addEntry(bob, entry("b1", "2026-12-01", 500), created);
      await g.postMessage(alice, "from alice", "m1", created);
      await g.postMessage(bob, "from bob", "m2", created + 1);
      await g.tick(at("2026-12-06T09:00:00Z"));

      expect(await g.purgeUser(bob.userId)).toEqual({ empty: false, inviteCode: null });
      const detail = await g.detail(alice.userId, created);
      expect(detail.members.map((m) => m.username)).toEqual(["alice"]);
      expect((await g.listEntries(alice.userId)).map((e) => e.id)).toEqual(["a1"]);
      expect((await g.listMessages(alice.userId, null)).map((m) => m.text)).toEqual(["from alice"]);
      const { weeks } = await g.snapshots(alice.userId);
      expect(JSON.stringify(weeks)).not.toContain("bob");
      expect(weeks[0]?.weekly.map((r) => [r.username, r.rank])).toEqual([["alice", 1]]);
    });

    it("hands ownership to the longest-standing member", async () => {
      await g.join(bob, "invite-code-1", created + 1);
      await g.join(eve, "invite-code-1", created + 2);
      await g.purgeUser(alice.userId);
      const detail = await g.detail(bob.userId, created);
      expect(detail.ownerId).toBe(bob.userId);
      expect(detail.members.find((m) => m.userId === bob.userId)?.role).toBe("owner");
      expect(detail.inviteCode).toBe("invite-code-1");
    });

    it("deletes the whole group when the last member goes", async () => {
      const { raw, store } = await makeStore();
      const solo = new GroupService(store);
      await solo.create({ id: "g2", type: "hustle", name: "Solo", description: "", startDate: "2026-12-01", endDate: "2026-12-22", inviteCode: "invite-code-2", owner: alice, now: created });
      await solo.addEntry(alice, entry("x1", "2026-12-01", 100), created);
      expect(await solo.purgeUser(alice.userId)).toEqual({ empty: true, inviteCode: "invite-code-2" });
      expect(raw.data.size).toBe(0);
      expect(await solo.purgeUser(alice.userId)).toEqual({ empty: true, inviteCode: null }); // repeatable
    });
  });

    describe("friend invites", () => {
    it("members can invite someone who isn't in the group yet", async () => {
      expect(await g.checkFriendInvite(alice.userId, bob.userId, created)).toEqual({ groupId: "g1", groupName: "Winter Hustle" });
      await expectAppError(g.checkFriendInvite(eve.userId, bob.userId, created), 404); // eve isn't a member
      await g.join(bob, "invite-code-1", created);
      await expectAppError(g.checkFriendInvite(alice.userId, bob.userId, created), 409);
    });

    it("joining by invite needs the inviter to still be a member", async () => {
      expect((await g.joinByFriendInvite(bob, alice.userId, created)).memberCount).toBe(2);
      expect((await g.joinByFriendInvite(bob, alice.userId, created)).memberCount).toBe(2); // idempotent
      await expectAppError(g.joinByFriendInvite(eve, "u-stranger", created), 400);
    });

    it("can't invite into or join an archived group", async () => {
      const later = at("2026-12-23T12:00:00Z");
      await expectAppError(g.checkFriendInvite(alice.userId, bob.userId, later), 400);
      await expectAppError(g.joinByFriendInvite(bob, alice.userId, later), 400);
    });
  });

  describe("expense tracking", () => {
    async function profitGroup() {
      const pg = new GroupService((await makeStore()).store);
      await pg.create({
        id: "gp", type: "hustle", name: "Profit Push", description: "", startDate: "2026-12-01", endDate: "2026-12-22",
        inviteCode: "invite-code-p", owner: alice, now: created, trackExpenses: true,
      });
      await pg.join(bob, "invite-code-p", created);
      return pg;
    }

    it("is off by default and reported in the summary", async () => {
      expect((await g.summary(created)).trackExpenses).toBe(false);
      expect((await (await profitGroup()).summary(created)).trackExpenses).toBe(true);
    });

    it("keeps expenses out of groups that don't track them", async () => {
      const e = await g.addEntry(alice, entry("x1", "2026-12-01", 1000, { expenseCents: 300 }), created);
      expect(e).not.toHaveProperty("expenseCents");
      await expectAppError(g.addEntry(alice, entry("x2", "2026-12-01", 0, { expenseCents: 300 }), created), 400);
    });

    it("stores expenses and ranks by profit in groups that track them", async () => {
      const pg = await profitGroup();
      await pg.addEntry(alice, entry("p1", "2026-12-01", 10_000, { expenseCents: 8_000 }), created);
      const e = await pg.addEntry(bob, entry("p2", "2026-12-01", 5_000, { expenseCents: 500 }), created);
      expect(e.expenseCents).toBe(500);
      await pg.addEntry(bob, entry("p3", "2026-12-01", 0, { expenseCents: 200 }), created); // supplies-only day
      const snap = (await pg.tick(at("2026-12-06T09:00:00Z"))).published;
      expect(snap?.metric).toBe("profit");
      expect(snap?.weekly.map((r) => [r.username, r.totalCents])).toEqual([["bob", 4_300], ["alice", 2_000]]);
    });

    it("only the owner can change it, and only before the first entry", async () => {
      await g.join(bob, "invite-code-1", created);
      await expectAppError(g.setTrackExpenses(bob.userId, true, created), 403);
      expect((await g.setTrackExpenses(alice.userId, true, created)).trackExpenses).toBe(true);
      await g.addEntry(bob, entry("y1", "2026-12-01", 100), created);
      await expectAppError(g.setTrackExpenses(alice.userId, false, created), 400);
    });
  });

  it("only shares the note when the user chose to", async () => {
    await g.addEntry(alice, entry("e1", "2026-12-01", 100, { note: "secret method", shareNote: false }), created);
    await g.addEntry(alice, entry("e2", "2026-12-01", 100, { note: "sold cookies" }), created);
    const list = await g.listEntries(alice.userId);
    expect(list.find((e) => e.id === "e1")?.note).toBeUndefined();
    expect(list.find((e) => e.id === "e2")?.note).toBe("sold cookies");
    expect(list[0]).not.toHaveProperty("shareNote");
  });

  it("publishes weeks on Sunday 09:00 UTC, idempotently, then archives", async () => {
    await g.join(bob, "invite-code-1", created);
    await g.addEntry(alice, entry("e1", "2026-12-01", 1000), created);
    await g.addEntry(bob, entry("e2", "2026-12-03", 2500), at("2026-12-03T12:00:00Z"));

    const before = await g.tick(at("2026-12-06T08:00:00Z"));
    expect(before.published).toBeNull();

    const sunday = await g.tick(at("2026-12-06T09:00:00Z"));
    expect(sunday.published?.weekId).toBe("2026-11-29");
    expect(sunday.published?.leaders).toEqual([bob]);
    expect(sunday.done).toBe(false);

    expect((await g.tick(at("2026-12-06T09:05:00Z"))).published).toBeNull();

    // Week is locked: no late entries or deletes for it.
    await expectAppError(g.addEntry(alice, entry("e3", "2026-12-05", 1), at("2026-12-06T10:00:00Z")), 400);
    await expectAppError(g.removeEntry(alice.userId, "e1", at("2026-12-06T10:00:00Z")), 400);

    // A missed cron run catches up both remaining weeks; the group then archives.
    const late = await g.tick(at("2026-12-27T09:00:00Z"));
    expect(late.published?.weekId).toBe("2026-12-20");
    expect(late.done).toBe(true);
    const { weeks, final } = await g.snapshots(alice.userId);
    expect(weeks.map((w) => w.weekId)).toEqual(["2026-12-20", "2026-12-13", "2026-12-06", "2026-11-29"]);
    expect(final?.final).toBe(true);
    expect(final?.cumulative[0]).toMatchObject({ username: "bob", totalCents: 2500 });
  });

  it("archives on the end date even before the last week is published", async () => {
    const r = await g.tick(at("2026-12-22T09:00:00Z")); // Tuesday after the end
    expect(r.done).toBe(false); // week of 12-20 publishes on 12-27
    await expectAppError(g.addEntry(alice, entry("e9", "2026-12-21", 1), at("2026-12-22T10:00:00Z")), 400);
    await expectAppError(g.join(eve, "invite-code-1", at("2026-12-22T10:00:00Z")), 400);
    expect((await g.tick(at("2026-12-27T09:00:00Z"))).done).toBe(true);
  });

  it("chat: members only, validated, rate limited, paginated", async () => {
    await expectAppError(g.postMessage(eve, "hi", "m0", created), 404);
    await expectAppError(g.postMessage(alice, "   ", "m0", created), 400);
    for (let i = 0; i < 10; i++) await g.postMessage(alice, `msg ${i}`, `m${i}`, created + i);
    await expectAppError(g.postMessage(alice, "one too many", "mx", created + 11), 429);
    const latest = await g.listMessages(alice.userId, null, 3);
    expect(latest.map((m) => m.text)).toEqual(["msg 7", "msg 8", "msg 9"]);
    const older = await g.listMessages(alice.userId, latest[0]!.sentAt, 3);
    expect(older.map((m) => m.text)).toEqual(["msg 4", "msg 5", "msg 6"]);
  });

  it("chat is read-only after the challenge is archived", async () => {
    await g.tick(at("2026-12-22T09:00:00Z"));
    await expectAppError(g.postMessage(alice, "gg", "m1", at("2026-12-22T10:00:00Z")), 400);
  });
});

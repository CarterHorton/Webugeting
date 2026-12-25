import { describe, expect, it } from "vitest";
import type { BudgetRules } from "../../shared/budget-group";
import { AppError } from "../../worker/src/errors";
import { GroupService } from "../../worker/src/services/group-service";
import { makeStore } from "./helpers";

const at = (iso: string) => Date.parse(iso);
const alice = { userId: "u-alice", username: "alice" };
const bob = { userId: "u-bob", username: "bob" };
const created = at("2026-12-01T12:00:00Z"); // Tuesday

async function expectAppError(p: Promise<unknown>, status: number, message?: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === status && (!message || e.message === message));
}

export const sharedRules: BudgetRules = { whatCounts: "non-essentials", categoryIds: [], mode: "shared", period: "month", amountCents: 30_000 };
export const personalRules: BudgetRules = { ...sharedRules, mode: "personal", amountCents: null };

export async function budgetGroup(rules: BudgetRules = sharedRules, ownerBudgetCents = 30_000, startDate = "2026-12-01") {
  const g = new GroupService((await makeStore()).store);
  await g.create({
    id: "g-budget",
    type: "budget",
    name: "No-Takeout December",
    description: "",
    startDate,
    endDate: "2026-12-29",
    inviteCode: "invite-budget",
    owner: alice,
    budget: { rules, ownerBudgetCents },
    now: created,
  });
  return g;
}

describe("creating a budget challenge", () => {
  it("stores the rules where members and invitees can read them", async () => {
    const g = await budgetGroup();
    expect((await g.summary(created)).budgetRules).toEqual(sharedRules);
    expect((await g.invitePreview("invite-budget", created)).budgetRules).toEqual(sharedRules);
    expect((await g.detail(alice.userId, created)).budgetView).toMatchObject({ budgets: { [alice.userId]: 30_000 } });
  });

  it("keeps the owner's own budget when everyone sets their own", async () => {
    const g = await budgetGroup(personalRules, 12_500);
    expect((await g.detail(alice.userId, created)).budgetView?.budgets).toEqual({ [alice.userId]: 12_500 });
  });

  it("refuses hustle earnings entries", async () => {
    const g = await budgetGroup();
    const earning = { id: "e-1", createdAt: created, amountCents: 2500, categoryId: "freelance", date: "2026-12-01", note: "" };
    await expectAppError(g.addEntry(alice, earning, created), 400, "No-Takeout December is a budget challenge: log spending on the Spending page");
  });

  it("leaves hustle challenges without budget rules", async () => {
    const g = new GroupService((await makeStore()).store);
    const s = await g.create({
      id: "g1", type: "hustle", name: "Winter Hustle", description: "", startDate: "2026-12-01", endDate: "2026-12-22",
      inviteCode: "invite-1", owner: alice, now: created,
    });
    expect(s.budgetRules).toBeUndefined();
    expect((await g.detail(alice.userId, created)).budgetView).toBeUndefined();
    void bob;
  });
});

describe("budgets when joining", () => {
  const beforeStart = at("2026-11-28T12:00:00Z");

  it("asks each member for their own budget when the group uses personal budgets", async () => {
    const g = await budgetGroup(personalRules, 12_500, "2026-12-01");
    await expectAppError(g.join(bob, "invite-budget", beforeStart), 400, "Set your budget to join");
    await expectAppError(g.join(bob, "invite-budget", beforeStart, 0), 400, "Budget: Amount must be greater than $0.00");
    await g.join(bob, "invite-budget", beforeStart, 8_000);
    expect((await g.detail(bob.userId, beforeStart)).budgetView?.budgets).toEqual({ [alice.userId]: 12_500, [bob.userId]: 8_000 });
  });

  it("asks through a friend's invite too", async () => {
    const g = await budgetGroup(personalRules, 12_500);
    await expectAppError(g.joinByFriendInvite(bob, alice.userId, beforeStart), 400, "Set your budget to join");
    await g.joinByFriendInvite(bob, alice.userId, beforeStart, 9_900);
    expect((await g.detail(bob.userId, beforeStart)).budgetView?.budgets[bob.userId]).toBe(9_900);
  });

  it("gives everyone the shared budget, whatever a joiner sends", async () => {
    const g = await budgetGroup(sharedRules, 30_000);
    await g.join(bob, "invite-budget", beforeStart, 1);
    expect((await g.detail(bob.userId, beforeStart)).budgetView?.budgets[bob.userId]).toBe(30_000);
  });

  it("lets members change their budget until the challenge starts, then locks it", async () => {
    const g = await budgetGroup(personalRules, 12_500);
    await g.join(bob, "invite-budget", beforeStart, 8_000);
    await g.setMyBudget(bob.userId, 7_000, beforeStart);
    expect((await g.detail(bob.userId, beforeStart)).budgetView?.budgets[bob.userId]).toBe(7_000);
    expect((await g.detail(bob.userId, created)).budgetView?.budgetsLocked).toBe(true);
    await expectAppError(g.setMyBudget(bob.userId, 90_000, created), 400, "Budgets are locked once the challenge starts");
  });

  it("locks a late joiner's budget as they join", async () => {
    const g = await budgetGroup(personalRules, 12_500);
    const late = at("2026-12-09T12:00:00Z");
    await g.join(bob, "invite-budget", late, 8_000);
    await expectAppError(g.setMyBudget(bob.userId, 90_000, late), 400, "Budgets are locked once the challenge starts");
  });

  it("refuses a personal budget in a shared-budget group", async () => {
    const g = await budgetGroup(sharedRules, 30_000);
    await expectAppError(g.setMyBudget(alice.userId, 1_000, beforeStart), 400, "This challenge has one budget for everyone");
  });
});

describe("changing the rules", () => {
  const beforeStart = at("2026-11-28T12:00:00Z");

  it("lets the owner change the shared budget and period until the start", async () => {
    const g = await budgetGroup(sharedRules, 30_000);
    expect((await g.updateBudgetRules(alice.userId, { amountCents: 25_000, period: "week" }, beforeStart)).budgetRules).toMatchObject({
      amountCents: 25_000,
      period: "week",
    });
    await expectAppError(g.updateBudgetRules(alice.userId, { amountCents: 99_000 }, created), 400, "Budgets are locked once the challenge starts");
  });

  it("lets only the owner change rules, and never the budget type", async () => {
    const g = await budgetGroup(sharedRules, 30_000);
    await g.join(bob, "invite-budget", beforeStart);
    await expectAppError(g.updateBudgetRules(bob.userId, { whatCounts: "everything" }, beforeStart), 403);
    await expectAppError(g.updateBudgetRules(alice.userId, { mode: "personal" }, beforeStart), 400, "The budget type can't change after creation");
  });

  it("lets the owner change what counts before any spending arrives", async () => {
    const g = await budgetGroup(sharedRules, 30_000);
    const s = await g.updateBudgetRules(alice.userId, { whatCounts: "custom", categoryIds: ["dining"] }, created);
    expect(s.budgetRules).toMatchObject({ whatCounts: "custom", categoryIds: ["dining"] });
    expect((await g.detail(alice.userId, created)).budgetView?.rulesLocked).toBe(false);
  });
});

describe("group subcategories", () => {
  it("lets only the owner add them, and shows them to members", async () => {
    const g = await budgetGroup();
    await g.join(bob, "invite-budget", created);
    await expectAppError(g.addBudgetSubcategory(bob.userId, { label: "Boba", parentId: "coffee" }, created), 403);
    expect(await g.addBudgetSubcategory(alice.userId, { label: "Boba", parentId: "coffee" }, created)).toEqual({ id: "g-boba", label: "Boba", parentId: "coffee" });
    expect(await g.addBudgetSubcategory(alice.userId, { label: "Gym", parentId: "healthcare", counts: true }, created)).toMatchObject({ counts: true });
    expect((await g.detail(bob.userId, created)).budgetView?.subcategories.map((s) => s.label)).toEqual(["Boba", "Gym"]);
  });

  it("has none in hustle challenges", async () => {
    const g = new GroupService((await makeStore()).store);
    await g.create({ id: "g1", type: "hustle", name: "Winter Hustle", description: "", startDate: "2026-12-01", endDate: "2026-12-22", inviteCode: "invite-1", owner: alice, now: created });
    await expectAppError(g.addBudgetSubcategory(alice.userId, { label: "Boba", parentId: "coffee" }, created), 400);
  });
});

describe("weekly budget snapshots", () => {
  // $70/week is $10/day; the challenge runs two weeks from Sunday Dec 6.
  const weekly: BudgetRules = { ...sharedRules, period: "week", amountCents: 7_000 };
  const midWeek = at("2026-12-09T12:00:00Z");
  const day = (date: string, cents: number) => ({ date, cents: cents ? { coffee: cents } : {}, logged: true, checkIn: false, shared: [] });

  async function twoWeeks() {
    const { store, raw } = await makeStore("snap");
    const g = new GroupService(store);
    await g.create({
      id: "g-budget", type: "budget", name: "No-Takeout Fortnight", description: "", startDate: "2026-12-06", endDate: "2026-12-20",
      inviteCode: "invite-budget", owner: alice, budget: { rules: weekly, ownerBudgetCents: 7_000 }, now: created,
    });
    await g.join(bob, "invite-budget", created);
    // Alice logs $5 every day of the first week. Bob logs $20 on Monday and nothing else.
    await g.receiveBudgetDays(alice.userId, ["06", "07", "08", "09"].map((d) => day(`2026-12-${d}`, 500)), midWeek);
    await g.receiveBudgetDays(alice.userId, ["10", "11", "12"].map((d) => day(`2026-12-${d}`, 500)), at("2026-12-12T12:00:00Z"));
    await g.receiveBudgetDays(bob.userId, [day("2026-12-07", 2_000)], midWeek);
    return { g, raw };
  }

  it("publishes Sunday 09:00 UTC counting only the spending entered, and only once", async () => {
    const { g } = await twoWeeks();
    expect((await g.tick(at("2026-12-13T08:59:00Z"))).budgetPublished).toBeNull();
    const sunday = await g.tick(at("2026-12-13T09:00:00Z"));
    expect(sunday.published).toBeNull();
    const snap = sunday.budgetPublished;
    expect(snap?.weekId).toBe("2026-12-06");
    // Alice: $35 of $70 (50% left). Bob: $20 on Monday; his six empty days count $0, so $20 (71% left).
    expect(snap?.weekly.map((r) => [r.rank, r.username, r.spentCents, r.budgetCents, Math.round(r.pctLeft), r.daysLogged])).toEqual([
      [1, "bob", 2_000, 7_000, 71, 1],
      [2, "alice", 3_500, 7_000, 50, 7],
    ]);
    expect(snap?.leaders).toEqual([bob]);
    expect((await g.tick(at("2026-12-13T09:05:00Z"))).budgetPublished).toBeNull();
    expect((await g.budgetSnapshots(bob.userId)).weeks.map((w) => w.weekId)).toEqual(["2026-12-06"]);
  });

  it("gives a member's standing for their profile from the latest board, and none before the first", async () => {
    const { g } = await twoWeeks();
    expect(await g.budgetStanding(bob.userId)).toBeNull();
    await g.tick(at("2026-12-13T09:00:00Z"));
    expect(await g.budgetStanding(bob.userId)).toEqual({
      groupId: "g-budget", name: "No-Takeout Fortnight", rank: 1, memberCount: 2, pctLeft: 500 / 7, weekEnd: "2026-12-12", final: false,
    });
    await g.tick(at("2026-12-20T09:00:00Z"));
    // Final: Alice $35 of $140 (75% left), behind Bob's $20.
    expect(await g.budgetStanding(alice.userId)).toMatchObject({ rank: 2, pctLeft: 75, weekEnd: "2026-12-19", final: true });
  });

  it("locks the published week: later spending for it is refused", async () => {
    const { g } = await twoWeeks();
    await g.tick(at("2026-12-13T09:00:00Z"));
    expect(await g.receiveBudgetDays(bob.userId, [day("2026-12-12", 100)], at("2026-12-13T10:00:00Z"))).toEqual({ stored: [] });
    expect(await g.receiveBudgetDays(bob.userId, [day("2026-12-13", 100)], at("2026-12-13T10:00:00Z"))).toEqual({ stored: ["2026-12-13"] });
  });

  it("catches up after missed runs and publishes final results when the challenge ends", async () => {
    const { g } = await twoWeeks();
    const end = await g.tick(at("2026-12-20T09:00:00Z"));
    expect(end.budgetPublished?.weekId).toBe("2026-12-13");
    expect(end.done).toBe(true);
    const { weeks, final } = await g.budgetSnapshots(alice.userId);
    expect(weeks.map((w) => w.weekId)).toEqual(["2026-12-13", "2026-12-06"]);
    // Nothing was entered in week two, so it adds $70 of budget and $0 spent: Bob $20 of $140, Alice $35.
    expect(final?.final).toBe(true);
    expect(final?.cumulative.map((r) => [r.username, r.spentCents, r.budgetCents])).toEqual([
      ["bob", 2_000, 14_000],
      ["alice", 3_500, 14_000],
    ]);
  });

  it("removes a deleted account from snapshots, re-ranks the rest, and deletes their days", async () => {
    const { g, raw } = await twoWeeks();
    await g.tick(at("2026-12-13T09:00:00Z"));
    await g.purgeUser(alice.userId);
    const [snap] = (await g.budgetSnapshots(bob.userId)).weeks;
    expect(snap?.weekly.map((r) => [r.rank, r.username])).toEqual([[1, "bob"]]);
    expect(snap?.leaders).toEqual([bob]); // the only one left, with 71% left
    expect([...raw.data.keys()].filter((k) => k.includes(alice.userId))).toEqual([]);
    expect((await g.detail(bob.userId, created)).budgetView?.budgets).toEqual({ [bob.userId]: 7_000 });
  });

  it("purges a deleted owner everywhere: boards re-ranked, feed, ownership, and no later pushes", async () => {
    const { store, raw } = await makeStore("purge");
    const g = new GroupService(store);
    await g.create({
      id: "g-budget", type: "budget", name: "No-Takeout Fortnight", description: "", startDate: "2026-12-06", endDate: "2026-12-20",
      inviteCode: "invite-budget", owner: alice, budget: { rules: weekly, ownerBudgetCents: 7_000 }, now: created,
    });
    const cara = { userId: "u-cara", username: "cara" };
    await g.join(bob, "invite-budget", created + 1);
    await g.join(cara, "invite-budget", created + 2);
    const week = ["06", "07", "08", "09", "10", "11", "12"].map((d) => `2026-12-${d}`);
    const sat = at("2026-12-12T12:00:00Z");
    const share = (id: string, date: string, amountCents: number) => ({ id, amountCents, categoryId: "coffee", date, note: `${id} note`, createdAt: sat });
    // Week one: Alice $5 a day ($35, 50% left), Cara $2 a day ($14, 80%), Bob $20 on Monday only ($20, 71%).
    await g.receiveBudgetDays(alice.userId, week.map((d) => (d === "2026-12-08" ? { ...day(d, 500), shared: [share("s-alice", d, 500)] } : day(d, 500))), sat);
    await g.receiveBudgetDays(cara.userId, week.map((d) => day(d, 200)), sat);
    await g.receiveBudgetDays(bob.userId, [{ ...day("2026-12-07", 2_000), shared: [share("s-bob", "2026-12-07", 2_000)] }], sat);
    // Week two: nobody enters anything, so everyone has 100% left. Final: Cara $14 of $140 (90%), Bob $20 (86%), Alice $35 (75%).
    await g.tick(at("2026-12-20T09:00:00Z"));
    const before = await g.budgetSnapshots(bob.userId);
    expect(before.weeks[1]?.weekly.map((r) => [r.rank, r.username])).toEqual([[1, "cara"], [2, "bob"], [3, "alice"]]);

    expect(await g.purgeUser(alice.userId)).toEqual({ empty: false, inviteCode: null });

    const { weeks, final } = await g.budgetSnapshots(bob.userId);
    const [weekTwo, weekOne] = weeks;
    expect(weekOne?.weekly.map((r) => [r.rank, r.username, r.spentCents])).toEqual([[1, "cara", 1_400], [2, "bob", 2_000]]);
    expect(weekOne?.cumulative.map((r) => [r.rank, r.username])).toEqual([[1, "cara"], [2, "bob"]]);
    expect(weekOne?.leaders).toEqual([cara]);
    // Neither spent anything in week two: tied at 100% left, so co-leaders.
    expect(weekTwo?.weekly.map((r) => [r.rank, r.username])).toEqual([[1, "bob"], [1, "cara"]]);
    expect(weekTwo?.leaders).toEqual([bob, cara]);
    expect(final?.cumulative.map((r) => [r.rank, r.username, r.spentCents, r.budgetCents])).toEqual([[1, "cara", 1_400, 14_000], [2, "bob", 2_000, 14_000]]);
    expect(final?.leaders).toEqual([bob, cara]); // week two decides the final week's leader

    const spending = await g.spending(cara.userId);
    expect(spending.feed.map((s) => s.id)).toEqual(["s-bob"]);
    expect(new Set(spending.days.map((d) => d.userId))).toEqual(new Set([bob.userId, cara.userId]));
    const detail = await g.detail(bob.userId, created);
    expect(detail.ownerId).toBe(bob.userId);
    expect(detail.members.map((m) => [m.username, m.role])).toEqual([["bob", "owner"], ["cara", "member"]]);
    expect([...raw.data.keys()].filter((k) => k.includes(alice.userId))).toEqual([]);

    // A sync that was already in flight can't put their spending back.
    await expectAppError(g.budgetPushTarget(alice.userId, sat), 404);
    await expectAppError(g.receiveBudgetDays(alice.userId, [day("2026-12-12", 100)], sat), 404);
    expect([...raw.data.keys()].filter((k) => k.includes(alice.userId))).toEqual([]);
  });

  it("leaves hustle groups' ticks alone", async () => {
    const h = new GroupService((await makeStore()).store);
    await h.create({ id: "g1", type: "hustle", name: "Winter Hustle", description: "", startDate: "2026-12-06", endDate: "2026-12-20", inviteCode: "invite-1", owner: alice, now: created });
    const t = await h.tick(at("2026-12-13T09:00:00Z"));
    expect(t.published?.weekId).toBe("2026-12-06");
    expect(t.budgetPublished).toBeNull();
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import type { BudgetRules } from "../../shared/budget-group";
import { AppError } from "../../worker/src/errors";
import { resendAfterSplitChange, syncSpendingDays, type BudgetSyncPorts } from "../../worker/src/services/budget-sync";
import { GroupService } from "../../worker/src/services/group-service";
import { UserService } from "../../worker/src/services/user-service";
import { makeStore, type MemoryStorage } from "./helpers";
import { UNSPLIT_KEY } from "../../shared/budget-group";
import { PRIVACY_ITEMS } from "../../shared/privacy";
import { liveBudgetBoards } from "../../web/src/lib/budget-board";

const at = (iso: string) => Date.parse(iso);
const alice = { userId: "u-alice", username: "alice" };
const bob = { userId: "u-bob", username: "bob" };
const created = at("2026-11-30T12:00:00Z");
const now = at("2026-12-09T12:00:00Z"); // Wednesday; the week of Nov 29 - Dec 5 is published

const nonEssentials: BudgetRules = { whatCounts: "non-essentials", categoryIds: [], mode: "shared", period: "month", amountCents: 30_000 };
const diningOnly: BudgetRules = { ...nonEssentials, whatCounts: "custom", categoryIds: ["dining"] };
const everything: BudgetRules = { ...nonEssentials, whatCounts: "everything" };

async function expectAppError(p: Promise<unknown>, status: number, message?: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === status && (!message || e.message === message));
}

/** Bob's UserService and a few groups, wired together the way the Worker wires the Durable Objects. */
async function world() {
  const user = new UserService((await makeStore("bob")).store);
  await user.create({ ...bob, email: "bob@example.com", passwordHash: "h", googleLinked: false, emailOptIn: false, now: created });
  const groups = new Map<string, { svc: GroupService; raw: MemoryStorage }>();

  async function group(id: string, type: "budget" | "hustle", rules: BudgetRules = nonEssentials) {
    const { store, raw } = await makeStore(id);
    const svc = new GroupService(store);
    await svc.create({
      id, type, name: id, description: "", startDate: "2026-12-01", endDate: "2026-12-29", inviteCode: `invite-${id}`, owner: alice,
      ...(type === "budget" ? { budget: { rules, ownerBudgetCents: 30_000 } } : {}), now: created,
    });
    await svc.join(bob, `invite-${id}`, created);
    await user.addGroup({ id, name: id, type });
    groups.set(id, { svc, raw });
    return svc;
  }

  const ports = (at = now): BudgetSyncPorts => ({
    budgetGroupIds: async () => (await user.listGroups()).filter((g) => g.type === "budget").map((g) => g.id),
    target: (id) => (groups.get(id) as { svc: GroupService }).svc.budgetPushTarget(bob.userId, at),
    ledger: (range) => user.spending.ledger(range),
    push: async (id, days) => void (await (groups.get(id) as { svc: GroupService }).svc.receiveBudgetDays(bob.userId, days, at)),
    splitByCategory: async () => (await user.getMe()).privacy.showSpendingTotals.members,
    hideSplit: (id) => (groups.get(id) as { svc: GroupService }).svc.hideBudgetSplit(bob.userId),
  });

  let n = 0;
  async function log(raw: Record<string, unknown>, at = now) {
    const e = await user.spending.addEntry({ note: "", ...raw }, `entry-${String(++n).padStart(4, "0")}`, at);
    await syncSpendingDays(ports(at), [e.date]);
    return e;
  }

  /** Everything a group has stored, decrypted, as one string. */
  async function everythingIn(id: string) {
    const { svc } = groups.get(id) as { svc: GroupService };
    return JSON.stringify(await svc.spending(alice.userId)) + JSON.stringify(await svc.detail(alice.userId, now));
  }

  return { user, group, ports, log, everythingIn };
}

describe("sending spending to budget challenges", () => {
  let w: Awaited<ReturnType<typeof world>>;
  beforeEach(async () => {
    w = await world();
  });

  it("counts every spending entry in every active budget challenge, by what each one counts", async () => {
    const a = await w.group("g-nonessential", "budget");
    const b = await w.group("g-dining-only", "budget", diningOnly);
    const h = await w.group("g-hustle-0001", "hustle");
    await w.log({ amountCents: 500, categoryId: "coffee", date: "2026-12-09" });
    await w.log({ amountCents: 1_000, categoryId: "dining", date: "2026-12-09" });
    await w.log({ amountCents: 5_000, categoryId: "groceries", date: "2026-12-09" });

    expect((await a.spending(alice.userId)).days).toEqual([
      { userId: bob.userId, date: "2026-12-09", cents: { coffee: 500, dining: 1_000 }, logged: true, checkIn: false },
    ]);
    expect((await b.spending(alice.userId)).days).toEqual([
      { userId: bob.userId, date: "2026-12-09", cents: { dining: 1_000 }, logged: true, checkIn: false },
    ]);
    await expectAppError(h.spending(alice.userId), 400);
  });

  it("puts only shared entries in the feed; 'share this' doesn't change what counts", async () => {
    const a = await w.group("g-nonessential", "budget");
    await w.log({ amountCents: 650, categoryId: "coffee", date: "2026-12-09", note: "boba run", shared: true });
    await w.log({ amountCents: 2_000, categoryId: "shopping", date: "2026-12-09", note: "secret gift" });
    const data = await a.spending(alice.userId);
    expect(data.days[0]?.cents).toEqual({ coffee: 650, shopping: 2_000 });
    expect(data.feed).toEqual([
      { id: "entry-0001", userId: bob.userId, username: "bob", amountCents: 650, categoryId: "coffee", date: "2026-12-09", note: "boba run", createdAt: now },
    ]);
  });

  it("never sends essentials, income, personal subcategory names or unshared notes to a group", async () => {
    await w.group("g-nonessential", "budget");
    await w.user.spending.addSubcategory({ label: "Gymnastics", parentId: "hobbies" });
    await w.log({ amountCents: 4_321, categoryId: "groceries", date: "2026-12-09", note: "weekly shop", shared: true });
    await w.log({ amountCents: 1_234, categoryId: "hobbies", subcategoryId: "p-gymnastics", date: "2026-12-09", note: "private lesson" });
    await w.user.addEntry({ id: "income-0001", kind: "income", amountCents: 250_000, categoryId: "income", date: "2026-12-09", note: "paycheck", shareNote: false, groupIds: [], createdAt: now });
    await syncSpendingDays(w.ports(), ["2026-12-09"]);

    const seen = await w.everythingIn("g-nonessential");
    expect(seen).toContain("1234"); // the hobby counts...
    for (const word of ["4321", "groceries", "weekly shop", "Gymnastics", "p-gymnastics", "private lesson", "250000", "paycheck"]) {
      expect(seen).not.toContain(word); // ...nothing else leaves Bob
    }
  });

  it("sends essentials to a group that counts everything", async () => {
    const e = await w.group("g-everything1", "budget", everything);
    await w.log({ amountCents: 4_321, categoryId: "groceries", date: "2026-12-09" });
    expect((await e.spending(alice.userId)).days[0]?.cents).toEqual({ groceries: 4_321 });
  });

  it("uses the group's subcategory setting, only in that group", async () => {
    const a = await w.group("g-nonessential", "budget");
    const b = await w.group("g-dining-only", "budget", diningOnly);
    await a.addBudgetSubcategory(alice.userId, { label: "Gym", parentId: "healthcare", counts: true }, created);
    await w.log({ amountCents: 4_000, categoryId: "healthcare", groupSubcategory: { groupId: "g-nonessential", id: "g-gym" }, date: "2026-12-09", shared: true });
    expect((await a.spending(alice.userId)).days[0]?.cents).toEqual({ "g-gym": 4_000 });
    expect((await a.spending(alice.userId)).feed[0]).toMatchObject({ categoryId: "healthcare", subcategoryId: "g-gym" });
    expect((await b.spending(alice.userId)).days[0]?.cents).toEqual({});
  });

  it("counts recurring entries without logging the day, and follows check-ins and deletions", async () => {
    const a = await w.group("g-nonessential", "budget");
    await w.user.spending.addRule({ amountCents: 1_599, categoryId: "subscriptions", note: "", schedule: { every: "month", day: 9 } }, "rule-stream-01", now);
    await syncSpendingDays(w.ports(), ["2026-12-09"]);
    expect((await a.spending(alice.userId)).days).toEqual([
      { userId: bob.userId, date: "2026-12-09", cents: { subscriptions: 1_599 }, logged: false, checkIn: false },
    ]);

    await w.user.spending.checkIn("2026-12-08", now);
    const coffee = await w.log({ amountCents: 300, categoryId: "coffee", date: "2026-12-08" });
    await syncSpendingDays(w.ports(), ["2026-12-08"]);
    expect((await a.spending(alice.userId)).days.find((d) => d.date === "2026-12-08")).toMatchObject({ cents: { coffee: 300 }, logged: true, checkIn: true });

    await w.user.spending.deleteEntry(coffee.date, coffee.id, now);
    await w.user.spending.removeCheckIn("2026-12-08", now);
    await syncSpendingDays(w.ports(), ["2026-12-08"]);
    expect((await a.spending(alice.userId)).days.map((d) => d.date)).toEqual(["2026-12-09"]);
  });

  it("locks what counts and subcategory overrides at the group's first spending; later subcategories inherit", async () => {
    const a = await w.group("g-nonessential", "budget");
    await w.user.spending.checkIn("2026-12-09", now); // a check-in alone isn't sent until synced
    expect((await a.detail(alice.userId, now)).budgetView?.rulesLocked).toBe(false);
    await w.log({ amountCents: 300, categoryId: "coffee", date: "2026-12-09" });
    expect((await a.detail(alice.userId, now)).budgetView?.rulesLocked).toBe(true);

    await expectAppError(a.updateBudgetRules(alice.userId, { whatCounts: "everything" }, now), 400, "What counts is locked once spending has been logged");
    await expectAppError(a.addBudgetSubcategory(alice.userId, { label: "Gym", parentId: "healthcare", counts: true }, now), 400);
    expect(await a.addBudgetSubcategory(alice.userId, { label: "Boba", parentId: "coffee" }, now)).toEqual({ id: "g-boba", label: "Boba", parentId: "coffee" });
  });

  it("refuses spending for weeks already published, before the start, or before the member joined", async () => {
    const a = await w.group("g-nonessential", "budget");
    const target = await a.budgetPushTarget(bob.userId, now);
    const day = (date: string) => ({ date, cents: { coffee: 100 }, logged: true, checkIn: false, shared: [] });
    expect(await a.receiveBudgetDays(bob.userId, [day("2026-12-05"), day("2026-11-30"), day("2026-12-09"), day("2026-12-12")], now)).toEqual({
      stored: ["2026-12-09"],
    });
    expect(target).toMatchObject({ startDate: "2026-12-01", endDate: "2026-12-29", joinDate: "2026-11-30" });
  });

  it("takes spending in a published week into the ledger without changing the challenge", async () => {
    const a = await w.group("g-nonessential", "budget");
    await w.log({ amountCents: 300, categoryId: "coffee", date: "2026-12-03" }, at("2026-12-03T12:00:00Z")); // week published Dec 6
    const before = await a.spending(alice.userId);
    const late = await w.log({ amountCents: 9_900, categoryId: "dining", date: "2026-12-04" });
    expect(late.date).toBe("2026-12-04");
    expect(await a.spending(alice.userId)).toEqual(before);
  });

  it("re-checks what arrives: a group never stores spending it doesn't count", async () => {
    const a = await w.group("g-nonessential", "budget");
    const essential = { date: "2026-12-09", cents: { groceries: 100 }, logged: true, checkIn: false, shared: [] };
    await expectAppError(a.receiveBudgetDays(bob.userId, [essential], now), 400, "Spending in a category this challenge doesn't count");
  });

  it("sends a late joiner's spending from the day they joined", async () => {
    const user = w.user;
    await user.spending.addEntry({ amountCents: 800, categoryId: "dining", date: "2026-12-09", note: "" }, "entry-early1", now);
    const late = await w.group("g-nonessential", "budget");
    await syncSpendingDays(w.ports(), ["2026-12-09", "2026-12-10"], ["g-nonessential"]);
    expect((await late.spending(alice.userId)).days).toMatchObject([{ date: "2026-12-09", cents: { dining: 800 } }]);
  });
});

describe("spending totals per category and the group audience (§9)", () => {
  let w: Awaited<ReturnType<typeof world>>;
  beforeEach(async () => {
    w = await world();
  });
  const hideSplit = () => w.user.updateProfile({ privacy: { showSpendingTotals: { members: false } } });
  const showSplit = () => w.user.updateProfile({ privacy: { showSpendingTotals: { members: true } } });

  it("sends a group only the counting total when the member hides the split", async () => {
    const a = await w.group("g-nonessential", "budget");
    await hideSplit();
    await w.log({ amountCents: 500, categoryId: "coffee", date: "2026-12-09" });
    await w.log({ amountCents: 1_000, categoryId: "dining", date: "2026-12-09" });
    expect((await a.spending(alice.userId)).days).toEqual([
      { userId: bob.userId, date: "2026-12-09", cents: { [UNSPLIT_KEY]: 1_500 }, logged: true, checkIn: false },
    ]);
    const seen = await w.everythingIn("g-nonessential");
    for (const word of ["coffee", "dining"]) expect(seen).not.toContain(word);
  });

  it("removes the split a group already has when hidden, even in published weeks, and resends open days when shown again", async () => {
    const a = await w.group("g-nonessential", "budget");
    await w.log({ amountCents: 700, categoryId: "shopping", date: "2026-12-03" }, at("2026-12-03T12:00:00Z")); // week published Dec 6
    await w.log({ amountCents: 300, categoryId: "coffee", date: "2026-12-09" });

    await hideSplit();
    await resendAfterSplitChange(w.ports(), now);
    expect((await a.spending(alice.userId)).days.map((d) => [d.date, d.cents])).toEqual([
      ["2026-12-03", { [UNSPLIT_KEY]: 700 }],
      ["2026-12-09", { [UNSPLIT_KEY]: 300 }],
    ]);

    await showSplit();
    await resendAfterSplitChange(w.ports(), now);
    expect((await a.spending(alice.userId)).days.map((d) => [d.date, d.cents])).toEqual([
      ["2026-12-03", { [UNSPLIT_KEY]: 700 }], // published: stays as it was
      ["2026-12-09", { coffee: 300 }],
    ]);
  });

  it("can't hide the always-visible minimum: fellow members still see the budget, $ spent and % used", async () => {
    const a = await w.group("g-nonessential", "budget");
    await w.user.updateProfile({
      privacy: Object.fromEntries(PRIVACY_ITEMS.map((k) => [k, { members: false, friends: false, public: false }])),
    });
    await w.log({ amountCents: 2_500, categoryId: "shopping", date: "2026-12-09" });
    const detail = await a.detail(alice.userId, now);
    expect(detail.budgetView?.budgets[bob.userId]).toBe(30_000);
    const board = liveBudgetBoards(detail, await a.spending(alice.userId), "2026-12-09");
    const row = board?.week.find((r) => r.userId === bob.userId);
    // Week of Dec 6: Dec 6-8 unlogged (the $9.86 allowance each), Dec 9 $25.00 => $54.57 of $39.43.
    expect(row).toMatchObject({ budgetCents: 3_943, spentCents: 5_457 });
    expect(Math.round(row?.pctLeft ?? 0)).toBe(-38);
  });
});

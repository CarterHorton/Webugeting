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

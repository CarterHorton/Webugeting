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

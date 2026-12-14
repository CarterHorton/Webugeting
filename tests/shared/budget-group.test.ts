import { describe, expect, it } from "vitest";
import { rankBudgetBoard } from "../../shared/budget";
import {
  UNSPLIT_KEY,
  validateGroupSpendingDay,
  budgetMembers,
  budgetRulesSentence,
  countingIds,
  subcategoryCounts,
  validateBudgetRules,
  validateGroupSubcategory,
  type BudgetRules,
  type GroupSubcategory,
} from "../../shared/budget-group";
import { validateSpendingDetails } from "../../shared/spending";
import { NON_ESSENTIAL_IDS } from "../../shared/spending-categories";
import { validateGroupInput } from "../../shared/validation";

const base = { type: "budget", name: "No-Takeout Month", startDate: "2026-12-08", duration: { amount: 4, unit: "weeks" } };
const nonEssentials300 = { whatCounts: "non-essentials", mode: "shared", period: "month", amountCents: 30_000 };

describe("budget challenge rules at creation", () => {
  it("creates a budget challenge with a shared budget for non-essentials", () => {
    expect(validateGroupInput({ ...base, budget: nonEssentials300 }, "2026-12-08")).toEqual({
      ok: true,
      value: {
        type: "budget",
        name: "No-Takeout Month",
        description: "",
        startDate: "2026-12-08",
        endDate: "2027-01-05",
        trackExpenses: false,
        budget: {
          rules: { whatCounts: "non-essentials", categoryIds: [], mode: "shared", period: "month", amountCents: 30_000 },
          ownerBudgetCents: 30_000,
        },
      },
    });
  });

  it("needs budget rules for a budget challenge, and ignores them for a hustle challenge", () => {
    expect(validateGroupInput(base, "2026-12-08")).toEqual({ ok: false, error: "Choose what counts and the budget" });
    const hustle = validateGroupInput({ ...base, type: "hustle", budget: nonEssentials300 }, "2026-12-08");
    expect(hustle.ok && hustle.value.budget).toBeUndefined();
  });

  it("keeps the owner's own amount out of the rules when everyone sets their own budget", () => {
    expect(validateBudgetRules({ ...nonEssentials300, mode: "personal", amountCents: 12_500 })).toEqual({
      ok: true,
      value: {
        rules: { whatCounts: "non-essentials", categoryIds: [], mode: "personal", period: "month", amountCents: null },
        ownerBudgetCents: 12_500,
      },
    });
  });

  it("needs at least one known base category for a custom list, and drops duplicates", () => {
    const custom = { ...nonEssentials300, whatCounts: "custom" };
    expect(validateBudgetRules({ ...custom, categoryIds: [] })).toEqual({ ok: false, error: "Tick at least one category that counts" });
    expect(validateBudgetRules({ ...custom, categoryIds: ["dining", "boba"] })).toEqual({ ok: false, error: "Unknown category" });
    const r = validateBudgetRules({ ...custom, categoryIds: ["dining", "coffee", "dining"] });
    expect(r.ok && r.value.rules.categoryIds).toEqual(["dining", "coffee"]);
  });

  it("refuses unknown choices and amounts outside the entry limits", () => {
    expect(validateBudgetRules({ ...nonEssentials300, whatCounts: "fun" }).ok).toBe(false);
    expect(validateBudgetRules({ ...nonEssentials300, mode: "each" }).ok).toBe(false);
    expect(validateBudgetRules({ ...nonEssentials300, period: "year" }).ok).toBe(false);
    expect(validateBudgetRules({ ...nonEssentials300, amountCents: 0 })).toEqual({ ok: false, error: "Budget: Amount must be greater than $0.00" });
    expect(validateBudgetRules({ ...nonEssentials300, amountCents: 100_000_001 }).ok).toBe(false);
  });
});

describe("what counts", () => {
  it("is the non-essentials, everything, or the custom list", () => {
    const rules = (whatCounts: string, categoryIds: string[] = []) => {
      const r = validateBudgetRules({ ...nonEssentials300, whatCounts, categoryIds });
      if (!r.ok) throw new Error(r.error);
      return r.value.rules;
    };
    expect(countingIds(rules("non-essentials"))).toEqual(NON_ESSENTIAL_IDS);
    expect(countingIds(rules("everything"))).toHaveLength(18);
    expect(countingIds(rules("custom", ["coffee", "dining"]))).toEqual(["coffee", "dining"]);
  });
});

describe("the review sentence", () => {
  const sentence = (raw: Record<string, unknown>) => {
    const r = validateBudgetRules({ ...nonEssentials300, ...raw });
    if (!r.ok) throw new Error(r.error);
    return budgetRulesSentence(r.value.rules);
  };

  it("says who gets how much, for what, and how it ranks", () => {
    expect(sentence({})).toBe("Everyone gets $300/month for non-essentials; ranked by % left.");
    expect(sentence({ whatCounts: "everything", period: "week", amountCents: 12_550 })).toBe(
      "Everyone gets $125.50/week for all spending; ranked by % left.",
    );
    expect(sentence({ whatCounts: "custom", categoryIds: ["dining", "coffee"], period: "challenge" })).toBe(
      "Everyone gets $300 for the whole challenge for Dining & takeout and Coffee & snacks; ranked by % left.",
    );
    expect(sentence({ mode: "personal", whatCounts: "custom", categoryIds: ["dining", "coffee", "shopping"] })).toBe(
      "Everyone sets their own monthly budget for Dining & takeout, Coffee & snacks and Shopping; ranked by % left.",
    );
  });
});

describe("group subcategories", () => {
  const rules: BudgetRules = { whatCounts: "non-essentials", categoryIds: [], mode: "shared", period: "month", amountCents: 30_000 };
  const open = { rulesLocked: false };
  const locked = { rulesLocked: true };
  const add = (raw: Record<string, unknown>, existing: GroupSubcategory[] = [], locks = open) => validateGroupSubcategory(raw, existing, rules, locks);

  it("inherits its parent's setting unless told otherwise", () => {
    const boba = add({ label: "Boba", parentId: "coffee" });
    expect(boba).toEqual({ ok: true, value: { id: "g-boba", label: "Boba", parentId: "coffee" } });
    if (!boba.ok) return;
    expect(subcategoryCounts(boba.value, rules)).toBe(true);
    const gym = add({ label: "Gym", parentId: "healthcare" });
    expect(gym.ok && subcategoryCounts(gym.value, rules)).toBe(false);
  });

  it("may count differently from its parent only before the first spending", () => {
    const gym = add({ label: "Gym", parentId: "healthcare", counts: true });
    expect(gym).toEqual({ ok: true, value: { id: "g-gym", label: "Gym", parentId: "healthcare", counts: true } });
    expect(gym.ok && subcategoryCounts(gym.value, rules)).toBe(true);
    expect(add({ label: "Gym", parentId: "healthcare", counts: true }, [], locked)).toEqual({
      ok: false,
      error: "A subcategory can only count differently from its category before any spending is logged",
    });
    // Afterwards new subcategories still work; they take the parent's setting.
    const later = add({ label: "Pharmacy", parentId: "healthcare", counts: false }, [], locked);
    expect(later).toEqual({ ok: true, value: { id: "g-pharmacy", label: "Pharmacy", parentId: "healthcare" } });
  });

  it("needs a known parent and a fresh name, up to 30 per group", () => {
    expect(add({ label: "Boba", parentId: "tea" })).toEqual({ ok: false, error: "Unknown category" });
    const boba = { id: "g-boba", label: "Boba", parentId: "coffee" } as const;
    expect(add({ label: "boba", parentId: "dining" }, [boba])).toEqual({ ok: false, error: "That subcategory already exists" });
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `g-s${i}`, label: `S${i}`, parentId: "coffee" as const }));
    expect(add({ label: "One more", parentId: "coffee" }, many)).toEqual({ ok: false, error: "A challenge can have at most 30 subcategories" });
  });
});

describe("logging with a group subcategory", () => {
  it("stores the base category and remembers which group's subcategory was picked", () => {
    const v = validateSpendingDetails({ amountCents: 650, categoryId: "coffee", groupSubcategory: { groupId: "g-budget-0001", id: "g-boba" } }, []);
    expect(v).toEqual({
      ok: true,
      value: { amountCents: 650, categoryId: "coffee", note: "", shared: false, groupSubcategory: { groupId: "g-budget-0001", id: "g-boba" } },
    });
  });

  it("takes one subcategory at most, with well-formed ids", () => {
    const personal = [{ id: "p-gym", label: "Gym", parentId: "healthcare" as const }];
    const both = { amountCents: 650, categoryId: "healthcare", subcategoryId: "p-gym", groupSubcategory: { groupId: "g-budget-0001", id: "g-gym" } };
    expect(validateSpendingDetails(both, personal)).toEqual({ ok: false, error: "Choose one subcategory" });
    expect(validateSpendingDetails({ amountCents: 650, categoryId: "coffee", groupSubcategory: { groupId: "x", id: "boba" } }, []).ok).toBe(false);
  });
});

describe("budget members from a group's stored days", () => {
  // $70/week is $10/day over a two-week challenge; Bob joined on Tuesday the 8th.
  const window = { startDate: "2026-12-06", endDate: "2026-12-20" };
  const members = [
    { userId: "u1", username: "alice", joinedAt: Date.parse("2026-12-01T10:00:00Z") },
    { userId: "u2", username: "bob", joinedAt: Date.parse("2026-12-08T18:00:00Z") },
  ];
  const days: { userId: string; date: string; cents: Record<string, number>; logged: boolean; checkIn: boolean }[] = [
    { userId: "u1", date: "2026-12-06", cents: { coffee: 300, dining: 200 }, logged: true, checkIn: false },
    { userId: "u1", date: "2026-12-07", cents: {}, logged: false, checkIn: true },
    { userId: "u2", date: "2026-12-08", cents: { "g-boba": 2_000 }, logged: true, checkIn: false },
  ];

  it("turns budgets and days into a live board", () => {
    const ms = budgetMembers(members, { u1: 7_000, u2: 7_000 }, "week", window, days);
    const rows = rankBudgetBoard(ms, { start: "2026-12-06", end: "2026-12-12" }, "2026-12-08");
    // Alice: $30 budget so far, $5 spent (today counts at its actual $0). Bob: two days before joining at $10, then $20.
    expect(rows.map((r) => [r.rank, r.username, r.budgetCents, r.spentCents, Math.round(r.pctLeft), r.daysLogged, r.noSpendDays])).toEqual([
      [1, "alice", 3_000, 500, 83, 2, 1],
      [2, "bob", 3_000, 4_000, -33, 1, 0],
    ]);
  });

  it("leaves out anyone without a budget", () => {
    expect(budgetMembers(members, { u1: 7_000 }, "week", window, days).map((m) => m.username)).toEqual(["alice"]);
  });
});

describe("a day sent without the split by category", () => {
  const rules = { whatCounts: "non-essentials" as const, categoryIds: [] };
  const day = (cents: Record<string, number>) => ({ date: "2026-12-09", cents, logged: true, checkIn: false, shared: [] });

  it("is accepted as one counting total", () => {
    expect(validateGroupSpendingDay(day({ [UNSPLIT_KEY]: 1_500 }), rules, [])).toEqual({ ok: true, value: day({ [UNSPLIT_KEY]: 1_500 }) });
  });

  it("can't be mixed with per-category totals", () => {
    expect(validateGroupSpendingDay(day({ [UNSPLIT_KEY]: 1_500, coffee: 100 }), rules, []).ok).toBe(false);
  });
});

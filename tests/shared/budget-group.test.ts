import { describe, expect, it } from "vitest";
import { budgetRulesSentence, countingIds, validateBudgetRules } from "../../shared/budget-group";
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

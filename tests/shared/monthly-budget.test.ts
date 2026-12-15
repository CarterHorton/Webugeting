import { describe, expect, it } from "vitest";
import { monthlyBudgetPace, validateMonthlyBudget } from "../../shared/monthly-budget";

describe("validateMonthlyBudget", () => {
  it("takes whole cents, or null to clear it", () => {
    expect(validateMonthlyBudget({ amountCents: 120_000 })).toEqual({ ok: true, value: 120_000 });
    expect(validateMonthlyBudget({ amountCents: null })).toEqual({ ok: true, value: null });
  });

  it("refuses zero, negatives, fractions and junk", () => {
    for (const amountCents of [0, -5, 1.5, "100", undefined]) expect(validateMonthlyBudget({ amountCents }).ok).toBe(false);
    expect(validateMonthlyBudget(null).ok).toBe(false);
  });
});

describe("monthlyBudgetPace", () => {
  // December has 31 days; the 16th is the 16th day, so 16/31 of the month has started.
  const december = { startDate: "2026-12-01", endDate: "2027-01-01" };

  it("counts what's left and the days left, today included", () => {
    const p = monthlyBudgetPace({ budgetCents: 120_000, spentCents: 60_000, today: "2026-12-16", month: december });
    expect(p).toEqual({ leftCents: 60_000, daysLeft: 16, status: "on pace", usedFraction: 0.5 });
  });

  it("is over pace once spending runs ahead of the month", () => {
    expect(monthlyBudgetPace({ budgetCents: 31_000, spentCents: 20_000, today: "2026-12-10", month: december }).status).toBe("over pace");
    expect(monthlyBudgetPace({ budgetCents: 31_000, spentCents: 10_000, today: "2026-12-10", month: december }).status).toBe("on pace");
  });

  it("is over budget past the amount, with a negative amount left", () => {
    const p = monthlyBudgetPace({ budgetCents: 10_000, spentCents: 12_500, today: "2026-12-31", month: december });
    expect(p).toMatchObject({ leftCents: -2_500, daysLeft: 1, status: "over budget", usedFraction: 1 });
  });
});

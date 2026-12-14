import { describe, expect, it } from "vitest";
import { hustleEntries, INCOME_CATEGORY_ID, savingsRate, validateIncomeInput } from "../../shared/income";
import type { PrivateEntry } from "../../shared/types";

const now = Date.parse("2026-12-14T12:00:00Z");

describe("job / other income", () => {
  it("is validated like earnings but is always private", () => {
    expect(validateIncomeInput({ amountCents: 250_000, date: "2026-12-14", note: " paycheck " }, now)).toEqual({
      ok: true,
      value: { amountCents: 250_000, date: "2026-12-14", note: "paycheck" },
    });
    expect(validateIncomeInput({ amountCents: 0, date: "2026-12-14" }, now).ok).toBe(false);
    expect(validateIncomeInput({ amountCents: 1, date: "2026-12-12" }, now).ok).toBe(false);
  });

  it("can never be shared with a group", () => {
    expect(validateIncomeInput({ amountCents: 100, date: "2026-12-14", groupIds: ["g1"] }, now)).toEqual({
      ok: false,
      error: "Job / other income is private and can't count toward a challenge",
    });
  });

  it("is left out of everything about hustles", () => {
    const base = { note: "", shareNote: false, groupIds: [], createdAt: 0, date: "2026-12-14" };
    const hustle: PrivateEntry = { ...base, id: "h", amountCents: 500, categoryId: "delivery" };
    const job: PrivateEntry = { ...base, id: "j", amountCents: 90_000, categoryId: INCOME_CATEGORY_ID, kind: "income" };
    expect(hustleEntries([hustle, job])).toEqual([hustle]);
  });
});

describe("savings rate", () => {
  it("is (income - spending) / income, and can go negative", () => {
    expect(savingsRate(200_000, 150_000)).toBe(0.25);
    expect(savingsRate(100_000, 120_000)).toBe(-0.2);
  });

  it("has no value without income", () => {
    expect(savingsRate(0, 5_000)).toBeNull();
    expect(savingsRate(0, 0)).toBeNull();
  });
});

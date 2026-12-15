import { describe, expect, it } from "vitest";
import {
  SPENDING_CATEGORIES,
  countsAsEssential,
  spendingCategoryLabel,
  validateEssentialOverride,
  validatePersonalSubcategory,
  type PersonalSubcategory,
} from "../../shared/spending-categories";
import { noSpendStreak, spendingByDay, validateSpendingInput } from "../../shared/spending";

describe("spending categories", () => {
  it("has the fixed base categories, essential first", () => {
    expect(SPENDING_CATEGORIES.filter((c) => c.essential).map((c) => c.id)).toEqual([
      "housing", "utilities", "insurance", "groceries", "transportation", "healthcare", "debt", "childcare",
    ]);
    expect(SPENDING_CATEGORIES.filter((c) => !c.essential).map((c) => c.id)).toEqual([
      "dining", "coffee", "shopping", "entertainment", "subscriptions", "hobbies", "travel", "gifts", "personal_care", "other",
    ]);
    expect(spendingCategoryLabel("dining")).toBe("Dining & takeout");
  });

  it("lets a user treat a category differently in their own views only", () => {
    expect(countsAsEssential("healthcare")).toBe(true);
    expect(countsAsEssential("healthcare", { healthcare: false })).toBe(false);
    expect(countsAsEssential("coffee", { healthcare: false })).toBe(false);
  });

  it("keeps only real differences in the override and refuses unknown categories", () => {
    expect(validateEssentialOverride({ healthcare: false, dining: false })).toEqual({ ok: true, value: { healthcare: false } });
    expect(validateEssentialOverride({ boba: true }).ok).toBe(false);
    expect(validateEssentialOverride({ dining: "yes" }).ok).toBe(false);
  });
});

describe("personal subcategories", () => {
  it("live under a base category", () => {
    expect(validatePersonalSubcategory({ label: " Gym ", parentId: "healthcare" }, [])).toEqual({
      ok: true,
      value: { id: "p-gym", label: "Gym", parentId: "healthcare" },
    });
    expect(validatePersonalSubcategory({ label: "Gym", parentId: "boba" }, []).ok).toBe(false);
    expect(validatePersonalSubcategory({ label: "x", parentId: "coffee" }, []).ok).toBe(false);
  });

  it("are unique and capped at 30 per user", () => {
    const gym: PersonalSubcategory = { id: "p-gym", label: "Gym", parentId: "healthcare" };
    expect(validatePersonalSubcategory({ label: "GYM", parentId: "hobbies" }, [gym]).ok).toBe(false);
    const thirty = Array.from({ length: 30 }, (_, i) => ({ id: `p-s${i}`, label: `S${i}`, parentId: "coffee" as const }));
    expect(validatePersonalSubcategory({ label: "Boba", parentId: "coffee" }, thirty)).toEqual({
      ok: false,
      error: "You can have at most 30 personal subcategories",
    });
  });
});

describe("spending entries", () => {
  const now = Date.parse("2026-12-14T12:00:00Z"); // a Monday
  const gym: PersonalSubcategory = { id: "p-gym", label: "Gym", parentId: "healthcare" };

  it("accepts an entry with the earnings ledger's limits, unshared by default", () => {
    expect(validateSpendingInput({ amountCents: 450, date: "2026-12-14", categoryId: "coffee" }, now, [])).toEqual({
      ok: true,
      value: { amountCents: 450, date: "2026-12-14", categoryId: "coffee", note: "", shared: false },
    });
    expect(validateSpendingInput({ amountCents: 0, date: "2026-12-14", categoryId: "coffee" }, now, []).ok).toBe(false);
    expect(validateSpendingInput({ amountCents: 100_000_001, date: "2026-12-14", categoryId: "coffee" }, now, []).ok).toBe(false);
    expect(validateSpendingInput({ amountCents: 450, date: "2026-12-14", categoryId: "freelance" }, now, []).ok).toBe(false);
  });

  it("takes dates from 90 days back to one day ahead, published weeks included", () => {
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-15", categoryId: "other" }, now, []).ok).toBe(true);
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-16", categoryId: "other" }, now, []).ok).toBe(false);
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-12", categoryId: "other" }, now, []).ok).toBe(true);
    expect(validateSpendingInput({ amountCents: 1, date: "2026-09-15", categoryId: "other" }, now, []).ok).toBe(true);
    expect(validateSpendingInput({ amountCents: 1, date: "2026-09-14", categoryId: "other" }, now, [])).toEqual({
      ok: false,
      error: "Entries can be dated at most 90 days back",
    });
  });

  it("takes a personal subcategory only under its own parent", () => {
    const v = validateSpendingInput({ amountCents: 3000, date: "2026-12-14", categoryId: "healthcare", subcategoryId: "p-gym", note: " Dec ", shared: true }, now, [gym]);
    expect(v).toEqual({ ok: true, value: { amountCents: 3000, date: "2026-12-14", categoryId: "healthcare", subcategoryId: "p-gym", note: "Dec", shared: true } });
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-14", categoryId: "hobbies", subcategoryId: "p-gym" }, now, [gym]).ok).toBe(false);
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-14", categoryId: "hobbies", subcategoryId: "p-nope" }, now, [gym]).ok).toBe(false);
  });
});

describe("spending by day (for budget scoring)", () => {
  const nonEssential = ["dining", "coffee"];
  const week = { startDate: "2026-12-06", endDate: "2026-12-09" }; // Sun, Mon, Tue

  it("sums only counting categories per day", () => {
    const days = spendingByDay(
      {
        entries: [
          { date: "2026-12-06", categoryId: "coffee", amountCents: 450 },
          { date: "2026-12-06", categoryId: "dining", amountCents: 1200 },
          { date: "2026-12-06", categoryId: "groceries", amountCents: 9000 },
          { date: "2026-12-09", categoryId: "coffee", amountCents: 999 },
        ],
        checkIns: [],
      },
      nonEssential,
      week,
    );
    expect(days.map((d) => [d.date, d.countingCents])).toEqual([
      ["2026-12-06", 1650],
      ["2026-12-07", 0],
      ["2026-12-08", 0],
    ]);
  });

  it("a day is logged by an entry the user made or a check-in, never by a recurring entry", () => {
    const days = spendingByDay(
      {
        entries: [
          { date: "2026-12-06", categoryId: "groceries", amountCents: 9000 },
          { date: "2026-12-07", categoryId: "subscriptions", amountCents: 1599, recurringRuleId: "r1" },
        ],
        checkIns: [{ date: "2026-12-08" }],
      },
      nonEssential,
      week,
    );
    expect(days.map((d) => [d.date, d.logged, d.checkedIn])).toEqual([
      ["2026-12-06", true, false],
      ["2026-12-07", false, false],
      ["2026-12-08", true, true],
    ]);
  });

  it("a no-spend day needs a check-in and zero counting spending", () => {
    const days = spendingByDay(
      {
        entries: [
          { date: "2026-12-06", categoryId: "groceries", amountCents: 9000 },
          { date: "2026-12-07", categoryId: "coffee", amountCents: 300 },
          { date: "2026-12-08", categoryId: "coffee", amountCents: 500, recurringRuleId: "r1" },
        ],
        checkIns: [{ date: "2026-12-06" }, { date: "2026-12-07" }, { date: "2026-12-08" }],
      },
      nonEssential,
      { startDate: "2026-12-05", endDate: "2026-12-09" },
    );
    expect(days.map((d) => [d.date, d.noSpend])).toEqual([
      ["2026-12-05", false], // no check-in
      ["2026-12-06", true], // essentials only
      ["2026-12-07", false], // counting spending
      ["2026-12-08", false], // a recurring entry still counts as spending
    ]);
  });
});

describe("no-spend streak", () => {
  const checkIns = (...dates: string[]) => dates.map((date) => ({ date }));
  const spend = (date: string, categoryId: string, amountCents = 500) => ({ date, categoryId, amountCents });

  it("counts consecutive no-spend days ending today", () => {
    const ledger = { entries: [], checkIns: checkIns("2026-12-10", "2026-12-12", "2026-12-13", "2026-12-14") };
    expect(noSpendStreak(ledger, "2026-12-14")).toBe(3);
  });

  it("still counts when today isn't checked in yet, ending yesterday", () => {
    const ledger = { entries: [], checkIns: checkIns("2026-12-12", "2026-12-13") };
    expect(noSpendStreak(ledger, "2026-12-14")).toBe(2);
  });

  it("is broken by a missing day or by counting spending on a checked-in day; essentials don't break it", () => {
    const ledger = {
      entries: [spend("2026-12-12", "dining"), spend("2026-12-13", "groceries", 8_000)],
      checkIns: checkIns("2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"),
    };
    expect(noSpendStreak(ledger, "2026-12-14")).toBe(2);
    expect(noSpendStreak({ entries: [], checkIns: checkIns("2026-12-12") }, "2026-12-14")).toBe(0);
  });
});

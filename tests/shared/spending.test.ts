import { describe, expect, it } from "vitest";
import {
  SPENDING_CATEGORIES,
  countsAsEssential,
  spendingCategoryLabel,
  validateEssentialOverride,
  validatePersonalSubcategory,
  type PersonalSubcategory,
} from "../../shared/spending-categories";
import { validateSpendingInput } from "../../shared/spending";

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

  it("uses the same date rules: one day ahead at most, nothing in a published week", () => {
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-15", categoryId: "other" }, now, []).ok).toBe(true);
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-16", categoryId: "other" }, now, []).ok).toBe(false);
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-12", categoryId: "other" }, now, [])).toEqual({
      ok: false,
      error: "That week's leaderboard has already been published; its entries are locked",
    });
  });

  it("takes a personal subcategory only under its own parent", () => {
    const v = validateSpendingInput({ amountCents: 3000, date: "2026-12-14", categoryId: "healthcare", subcategoryId: "p-gym", note: " Dec ", shared: true }, now, [gym]);
    expect(v).toEqual({ ok: true, value: { amountCents: 3000, date: "2026-12-14", categoryId: "healthcare", subcategoryId: "p-gym", note: "Dec", shared: true } });
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-14", categoryId: "hobbies", subcategoryId: "p-gym" }, now, [gym]).ok).toBe(false);
    expect(validateSpendingInput({ amountCents: 1, date: "2026-12-14", categoryId: "hobbies", subcategoryId: "p-nope" }, now, [gym]).ok).toBe(false);
  });
});

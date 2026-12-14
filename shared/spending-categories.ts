import { slugifyCategory } from "./categories";
import { err, ok, type Result } from "./result";

/**
 * Spending categories (docs/BUDGET_CHALLENGE.md §3). Separate from hustle (earnings) categories.
 * The base category decides whether spending is essential; users never mark single entries.
 */
export const SPENDING_CATEGORY_IDS = [
  "housing",
  "utilities",
  "insurance",
  "groceries",
  "transportation",
  "healthcare",
  "debt",
  "childcare",
  "dining",
  "coffee",
  "shopping",
  "entertainment",
  "subscriptions",
  "hobbies",
  "travel",
  "gifts",
  "personal_care",
  "other",
] as const;

export type SpendingCategoryId = (typeof SPENDING_CATEGORY_IDS)[number];

export interface SpendingCategory {
  id: SpendingCategoryId;
  label: string;
  essential: boolean;
}

export const SPENDING_CATEGORIES: readonly SpendingCategory[] = [
  { id: "housing", label: "Housing", essential: true },
  { id: "utilities", label: "Utilities", essential: true },
  { id: "insurance", label: "Insurance", essential: true },
  { id: "groceries", label: "Groceries", essential: true },
  { id: "transportation", label: "Transportation", essential: true },
  { id: "healthcare", label: "Healthcare", essential: true },
  { id: "debt", label: "Debt payments", essential: true },
  { id: "childcare", label: "Childcare", essential: true },
  { id: "dining", label: "Dining & takeout", essential: false },
  { id: "coffee", label: "Coffee & snacks", essential: false },
  { id: "shopping", label: "Shopping", essential: false },
  { id: "entertainment", label: "Entertainment", essential: false },
  { id: "subscriptions", label: "Subscriptions", essential: false },
  { id: "hobbies", label: "Hobbies", essential: false },
  { id: "travel", label: "Travel", essential: false },
  { id: "gifts", label: "Gifts", essential: false },
  { id: "personal_care", label: "Personal care", essential: false },
  { id: "other", label: "Other", essential: false },
];

/** The default "what counts" set for a budget challenge: every non-essential base category. */
export const NON_ESSENTIAL_IDS: readonly SpendingCategoryId[] = SPENDING_CATEGORIES.filter((c) => !c.essential).map((c) => c.id);

/**
 * Pseudo-category for hustle costs (the earnings ledger's "Spent" field) in personal spending views.
 * Never a real spending entry, so it never counts in a budget challenge.
 */
export const HUSTLE_SPENDING_ID = "hustle";

const BY_ID = new Map(SPENDING_CATEGORIES.map((c) => [c.id as string, c]));

export function isSpendingCategoryId(id: unknown): id is SpendingCategoryId {
  return typeof id === "string" && BY_ID.has(id);
}

export function spendingCategoryLabel(id: string): string {
  if (id === HUSTLE_SPENDING_ID) return "Hustle";
  return BY_ID.get(id)?.label ?? id;
}

/**
 * A user's private view of which base categories are essential, stored as differences from
 * the defaults. Personal views only: it never changes what counts in a challenge.
 */
export type EssentialOverride = Partial<Record<SpendingCategoryId, boolean>>;

export function countsAsEssential(id: string, override: EssentialOverride = {}): boolean {
  const base = BY_ID.get(id);
  if (!base) return false;
  return override[base.id] ?? base.essential;
}

export function validateEssentialOverride(raw: unknown): Result<EssentialOverride> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return err("Invalid settings");
  const out: EssentialOverride = {};
  for (const [id, value] of Object.entries(raw)) {
    const base = BY_ID.get(id);
    if (!base) return err("Unknown category");
    if (typeof value !== "boolean") return err("Invalid settings");
    if (value !== base.essential) out[base.id] = value;
  }
  return ok(out);
}

/** A private subcategory one user made under a base category. Groups only ever see the parent. */
export interface PersonalSubcategory {
  id: string;
  label: string;
  parentId: SpendingCategoryId;
}

export const MAX_PERSONAL_SUBCATEGORIES = 30;

export function validatePersonalSubcategory(
  raw: { label?: unknown; parentId?: unknown },
  existing: readonly PersonalSubcategory[],
): Result<PersonalSubcategory> {
  if (!isSpendingCategoryId(raw.parentId)) return err("Unknown category");
  const label = typeof raw.label === "string" ? raw.label.trim().replace(/\s+/g, " ") : "";
  if (label.length < 2 || label.length > 32) return err("Subcategory name must be 2-32 characters");
  if (!/^[A-Za-z0-9 &'\-/]+$/.test(label)) return err("Subcategory name may use letters, numbers, spaces and & ' - /");
  const id = `p-${slugifyCategory(label)}`;
  if (existing.some((s) => s.id === id || s.label.toLowerCase() === label.toLowerCase())) {
    return err("That subcategory already exists");
  }
  if (existing.length >= MAX_PERSONAL_SUBCATEGORIES) {
    return err(`You can have at most ${MAX_PERSONAL_SUBCATEGORIES} personal subcategories`);
  }
  return ok({ id, label, parentId: raw.parentId });
}

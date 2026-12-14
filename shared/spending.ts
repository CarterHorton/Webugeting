import { validateAmountCents } from "./money";
import { err, ok, type Result } from "./result";
import { isSpendingCategoryId, type PersonalSubcategory, type SpendingCategoryId } from "./spending-categories";
import { validateEntryDate } from "./time";
import { NOTE_MAX } from "./validation";

/**
 * The spending ledger (docs/BUDGET_CHALLENGE.md §2): one user's log of what they spent,
 * separate from the earnings ledger. Dates follow the earnings rules (shared/time.ts).
 */
export interface SpendingInput {
  amountCents: number;
  date: string;
  categoryId: SpendingCategoryId;
  /** A personal subcategory id; private, groups only ever see the base category. */
  subcategoryId?: string;
  note: string;
  /** "Share this": only decides whether the entry's details appear in a group feed. */
  shared: boolean;
}

export interface SpendingEntry extends SpendingInput {
  id: string;
  createdAt: number;
  /** Set when a recurring rule created the entry. Such entries never make a day "logged". */
  recurringRuleId?: string;
}

export function validateSpendingInput(
  raw: unknown,
  now: number,
  subcategories: readonly PersonalSubcategory[],
): Result<SpendingInput> {
  if (!raw || typeof raw !== "object") return err("Invalid entry");
  const r = raw as Record<string, unknown>;
  const amount = validateAmountCents(r.amountCents);
  if (!amount.ok) return amount;
  if (!isSpendingCategoryId(r.categoryId)) return err("Unknown category");
  const categoryId = r.categoryId;
  if (typeof r.date !== "string") return err("Invalid date");
  const date = validateEntryDate(r.date, now);
  if (!date.ok) return date;
  let subcategoryId: string | undefined;
  if (r.subcategoryId !== undefined && r.subcategoryId !== null && r.subcategoryId !== "") {
    const sub = subcategories.find((s) => s.id === r.subcategoryId);
    if (!sub || sub.parentId !== categoryId) return err("Unknown subcategory");
    subcategoryId = sub.id;
  }
  const note = typeof r.note === "string" ? r.note.trim() : "";
  if (note.length > NOTE_MAX) return err(`Notes are limited to ${NOTE_MAX} characters`);
  return ok({
    amountCents: amount.value,
    date: date.value,
    categoryId,
    ...(subcategoryId ? { subcategoryId } : {}),
    note,
    shared: r.shared === true,
  });
}

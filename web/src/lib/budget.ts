import { SPENDING_CATEGORY_IDS, type SpendingCategoryId } from "../../../shared/spending-categories";
import { addDays } from "../../../shared/time";

/**
 * Personal budgeting computed in the browser from the user's own data
 * (docs/BUDGET_CHALLENGE.md §10). The Worker stores and validates; it doesn't summarize.
 */

/** Every base category, the ones used most recently first (then the fixed order). */
export function categoriesByRecentUse(entries: readonly { categoryId: string; date: string; createdAt: number }[]): SpendingCategoryId[] {
  const newestFirst = [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const used: SpendingCategoryId[] = [];
  for (const e of newestFirst) {
    const id = SPENDING_CATEGORY_IDS.find((c) => c === e.categoryId);
    if (id && !used.includes(id)) used.push(id);
  }
  return [...used, ...SPENDING_CATEGORY_IDS.filter((id) => !used.includes(id))];
}

/** The calendar month containing `date`: [startDate, endDate), plus the previous month's first day. */
export function monthRange(date: string): { startDate: string; endDate: string; previousStart: string } {
  const startDate = `${date.slice(0, 7)}-01`;
  const endDate = `${addDays(startDate, 31).slice(0, 7)}-01`;
  const previousStart = `${addDays(startDate, -1).slice(0, 7)}-01`;
  return { startDate, endDate, previousStart };
}

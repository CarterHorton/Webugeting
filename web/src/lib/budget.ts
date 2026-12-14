import { SPENDING_CATEGORY_IDS, type SpendingCategoryId } from "../../../shared/spending-categories";

/**
 * Personal budgeting helpers for the browser (docs/BUDGET_CHALLENGE.md §10). The monthly
 * overview itself is in shared/overview.ts: profiles use its savings rate too.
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

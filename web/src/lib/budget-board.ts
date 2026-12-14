import { budgetSpans, rankBudgetBoard, type BudgetRow } from "../../../shared/budget";
import { budgetMembers, UNSPLIT_KEY, type GroupSubcategory } from "../../../shared/budget-group";
import { topCategories, type CategoryTotal } from "../../../shared/leaderboard";
import { spendingCategoryLabel } from "../../../shared/spending-categories";
import { weekIdForDate } from "../../../shared/time";
import type { GroupDetail, GroupSpendingData } from "../../../shared/types";

/**
 * The live (unofficial) budget boards, computed in the browser from the days the group endpoint
 * returns, with the same scoring as the official Sunday snapshot. Null before the challenge starts.
 */
export function liveBudgetBoards(group: GroupDetail, data: GroupSpendingData, today: string): { week: BudgetRow[]; challenge: BudgetRow[] } | null {
  if (!group.budgetRules || !group.budgetView || today < group.startDate) return null;
  const window = { startDate: group.startDate, endDate: group.endDate };
  const members = budgetMembers(group.members, group.budgetView.budgets, group.budgetRules.period, window, data.days);
  const spans = budgetSpans(window, weekIdForDate(today));
  return { week: rankBudgetBoard(members, spans.week, today), challenge: rankBudgetBoard(members, spans.challenge, today) };
}

/** The group's counting spending per category (or group subcategory), largest first. */
export function budgetCategoryTotals(data: GroupSpendingData): CategoryTotal[] {
  const totals = new Map<string, number>();
  for (const d of data.days) for (const [key, cents] of Object.entries(d.cents)) totals.set(key, (totals.get(key) ?? 0) + cents);
  return topCategories(totals, 50);
}

/** A spending category or this group's subcategory, e.g. "Boba (Coffee & snacks)". Members who keep their split private add to "Not split by category". */
export function budgetCategoryLabel(id: string, subcategories: readonly GroupSubcategory[]): string {
  if (id === UNSPLIT_KEY) return "Not split by category";
  const sub = subcategories.find((s) => s.id === id);
  return sub ? `${sub.label} (${spendingCategoryLabel(sub.parentId)})` : spendingCategoryLabel(id);
}

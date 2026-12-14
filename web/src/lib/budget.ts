import { isIncomeEntry, savingsRate } from "../../../shared/income";
import { sumByCategory, topCategories, type CategoryTotal } from "../../../shared/leaderboard";
import type { SpendingEntry } from "../../../shared/spending";
import {
  countsAsEssential,
  HUSTLE_SPENDING_ID,
  SPENDING_CATEGORY_IDS,
  type EssentialOverride,
  type SpendingCategoryId,
} from "../../../shared/spending-categories";
import { addDays, type DateWindow } from "../../../shared/time";
import type { PrivateEntry } from "../../../shared/types";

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

export interface MonthlyOverview {
  /** Spending entries plus hustle costs. */
  spentCents: number;
  /** Hustle earnings (revenue) plus private job / other income. */
  incomeCents: number;
  /** The private "Job / other income" part of incomeCents. */
  jobIncomeCents: number;
  /** (income - spent) / income; null when there was no income this month. */
  savingsRate: number | null;
  essentialCents: number;
  nonEssentialCents: number;
  /** Hustle costs from the earnings ledger's "Spent" field, shown as their own "Hustle" category. */
  hustleCents: number;
  /** Per base category (plus "hustle"), largest first. */
  categories: CategoryTotal[];
}

/** The personal monthly overview, from data the user already has in the browser. */
export function monthlyOverview(input: {
  spending: readonly SpendingEntry[];
  earnings: readonly PrivateEntry[];
  essentials: EssentialOverride;
  month: DateWindow;
}): MonthlyOverview {
  const inMonth = (d: string) => d >= input.month.startDate && d < input.month.endDate;
  const spending = input.spending.filter((e) => inMonth(e.date));
  const earnings = input.earnings.filter((e) => inMonth(e.date));
  const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

  const hustleCents = sum(earnings.map((e) => e.expenseCents ?? 0));
  const essentialCents = sum(spending.filter((e) => countsAsEssential(e.categoryId, input.essentials)).map((e) => e.amountCents));
  const nonEssentialCents = sum(spending.map((e) => e.amountCents)) - essentialCents;
  const rows = [...spending, ...(hustleCents > 0 ? [{ categoryId: HUSTLE_SPENDING_ID, amountCents: hustleCents }] : [])];
  const spentCents = essentialCents + nonEssentialCents + hustleCents;
  const incomeCents = sum(earnings.map((e) => e.amountCents));
  return {
    spentCents,
    incomeCents,
    jobIncomeCents: sum(earnings.filter(isIncomeEntry).map((e) => e.amountCents)),
    savingsRate: savingsRate(incomeCents, spentCents),
    essentialCents,
    nonEssentialCents,
    hustleCents,
    categories: topCategories(sumByCategory(rows), 50),
  };
}

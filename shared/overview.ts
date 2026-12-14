import { isIncomeEntry, savingsRate } from "./income";
import { sumByCategory, topCategories, type CategoryTotal } from "./leaderboard";
import type { SpendingEntry } from "./spending";
import { countsAsEssential, HUSTLE_SPENDING_ID, type EssentialOverride } from "./spending-categories";
import { addDays, type DateWindow } from "./time";
import type { PrivateEntry } from "./types";

/**
 * The personal monthly overview (docs/BUDGET_CHALLENGE.md §10). Computed in the browser from
 * the user's own data for the Spending page, and in the Worker for the savings rate on profiles.
 */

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

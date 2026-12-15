import { validateAmountCents } from "./money";
import { err, ok, type Result } from "./result";
import { isoDateToMs, type DateWindow } from "./time";

/**
 * A private monthly spending budget: one amount for every calendar month, compared with the
 * month's spending (spending entries plus hustle costs, as the monthly overview counts them).
 * Only you see it; it never reaches a challenge, your profile or app stats.
 */

/** The body of PUT /api/me/spending/monthly-budget: `{ amountCents }`, null to clear it. */
export function validateMonthlyBudget(raw: unknown): Result<number | null> {
  if (typeof raw !== "object" || raw === null) return err("Send an amount");
  const amount = (raw as { amountCents?: unknown }).amountCents;
  if (amount === null) return ok(null);
  return validateAmountCents(amount);
}

export interface BudgetPace {
  /** Negative once over budget. */
  leftCents: number;
  /** Days left in the month, today included. */
  daysLeft: number;
  /** Spent / budget, capped to 0..1 for a progress bar. */
  usedFraction: number;
  /** "on pace" while spending is at or under the share of the month that has started. */
  status: "on pace" | "over pace" | "over budget";
}

const DAY_MS = 86_400_000;

export function monthlyBudgetPace(input: { budgetCents: number; spentCents: number; today: string; month: DateWindow }): BudgetPace {
  const { budgetCents, spentCents, today, month } = input;
  const monthDays = Math.round((isoDateToMs(month.endDate) - isoDateToMs(month.startDate)) / DAY_MS);
  const daysLeft = Math.max(0, Math.round((isoDateToMs(month.endDate) - isoDateToMs(today)) / DAY_MS));
  const daysStarted = monthDays - daysLeft + 1;
  const leftCents = budgetCents - spentCents;
  const status = leftCents < 0 ? "over budget" : spentCents * monthDays > budgetCents * daysStarted ? "over pace" : "on pace";
  return { leftCents, daysLeft, usedFraction: Math.min(1, Math.max(0, spentCents / budgetCents)), status };
}

import { validateAmountCents } from "./money";
import { err, ok, type Result } from "./result";
import { validatePersonalEntryDate } from "./time";
import type { PrivateEntry } from "./types";
import { NOTE_MAX } from "./validation";

/**
 * "Job / other income" (docs/BUDGET_CHALLENGE.md §2): an earnings-ledger entry type that is
 * private only. Never shared with a group, never on a profile, never in global stats; it feeds
 * only the owner's personal budgeting views.
 */
export const INCOME_CATEGORY_ID = "job-income";
export const INCOME_LABEL = "Job / other income";

export interface IncomeInput {
  amountCents: number;
  date: string;
  note: string;
}

export function validateIncomeInput(raw: unknown, now: number): Result<IncomeInput> {
  if (!raw || typeof raw !== "object") return err("Invalid entry");
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.groupIds) && r.groupIds.length > 0) return err("Job / other income is private and can't count toward a challenge");
  const amount = validateAmountCents(r.amountCents);
  if (!amount.ok) return amount;
  if (typeof r.date !== "string") return err("Invalid date");
  const date = validatePersonalEntryDate(r.date, now);
  if (!date.ok) return date;
  const note = typeof r.note === "string" ? r.note.trim() : "";
  if (note.length > NOTE_MAX) return err(`Notes are limited to ${NOTE_MAX} characters`);
  return ok({ amountCents: amount.value, date: date.value, note });
}

export function isIncomeEntry(e: Pick<PrivateEntry, "kind">): boolean {
  return e.kind === "income";
}

/** The earnings ledger without private income: what hustle stats, goals and profiles use. */
export function hustleEntries<T extends Pick<PrivateEntry, "kind">>(entries: readonly T[]): T[] {
  return entries.filter((e) => !isIncomeEntry(e));
}

/** (income - spending) / income as a fraction; null when there is no income (no meaningful rate). */
export function savingsRate(incomeCents: number, spentCents: number): number | null {
  if (incomeCents <= 0) return null;
  return (incomeCents - spentCents) / incomeCents;
}

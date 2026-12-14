import { err, ok, type Result } from "./result";
import { validateSpendingDetails, type SpendingInput } from "./spending";
import type { PersonalSubcategory } from "./spending-categories";
import { addDays, isoDateToMs, isValidIsoDate } from "./time";
import { TIMEZONE_GRACE_DAYS } from "./validation";

/**
 * Recurring spending (docs/BUDGET_CHALLENGE.md §2): the daily cron creates the due entries.
 * Created entries count as spending but never make a day "logged".
 */
export type RecurringSchedule =
  /** On this day of every month; 29-31 fall on the last day of shorter months. */
  | { every: "month"; day: number }
  /** On this weekday every week (0 = Sunday … 6 = Saturday). */
  | { every: "week"; weekday: number };

export interface RecurringRuleInput extends Omit<SpendingInput, "date"> {
  schedule: RecurringSchedule;
  /** First date an entry may be created on. */
  startDate: string;
}

export interface RecurringRule extends RecurringRuleInput {
  id: string;
  createdAt: number;
  /** Entries have been created for every due date up to and including this one. */
  doneThrough: string;
}

export const MAX_RECURRING_RULES = 50;
/** How far ahead a rule may start. */
export const MAX_START_AHEAD_DAYS = 366;

export function validateSchedule(raw: unknown): Result<RecurringSchedule> {
  if (!raw || typeof raw !== "object") return err("Choose how often it repeats");
  const r = raw as Record<string, unknown>;
  if (r.every === "month") {
    if (typeof r.day !== "number" || !Number.isInteger(r.day) || r.day < 1 || r.day > 31) return err("Pick a day of the month from 1 to 31");
    return ok({ every: "month", day: r.day });
  }
  if (r.every === "week") {
    if (typeof r.weekday !== "number" || !Number.isInteger(r.weekday) || r.weekday < 0 || r.weekday > 6) return err("Pick a day of the week");
    return ok({ every: "week", weekday: r.weekday });
  }
  return err("Choose how often it repeats");
}

/** `today` is the server's UTC date; one day of slack covers browsers behind UTC. */
export function validateRecurringInput(raw: unknown, today: string, subcategories: readonly PersonalSubcategory[]): Result<RecurringRuleInput> {
  const details = validateSpendingDetails(raw, subcategories);
  if (!details.ok) return details;
  const r = raw as Record<string, unknown>;
  const schedule = validateSchedule(r.schedule);
  if (!schedule.ok) return schedule;
  const startDate = r.startDate === undefined || r.startDate === "" ? today : r.startDate;
  if (typeof startDate !== "string" || !isValidIsoDate(startDate)) return err("Invalid start date");
  if (startDate < addDays(today, -TIMEZONE_GRACE_DAYS)) return err("A repeating entry can't start in the past");
  if (startDate > addDays(today, MAX_START_AHEAD_DAYS)) return err("A repeating entry must start within a year");
  return ok({ ...details.value, schedule: schedule.value, startDate });
}

/** Every date in [from, through] (both inclusive) on which the schedule falls. */
export function dueDates(schedule: RecurringSchedule, from: string, through: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= through; d = addDays(d, 1)) if (fallsOn(schedule, d)) out.push(d);
  return out;
}

function fallsOn(schedule: RecurringSchedule, date: string): boolean {
  const d = new Date(isoDateToMs(date));
  if (schedule.every === "week") return d.getUTCDay() === schedule.weekday;
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return d.getUTCDate() === Math.min(schedule.day, lastDay);
}

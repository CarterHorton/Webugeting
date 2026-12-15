import { err, ok, type Result } from "./result";

/**
 * Calendar rules for the challenge.
 *
 * - Entries are dated with a calendar day "YYYY-MM-DD" (the day the money was earned).
 * - A leaderboard week covers entry dates Sunday..Saturday. Its id is the Sunday's date.
 * - The week is published (frozen into a snapshot and emailed) the following
 *   Sunday at 09:00 UTC. After publication, entries dated in that week are locked.
 */
export const PUBLISH_DAY_UTC = 0; // Sunday
export const PUBLISH_HOUR_UTC = 9;
export const DAY_MS = 86_400_000;

/** How far into the future (relative to the UTC date) an entry may be dated - covers time zones ahead of UTC. */
export const FUTURE_ENTRY_GRACE_DAYS = 1;

export const GROUP_MIN_DAYS = 7;
export const GROUP_MAX_DAYS = 731; // a little over 2 years

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Midnight UTC of an ISO date, or NaN if invalid (including impossible dates like 2026-02-30). */
export function isoDateToMs(date: string): number {
  if (!ISO_DATE.test(date)) return NaN;
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(ms) || toIsoDate(ms) !== date) return NaN;
  return ms;
}

export function isValidIsoDate(date: string): boolean {
  return !Number.isNaN(isoDateToMs(date));
}

export function addDays(date: string, days: number): string {
  return toIsoDate(isoDateToMs(date) + days * DAY_MS);
}

/** The Sunday (ISO date) starting the Sun..Sat week containing `date`. */
export function weekIdForDate(date: string): string {
  const ms = isoDateToMs(date);
  const dow = new Date(ms).getUTCDay();
  return toIsoDate(ms - dow * DAY_MS);
}

/** The instant (ms) the given week is published: the next Sunday at 09:00 UTC. */
export function publishTimeForWeek(weekId: string): number {
  return isoDateToMs(weekId) + 7 * DAY_MS + PUBLISH_HOUR_UTC * 3_600_000;
}

/** The most recent publish instant at or before `now`. */
export function lastPublishInstant(now: number): number {
  const today = toIsoDate(now);
  const sunday = isoDateToMs(weekIdForDate(today));
  const candidate = sunday + PUBLISH_HOUR_UTC * 3_600_000;
  return candidate <= now ? candidate : candidate - 7 * DAY_MS;
}

/** The id of the most recent week whose publish time has passed. */
export function latestPublishableWeek(now: number): string {
  return toIsoDate(lastPublishInstant(now) - 7 * DAY_MS - PUBLISH_HOUR_UTC * 3_600_000);
}

export function isEntryDateLocked(date: string, now: number): boolean {
  return now >= publishTimeForWeek(weekIdForDate(date));
}

export type DurationUnit = "days" | "weeks" | "months";
export interface GroupDuration {
  amount: number;
  unit: DurationUnit;
}

/**
 * Exclusive end date for a group starting on `startDate` lasting `duration`.
 * Months clamp to the end of shorter months (Jan 31 + 1 month = Feb 28/29).
 */
export function computeGroupEndDate(startDate: string, duration: GroupDuration): Result<string> {
  if (!isValidIsoDate(startDate)) return err("Invalid start date");
  if (!Number.isInteger(duration.amount) || duration.amount < 1) {
    return err("Duration must be a positive whole number");
  }
  let end: string;
  if (duration.unit === "days") end = addDays(startDate, duration.amount);
  else if (duration.unit === "weeks") end = addDays(startDate, duration.amount * 7);
  else if (duration.unit === "months") {
    const d = new Date(isoDateToMs(startDate));
    const day = d.getUTCDate();
    const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + duration.amount, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, lastDay));
    end = toIsoDate(target.getTime());
  } else {
    return err("Unknown duration unit");
  }
  const days = (isoDateToMs(end) - isoDateToMs(startDate)) / DAY_MS;
  if (days < GROUP_MIN_DAYS) return err(`A challenge must last at least ${GROUP_MIN_DAYS} days`);
  if (days > GROUP_MAX_DAYS) return err("A challenge can last at most 24 months");
  return ok(end);
}

export interface DateWindow {
  startDate: string; // inclusive
  endDate: string; // exclusive
}

/** Business rules for the date on a new or edited entry. */
export function validateEntryDate(date: string, now: number, window?: DateWindow): Result<string> {
  if (!isValidIsoDate(date)) return err("Invalid date");
  const latest = addDays(toIsoDate(now), FUTURE_ENTRY_GRACE_DAYS);
  if (date > latest) return err("Entries cannot be dated in the future");
  if (isEntryDateLocked(date, now)) {
    return err("That week's leaderboard has already been published; its entries are locked");
  }
  if (window && (date < window.startDate || date >= window.endDate)) {
    return err("Date is outside this challenge's time range");
  }
  return ok(date);
}

/**
 * How far back private budgeting entries (spending, job / other income) may be dated, added or
 * removed. They aren't locked by published weeks: a challenge refuses days in weeks it has
 * published, so a late entry stays in the user's own views and never changes a result.
 */
export const PERSONAL_HISTORY_DAYS = 90;

/** True when a private budgeting entry dated `date` can still be added, changed or removed. */
export function isWithinPersonalHistory(date: string, now: number): boolean {
  return date >= addDays(toIsoDate(now), -PERSONAL_HISTORY_DAYS);
}

/** Date rules for a private budgeting entry: up to one day ahead, at most 90 days back. */
export function validatePersonalEntryDate(date: string, now: number): Result<string> {
  if (!isValidIsoDate(date)) return err("Invalid date");
  if (date > addDays(toIsoDate(now), FUTURE_ENTRY_GRACE_DAYS)) return err("Entries cannot be dated in the future");
  if (!isWithinPersonalHistory(date, now)) return err(`Entries can be dated at most ${PERSONAL_HISTORY_DAYS} days back`);
  return ok(date);
}

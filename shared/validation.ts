import { validateBudgetRules, type NewBudgetRules } from "./budget-group";
import { parseNewChallengeType, type ChallengeType } from "./challenge";
import { isKnownCategory, type Category } from "./categories";
import { validateAmountCents } from "./money";
import { err, ok, type Result } from "./result";
import { addDays, computeGroupEndDate, isValidIsoDate, validateEntryDate, type DateWindow, type GroupDuration } from "./time";

/** Local calendar dates can differ from the UTC date by at most one day. */
export const TIMEZONE_GRACE_DAYS = 1;

export const NOTE_MAX = 500;
export const CHAT_MAX = 2000;
export const GROUP_NAME_MIN = 3;
export const GROUP_NAME_MAX = 60;
export const GROUP_MAX_MEMBERS = 50;
export const DISPLAY_NAME_MAX = 50;
export const BIO_MAX = 280;

export interface EntryInput {
  /** Money taken in (revenue), in cents. May be 0 only when expenseCents > 0. */
  amountCents: number;
  /** Money spent to earn it (supplies, gas, fees), in cents. 0 when not tracked. */
  expenseCents: number;
  categoryId: string;
  date: string;
  note: string;
  /** Whether the note is visible to groups the entry is shared with. */
  shareNote: boolean;
}

export function validateEntryInput(
  raw: unknown,
  now: number,
  opts: { customCategories?: readonly Category[]; window?: DateWindow } = {},
): Result<EntryInput> {
  if (!raw || typeof raw !== "object") return err("Invalid entry");
  const r = raw as Record<string, unknown>;
  const expense = validateAmountCents(r.expenseCents ?? 0, { allowZero: true });
  if (!expense.ok) return err(`Expenses: ${expense.error}`);
  // A supplies-only day is allowed: $0 earned with some expense.
  const amount = validateAmountCents(r.amountCents, { allowZero: expense.value > 0 });
  if (!amount.ok) return amount;
  if (typeof r.categoryId !== "string" || !isKnownCategory(r.categoryId, opts.customCategories)) {
    return err("Unknown category");
  }
  if (typeof r.date !== "string") return err("Invalid date");
  const date = validateEntryDate(r.date, now, opts.window);
  if (!date.ok) return date;
  const note = typeof r.note === "string" ? r.note.trim() : "";
  if (note.length > NOTE_MAX) return err(`Notes are limited to ${NOTE_MAX} characters`);
  return ok({
    amountCents: amount.value,
    expenseCents: expense.value,
    categoryId: r.categoryId,
    date: date.value,
    note,
    shareNote: r.shareNote !== false,
  });
}

export interface GroupInput {
  type: ChallengeType;
  name: string;
  description: string;
  startDate: string;
  endDate: string;
  /** When true, members log expenses and the leaderboard ranks by profit (earned - spent). */
  trackExpenses: boolean;
  /** Budget challenges only: what counts and the budget (shared/budget-group.ts). */
  budget?: NewBudgetRules;
}

export function validateGroupInput(raw: unknown, today: string): Result<GroupInput> {
  if (!raw || typeof raw !== "object") return err("Invalid group");
  const r = raw as Record<string, unknown>;
  const type = parseNewChallengeType(r.type);
  if (!type.ok) return type;
  const name = typeof r.name === "string" ? r.name.trim().replace(/\s+/g, " ") : "";
  if (name.length < GROUP_NAME_MIN || name.length > GROUP_NAME_MAX) {
    return err(`Group name must be ${GROUP_NAME_MIN}-${GROUP_NAME_MAX} characters`);
  }
  const description = typeof r.description === "string" ? r.description.trim() : "";
  if (description.length > 500) return err("Description is limited to 500 characters");
  const startDate = typeof r.startDate === "string" ? r.startDate : today;
  if (!isValidIsoDate(startDate)) return err("Invalid start date");
  // `today` is the UTC date but browsers send their local date, which can be a day
  // behind UTC (e.g. US evenings), so allow one day of time-zone slack.
  if (startDate < addDays(today, -TIMEZONE_GRACE_DAYS)) return err("A challenge cannot start in the past");
  const d = r.duration as Partial<GroupDuration> | undefined;
  if (!d || typeof d.amount !== "number" || !["days", "weeks", "months"].includes(d.unit as string)) {
    return err("Choose how long the challenge lasts");
  }
  const end = computeGroupEndDate(startDate, d as GroupDuration);
  if (!end.ok) return end;
  if (type.value === "budget") {
    const budget = validateBudgetRules(r.budget);
    if (!budget.ok) return budget;
    return ok({ type: type.value, name, description, startDate, endDate: end.value, trackExpenses: false, budget: budget.value });
  }
  return ok({ type: type.value, name, description, startDate, endDate: end.value, trackExpenses: r.trackExpenses === true });
}

export function validateChatText(raw: unknown): Result<string> {
  if (typeof raw !== "string") return err("Message must be text");
  const text = raw.trim();
  if (!text) return err("Message is empty");
  if (text.length > CHAT_MAX) return err(`Messages are limited to ${CHAT_MAX} characters`);
  return ok(text);
}

/**
 * Sliding-window rate limit. Returns the timestamps to keep and whether this
 * action is allowed. Pure, so it is easy to test and reuse (chat, login, etc).
 */
export function slidingWindow(
  history: readonly number[],
  now: number,
  limit: number,
  windowMs: number,
): { allowed: boolean; history: number[] } {
  const recent = history.filter((t) => now - t < windowMs);
  if (recent.length >= limit) return { allowed: false, history: recent };
  return { allowed: true, history: [...recent, now] };
}

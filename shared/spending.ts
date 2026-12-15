import { validateAmountCents } from "./money";
import { err, ok, type Result } from "./result";
import { isSpendingCategoryId, NON_ESSENTIAL_IDS, type PersonalSubcategory, type SpendingCategoryId } from "./spending-categories";
import { addDays, validatePersonalEntryDate, type DateWindow } from "./time";
import { NOTE_MAX } from "./validation";

/**
 * The spending ledger (docs/BUDGET_CHALLENGE.md §2): one user's log of what they spent,
 * separate from the earnings ledger. Dates follow the earnings rules (shared/time.ts).
 */
export interface SpendingInput {
  amountCents: number;
  date: string;
  categoryId: SpendingCategoryId;
  /** A personal subcategory id; private, groups only ever see the base category. */
  subcategoryId?: string;
  note: string;
  /** "Share this": only decides whether the entry's details appear in a group feed. */
  shared: boolean;
  /**
   * A budget challenge's own subcategory (shared/budget-group.ts). Only that group ever sees it
   * (and only if it still exists there under this base category); everywhere else the entry is
   * just its base category.
   */
  groupSubcategory?: GroupSubcategoryRef;
}

export interface GroupSubcategoryRef {
  groupId: string;
  id: string;
}

const GROUP_ID_RE = /^[A-Za-z0-9_-]{10,64}$/;
const GROUP_SUB_ID_RE = /^g-[a-z0-9-]{1,40}$/;

export interface SpendingEntry extends SpendingInput {
  id: string;
  createdAt: number;
  /** Set when a recurring rule created the entry. Such entries never make a day "logged". */
  recurringRuleId?: string;
}

export function validateSpendingInput(
  raw: unknown,
  now: number,
  subcategories: readonly PersonalSubcategory[],
): Result<SpendingInput> {
  const details = validateSpendingDetails(raw, subcategories);
  if (!details.ok) return details;
  const r = raw as Record<string, unknown>;
  if (typeof r.date !== "string") return err("Invalid date");
  const date = validatePersonalEntryDate(r.date, now);
  if (!date.ok) return date;
  const { amountCents, ...rest } = details.value;
  return ok({ amountCents, date: date.value, ...rest });
}

/** Everything about a spending entry except its date (shared with recurring rules). */
export function validateSpendingDetails(raw: unknown, subcategories: readonly PersonalSubcategory[]): Result<Omit<SpendingInput, "date">> {
  if (!raw || typeof raw !== "object") return err("Invalid entry");
  const r = raw as Record<string, unknown>;
  const amount = validateAmountCents(r.amountCents);
  if (!amount.ok) return amount;
  if (!isSpendingCategoryId(r.categoryId)) return err("Unknown category");
  const categoryId = r.categoryId;
  let subcategoryId: string | undefined;
  if (r.subcategoryId !== undefined && r.subcategoryId !== null && r.subcategoryId !== "") {
    const sub = subcategories.find((s) => s.id === r.subcategoryId);
    if (!sub || sub.parentId !== categoryId) return err("Unknown subcategory");
    subcategoryId = sub.id;
  }
  let groupSubcategory: GroupSubcategoryRef | undefined;
  if (r.groupSubcategory !== undefined && r.groupSubcategory !== null) {
    if (subcategoryId) return err("Choose one subcategory");
    const g = r.groupSubcategory as Record<string, unknown>;
    if (typeof g !== "object" || typeof g.groupId !== "string" || typeof g.id !== "string" || !GROUP_ID_RE.test(g.groupId) || !GROUP_SUB_ID_RE.test(g.id)) {
      return err("Unknown subcategory");
    }
    groupSubcategory = { groupId: g.groupId, id: g.id };
  }
  const note = typeof r.note === "string" ? r.note.trim() : "";
  if (note.length > NOTE_MAX) return err(`Notes are limited to ${NOTE_MAX} characters`);
  return ok({
    amountCents: amount.value,
    categoryId,
    ...(subcategoryId ? { subcategoryId } : {}),
    note,
    shared: r.shared === true,
    ...(groupSubcategory ? { groupSubcategory } : {}),
  });
}

/** "No counted spending today": one per date per user, covering every challenge. */
export interface CheckIn {
  date: string;
  createdAt: number;
}

/** What spendingByDay needs from a user's ledger. */
export interface DayLedger {
  entries: readonly Pick<SpendingEntry, "date" | "categoryId" | "amountCents" | "recurringRuleId">[];
  checkIns: readonly Pick<CheckIn, "date">[];
}

export interface SpendingDay {
  date: string;
  /** Spending in the counting categories that day, recurring entries included. */
  countingCents: number;
  /** The user entered spending themselves (any category) or checked in. Recurring entries never log a day. */
  logged: boolean;
  checkedIn: boolean;
  /** A check-in and no counting spending. */
  noSpend: boolean;
}

/**
 * One row per date in [range.startDate, range.endDate) for one user, given which base
 * categories count (e.g. a budget challenge's "what counts"). The building block for scoring.
 */
export function spendingByDay(ledger: DayLedger, counting: readonly string[], range: DateWindow): SpendingDay[] {
  const counts = new Set(counting);
  const cents = new Map<string, number>();
  const entered = new Set<string>();
  for (const e of ledger.entries) {
    if (counts.has(e.categoryId)) cents.set(e.date, (cents.get(e.date) ?? 0) + e.amountCents);
    if (!e.recurringRuleId) entered.add(e.date);
  }
  const checkedIn = new Set(ledger.checkIns.map((c) => c.date));
  const days: SpendingDay[] = [];
  for (let date = range.startDate; date < range.endDate; date = addDays(date, 1)) {
    const countingCents = cents.get(date) ?? 0;
    const checked = checkedIn.has(date);
    days.push({ date, countingCents, logged: checked || entered.has(date), checkedIn: checked, noSpend: checked && countingCents === 0 });
  }
  return days;
}

/**
 * Consecutive no-spend days (a check-in and no counting spending) ending today, or ending
 * yesterday while today isn't one yet (the day isn't over). Counting defaults to the
 * non-essential base categories, the same for everyone (a private essential override doesn't apply).
 */
export function noSpendStreak(
  ledger: { entries: readonly { date: string; categoryId: string; amountCents: number }[]; checkIns: readonly Pick<CheckIn, "date">[] },
  today: string,
  counting: readonly string[] = NON_ESSENTIAL_IDS,
): number {
  const counts = new Set(counting);
  const spent = new Set(ledger.entries.filter((e) => counts.has(e.categoryId) && e.amountCents > 0).map((e) => e.date));
  const checkedIn = new Set(ledger.checkIns.map((c) => c.date));
  const noSpend = (date: string) => checkedIn.has(date) && !spent.has(date);
  let day = noSpend(today) ? today : addDays(today, -1);
  let streak = 0;
  while (noSpend(day)) {
    streak++;
    day = addDays(day, -1);
  }
  return streak;
}

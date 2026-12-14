import { dailyAllowanceCents, type BudgetMember, type BudgetPeriod, type DayFacts } from "./budget";
import { slugifyCategory } from "./categories";
import { formatCents, validateAmountCents } from "./money";
import { err, ok, type Result } from "./result";
import {
  isSpendingCategoryId,
  NON_ESSENTIAL_IDS,
  SPENDING_CATEGORY_IDS,
  spendingCategoryLabel,
  type SpendingCategoryId,
} from "./spending-categories";
import { DAY_MS, isoDateToMs, toIsoDate, type DateWindow } from "./time";

/**
 * A budget challenge's rules (docs/BUDGET_CHALLENGE.md §4-5): what counts toward the score and
 * the budget. Pure, shared by the create flow, the join page and the Worker.
 */
export type WhatCounts = "non-essentials" | "everything" | "custom";
export type BudgetMode = "shared" | "personal";

const WHAT_COUNTS: readonly WhatCounts[] = ["non-essentials", "everything", "custom"];
const MODES: readonly BudgetMode[] = ["shared", "personal"];
const PERIODS: readonly BudgetPeriod[] = ["week", "month", "challenge"];

export interface BudgetRules {
  whatCounts: WhatCounts;
  /** The base categories that count, for "custom" only (empty otherwise). */
  categoryIds: SpendingCategoryId[];
  /** One budget for everyone, or each member sets their own when joining. */
  mode: BudgetMode;
  /** Group-wide in both modes: personal budgets differ only in amount. */
  period: BudgetPeriod;
  /** Everyone's amount in shared mode; null in personal mode. */
  amountCents: number | null;
}

/** What the create flow sends: the rules plus the owner's own budget (the shared amount in shared mode). */
export interface NewBudgetRules {
  rules: BudgetRules;
  ownerBudgetCents: number;
}

export function validateBudgetAmount(raw: unknown): Result<number> {
  const amount = validateAmountCents(raw);
  return amount.ok ? amount : err(`Budget: ${amount.error}`);
}

/** The Rules step's answers. `amountCents` is the shared amount, or the owner's own in personal mode. */
export function validateBudgetRules(raw: unknown): Result<NewBudgetRules> {
  if (!raw || typeof raw !== "object") return err("Choose what counts and the budget");
  const r = raw as Record<string, unknown>;
  if (!WHAT_COUNTS.includes(r.whatCounts as WhatCounts)) return err("Choose what counts");
  const whatCounts = r.whatCounts as WhatCounts;
  let categoryIds: SpendingCategoryId[] = [];
  if (whatCounts === "custom") {
    const ids = Array.isArray(r.categoryIds) ? r.categoryIds : [];
    if (ids.length === 0) return err("Tick at least one category that counts");
    if (!ids.every(isSpendingCategoryId)) return err("Unknown category");
    categoryIds = [...new Set(ids)];
  }
  if (!MODES.includes(r.mode as BudgetMode)) return err("Choose one shared budget or personal budgets");
  const mode = r.mode as BudgetMode;
  if (!PERIODS.includes(r.period as BudgetPeriod)) return err("Choose a budget period");
  const amount = validateBudgetAmount(r.amountCents);
  if (!amount.ok) return amount;
  return ok({
    rules: { whatCounts, categoryIds, mode, period: r.period as BudgetPeriod, amountCents: mode === "shared" ? amount.value : null },
    ownerBudgetCents: amount.value,
  });
}

/** The base categories whose spending counts toward the score. */
export function countingIds(rules: Pick<BudgetRules, "whatCounts" | "categoryIds">): readonly SpendingCategoryId[] {
  if (rules.whatCounts === "everything") return SPENDING_CATEGORY_IDS;
  if (rules.whatCounts === "custom") return rules.categoryIds;
  return NON_ESSENTIAL_IDS;
}

/** "$300" for whole dollars, "$125.50" otherwise. */
export function shortDollars(cents: number): string {
  return formatCents(cents).replace(/\.00$/, "");
}

function joinAnd(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function whatCountsPhrase(rules: Pick<BudgetRules, "whatCounts" | "categoryIds">): string {
  if (rules.whatCounts === "everything") return "all spending";
  if (rules.whatCounts === "custom") return joinAnd(rules.categoryIds.map(spendingCategoryLabel));
  return "non-essentials";
}

const PER: Record<BudgetPeriod, string> = { week: "/week", month: "/month", challenge: " for the whole challenge" };
const ADJECTIVE: Record<BudgetPeriod, string> = { week: "weekly", month: "monthly", challenge: "whole-challenge" };

/** A budget amount with its period, e.g. "$300/month". */
export function budgetAmountPhrase(cents: number, period: BudgetPeriod): string {
  return `${shortDollars(cents)}${PER[period]}`;
}

/** One plain sentence for the Review step and the group and join pages. */
export function budgetRulesSentence(rules: BudgetRules): string {
  const who =
    rules.mode === "shared" && rules.amountCents !== null
      ? `Everyone gets ${budgetAmountPhrase(rules.amountCents, rules.period)}`
      : `Everyone sets their own ${ADJECTIVE[rules.period]} budget`;
  return `${who} for ${whatCountsPhrase(rules)}; ranked by % left.`;
}

export const BUDGETS_LOCKED = "Budgets are locked once the challenge starts";
export const WHAT_COUNTS_LOCKED = "What counts is locked once spending has been logged";

/**
 * The owner changing the rules after creation. What counts may change until the group's first
 * spending data arrives; the shared amount and the period until the challenge starts. The
 * budget type (shared / personal) never changes: members' own budgets depend on it.
 */
export function applyBudgetRulesPatch(
  current: BudgetRules,
  raw: unknown,
  locks: { rulesLocked: boolean; budgetsLocked: boolean },
): Result<BudgetRules> {
  if (!raw || typeof raw !== "object") return err("Nothing to update");
  const p = raw as Record<string, unknown>;
  if (p.mode !== undefined && p.mode !== current.mode) return err("The budget type can't change after creation");
  const countsChange = p.whatCounts !== undefined || p.categoryIds !== undefined;
  const budgetChange = p.amountCents !== undefined || p.period !== undefined;
  if (!countsChange && !budgetChange) return err("Nothing to update");
  if (countsChange && locks.rulesLocked) return err(WHAT_COUNTS_LOCKED);
  if (budgetChange && locks.budgetsLocked) return err(BUDGETS_LOCKED);
  if (current.mode === "personal" && p.amountCents !== undefined) return err("Members set their own budgets in this challenge");
  const whatCounts = p.whatCounts ?? current.whatCounts;
  const merged = {
    whatCounts,
    categoryIds: p.categoryIds ?? (whatCounts === "custom" ? current.categoryIds : []),
    mode: current.mode,
    period: p.period ?? current.period,
    // Personal mode has no shared amount; any valid placeholder passes validation and is dropped.
    amountCents: current.mode === "shared" ? (p.amountCents ?? current.amountCents) : 1,
  };
  const v = validateBudgetRules(merged);
  return v.ok ? ok(v.value.rules) : v;
}

/**
 * A subcategory the owner of a budget challenge made under a base category (§3). Members who
 * pick it still store the base category; only this group sees the subcategory.
 */
export interface GroupSubcategory {
  id: string;
  label: string;
  parentId: SpendingCategoryId;
  /** Set only when it counts differently from its parent; otherwise it follows the parent. */
  counts?: boolean;
}

export const MAX_GROUP_SUBCATEGORIES = 30;
export const GROUP_SUBCATEGORY_ID_RE = /^g-[a-z0-9-]{1,40}$/;

export function subcategoryCounts(sub: Pick<GroupSubcategory, "parentId" | "counts">, rules: Pick<BudgetRules, "whatCounts" | "categoryIds">): boolean {
  return sub.counts ?? countingIds(rules).includes(sub.parentId);
}

/**
 * A new group subcategory. It inherits its parent's setting; a different setting is allowed
 * only before the group's first spending data (`rulesLocked`), after which a requested
 * difference is refused. Asking for the parent's own setting is never an override.
 */
export function validateGroupSubcategory(
  raw: { label?: unknown; parentId?: unknown; counts?: unknown },
  existing: readonly GroupSubcategory[],
  rules: Pick<BudgetRules, "whatCounts" | "categoryIds">,
  locks: { rulesLocked: boolean },
): Result<GroupSubcategory> {
  if (!isSpendingCategoryId(raw.parentId)) return err("Unknown category");
  const parentId = raw.parentId;
  const label = typeof raw.label === "string" ? raw.label.trim().replace(/\s+/g, " ") : "";
  if (label.length < 2 || label.length > 32) return err("Subcategory name must be 2-32 characters");
  if (!/^[A-Za-z0-9 &'\-/]+$/.test(label)) return err("Subcategory name may use letters, numbers, spaces and & ' - /");
  const id = `g-${slugifyCategory(label)}`.slice(0, 42);
  if (!GROUP_SUBCATEGORY_ID_RE.test(id)) return err("Subcategory name needs a letter or number");
  if (existing.some((s) => s.id === id || s.label.toLowerCase() === label.toLowerCase())) return err("That subcategory already exists");
  if (existing.length >= MAX_GROUP_SUBCATEGORIES) return err(`A challenge can have at most ${MAX_GROUP_SUBCATEGORIES} subcategories`);
  const inherited = countingIds(rules).includes(parentId);
  const differs = typeof raw.counts === "boolean" && raw.counts !== inherited;
  if (differs && locks.rulesLocked) {
    // Requested after the lock: refused only when it asks to differ from the parent.
    return err("A subcategory can only count differently from its category before any spending is logged");
  }
  return ok({ id, label, parentId, ...(differs ? { counts: raw.counts as boolean } : {}) });
}

// ----- spending as a budget challenge sees it (§2, §9) -----

/** An entry its owner ticked "share this" for, as the group's activity feed shows it. */
export interface SharedSpend {
  id: string;
  amountCents: number;
  /** Base category id. */
  categoryId: SpendingCategoryId;
  /** This group's subcategory, if the member picked one. */
  subcategoryId?: string;
  date: string;
  note?: string;
  createdAt: number;
}

/**
 * One member's day in one budget challenge. Built in the Worker from the member's ledger and
 * filtered to the group's counting categories before it leaves: no essentials (unless the
 * group counts everything), no income, no personal subcategories, no notes of unshared entries.
 */
export interface GroupSpendingDay {
  date: string;
  /**
   * Counting spending, per base category id or this group's subcategory id ("g-…"). When the
   * member hides their split from groups (privacy `showSpendingTotals.members`), only the
   * day's counting total, under UNSPLIT_KEY.
   */
  cents: Record<string, number>;
  /** The member entered spending themselves (any category). Recurring entries never set this. */
  logged: boolean;
  /** "No counted spending today". */
  checkIn: boolean;
  /** Details of the counting entries the member chose to share. */
  shared: SharedSpend[];
}

/** What the Worker needs to know about one of a member's budget challenges before sending spending to it. */
export interface BudgetPushTarget {
  groupId: string;
  rules: Pick<BudgetRules, "whatCounts" | "categoryIds">;
  subcategories: GroupSubcategory[];
  /** The days the member's spending is scored on: [startDate, endDate), from the day they joined. */
  startDate: string;
  endDate: string;
  joinDate: string;
}

interface LedgerEntry {
  id: string;
  amountCents: number;
  categoryId: SpendingCategoryId;
  date: string;
  note: string;
  shared: boolean;
  createdAt: number;
  recurringRuleId?: string;
  groupSubcategory?: { groupId: string; id: string };
}

/** This group's subcategory for an entry, if it picked one that still exists under the same base category. */
function groupSubFor(e: LedgerEntry, groupId: string, subs: ReadonlyMap<string, GroupSubcategory>): GroupSubcategory | undefined {
  if (e.groupSubcategory?.groupId !== groupId) return undefined;
  const sub = subs.get(e.groupSubcategory.id);
  return sub && sub.parentId === e.categoryId ? sub : undefined;
}

/** The key of a day's counting total when the member doesn't share the split by category. */
export const UNSPLIT_KEY = "unsplit";

/** A day with its per-category split replaced by the total (the always-visible minimum, §9). */
export function withoutSplit<T extends Pick<GroupSpendingDay, "cents">>(day: T): T {
  const total = Object.values(day.cents).reduce((a, b) => a + b, 0);
  return { ...day, cents: total > 0 ? { [UNSPLIT_KEY]: total } : {} };
}

/**
 * The privacy filter: each of `dates` as `target`'s group may see it. A day with nothing in it
 * is still returned, so the group can drop what it stored for that day before. With `split`
 * false (the member's privacy choice) the group gets each day's counting total, not per category.
 */
export function groupSpendingDays(
  ledger: { entries: readonly LedgerEntry[]; checkIns: readonly { date: string }[] },
  target: Pick<BudgetPushTarget, "groupId" | "rules" | "subcategories">,
  dates: readonly string[],
  split = true,
): GroupSpendingDay[] {
  const counting = new Set<string>(countingIds(target.rules));
  const subs = new Map(target.subcategories.map((s) => [s.id, s]));
  const checkIns = new Set(ledger.checkIns.map((c) => c.date));
  return dates.map((date) => {
    const day: GroupSpendingDay = { date, cents: {}, logged: false, checkIn: checkIns.has(date), shared: [] };
    for (const e of ledger.entries) {
      if (e.date !== date) continue;
      if (!e.recurringRuleId) day.logged = true;
      const sub = groupSubFor(e, target.groupId, subs);
      if (!(sub ? subcategoryCounts(sub, target.rules) : counting.has(e.categoryId))) continue;
      const key = sub?.id ?? e.categoryId;
      day.cents[key] = (day.cents[key] ?? 0) + e.amountCents;
      if (e.shared) {
        day.shared.push({
          id: e.id,
          amountCents: e.amountCents,
          categoryId: e.categoryId,
          ...(sub ? { subcategoryId: sub.id } : {}),
          date,
          ...(e.note ? { note: e.note } : {}),
          createdAt: e.createdAt,
        });
      }
    }
    return split ? day : withoutSplit(day);
  });
}

export function isEmptySpendingDay(day: GroupSpendingDay): boolean {
  return !day.logged && !day.checkIn && day.shared.length === 0 && Object.keys(day.cents).length === 0;
}

const MAX_SHARED_PER_DAY = 200;
const ENTRY_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * The group's own check of a pushed day: everything in it must count in this group, so a
 * mistake upstream can't store essentials or anything else the group must never see.
 */
export function validateGroupSpendingDay(
  raw: unknown,
  rules: Pick<BudgetRules, "whatCounts" | "categoryIds">,
  subcategories: readonly GroupSubcategory[],
): Result<GroupSpendingDay> {
  if (!raw || typeof raw !== "object") return err("Invalid day");
  const r = raw as Record<string, unknown>;
  if (typeof r.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return err("Invalid date");
  const date = r.date;
  const counting = new Set<string>(countingIds(rules));
  const subs = new Map(subcategories.map((s) => [s.id, s]));
  const keyCounts = (key: string) => counting.has(key) || (subs.has(key) && subcategoryCounts(subs.get(key) as GroupSubcategory, rules));

  if (!r.cents || typeof r.cents !== "object" || Array.isArray(r.cents)) return err("Invalid totals");
  if (UNSPLIT_KEY in r.cents && Object.keys(r.cents).length > 1) return err("Invalid totals");
  const cents: Record<string, number> = {};
  for (const [key, value] of Object.entries(r.cents)) {
    if (key !== UNSPLIT_KEY && !keyCounts(key)) return err("Spending in a category this challenge doesn't count");
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) return err("Invalid totals");
    cents[key] = value;
  }
  if (typeof r.logged !== "boolean" || typeof r.checkIn !== "boolean") return err("Invalid day");
  if (!Array.isArray(r.shared) || r.shared.length > MAX_SHARED_PER_DAY) return err("Invalid shared entries");
  const shared: SharedSpend[] = [];
  for (const s of r.shared as Record<string, unknown>[]) {
    if (!s || typeof s !== "object" || typeof s.id !== "string" || !ENTRY_ID_RE.test(s.id)) return err("Invalid shared entry");
    if (!validateAmountCents(s.amountCents).ok || !isSpendingCategoryId(s.categoryId) || s.date !== date) return err("Invalid shared entry");
    const sub = typeof s.subcategoryId === "string" ? subs.get(s.subcategoryId) : undefined;
    if (s.subcategoryId !== undefined && (!sub || sub.parentId !== s.categoryId)) return err("Invalid shared entry");
    if (!keyCounts(sub?.id ?? s.categoryId)) return err("Spending in a category this challenge doesn't count");
    if (s.note !== undefined && (typeof s.note !== "string" || s.note.length > 500)) return err("Invalid shared entry");
    if (typeof s.createdAt !== "number") return err("Invalid shared entry");
    shared.push({
      id: s.id,
      amountCents: s.amountCents as number,
      categoryId: s.categoryId,
      ...(sub ? { subcategoryId: sub.id } : {}),
      date,
      ...(s.note ? { note: s.note as string } : {}),
      createdAt: s.createdAt,
    });
  }
  return ok({ date, cents, logged: r.logged, checkIn: r.checkIn, shared });
}

/** A stored day's facts for scoring (shared/budget.ts). */
export function dayFacts(day: Pick<GroupSpendingDay, "cents" | "logged" | "checkIn">): { countingCents: number; logged: boolean; checkIn: boolean } {
  return { countingCents: Object.values(day.cents).reduce((a, b) => a + b, 0), logged: day.logged, checkIn: day.checkIn };
}

/** Days in [startDate, endDate): a whole-challenge budget is spread over these. */
export function challengeLengthDays(window: DateWindow): number {
  return Math.round((isoDateToMs(window.endDate) - isoDateToMs(window.startDate)) / DAY_MS);
}

/**
 * The scoring input (shared/budget.ts) for a budget challenge: each member with a budget, their
 * daily allowance, join date (UTC) and stored days. Used by the live board in the browser and
 * by the Worker's weekly snapshot, so both score the same way.
 */
export function budgetMembers(
  members: readonly { userId: string; username: string; joinedAt: number }[],
  budgets: Readonly<Record<string, number>>,
  period: BudgetPeriod,
  window: DateWindow,
  days: readonly ({ userId: string; date: string } & Pick<GroupSpendingDay, "cents" | "logged" | "checkIn">)[],
): BudgetMember[] {
  const byUser = new Map<string, Map<string, DayFacts>>();
  for (const d of days) {
    const mine = byUser.get(d.userId) ?? new Map<string, DayFacts>();
    mine.set(d.date, dayFacts(d));
    byUser.set(d.userId, mine);
  }
  const length = challengeLengthDays(window);
  return members.flatMap((m) => {
    const amountCents = budgets[m.userId];
    if (amountCents === undefined) return [];
    return [{
      userId: m.userId,
      username: m.username,
      dailyAllowanceCents: dailyAllowanceCents({ amountCents, period }, length),
      joinDate: toIsoDate(m.joinedAt),
      days: byUser.get(m.userId) ?? new Map(),
    }];
  });
}

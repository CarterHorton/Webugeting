import { competitionRanks, type MemberRef } from "./leaderboard";
import { addDays, type DateWindow } from "./time";

/**
 * Budget challenge scoring (docs/BUDGET_CHALLENGE.md §5-6), the budget counterpart to
 * leaderboard.ts. Pure: callers turn their stored entries and check-ins into per-day facts.
 *
 * Money: the daily allowance is a fractional number of cents and is carried unrounded
 * through every sum. Only the final budget and spent totals are rounded (to the nearest
 * cent), so a $100 whole-challenge budget over 30 days totals exactly $100.00.
 */

export type BudgetPeriod = "week" | "month" | "challenge";

export interface Budget {
  amountCents: number;
  period: BudgetPeriod;
}

const PERIOD_DAYS: Record<Exclude<BudgetPeriod, "challenge">, number> = { week: 7, month: 365.25 / 12 };

/** Cents per day (fractional). `challengeDays` is the challenge's length, used by "challenge" budgets. */
export function dailyAllowanceCents(budget: Budget, challengeDays: number): number {
  const days = budget.period === "challenge" ? challengeDays : PERIOD_DAYS[budget.period];
  return budget.amountCents / days;
}

/** What one calendar day looks like for one member. A missing day is all zeros/false. */
export interface DayFacts {
  /** Spending on that day in categories the challenge counts, including recurring entries. */
  countingCents: number;
  /** The member entered a spending entry themselves that day (recurring entries never set this). */
  logged: boolean;
  /** The member tapped "No counted spending today". */
  checkIn: boolean;
}

export interface BudgetMember {
  userId: string;
  username: string;
  dailyAllowanceCents: number;
  /** ISO date the member joined; days before it count as the full allowance spent. */
  joinDate: string;
  /** Keyed by ISO date. Days not present have no spending, entry or check-in. */
  days: ReadonlyMap<string, DayFacts>;
}

/** Inclusive ISO dates. */
export interface Span {
  start: string;
  end: string;
}

export interface BudgetScore {
  budgetCents: number;
  spentCents: number;
  /** Percent of the budget left, e.g. 34 or -20. Unrounded; 0 for an empty period. */
  pctLeft: number;
  /** Days with a self-entered spending entry or a check-in. */
  daysLogged: number;
  /** Days with a check-in and no counting spending. */
  noSpendDays: number;
}

const NO_FACTS: DayFacts = { countingCents: 0, logged: false, checkIn: false };

/**
 * Scores one member over `span`. Every day counts at the spending entered for it (recurring
 * entries included); a day with nothing entered counts $0, so a week can be entered all at
 * once, back-dated, before it publishes. Days before the member joined count as the full
 * allowance spent. With `today` (the live board) days after today are left out of the period;
 * without it (an official snapshot) every day of the span counts.
 */
export function scoreMember(member: BudgetMember, span: Span, today?: string): BudgetScore {
  const allowance = member.dailyAllowanceCents;
  let budget = 0;
  let spent = 0;
  let daysLogged = 0;
  let noSpendDays = 0;
  for (let day = span.start; day <= span.end && (today === undefined || day <= today); day = addDays(day, 1)) {
    budget += allowance;
    if (day < member.joinDate) {
      spent += allowance;
      continue;
    }
    const f = member.days.get(day) ?? NO_FACTS;
    if (f.logged || f.checkIn) daysLogged++;
    if (f.checkIn && f.countingCents === 0) noSpendDays++;
    spent += f.countingCents;
  }
  const budgetCents = Math.round(budget);
  const spentCents = Math.round(spent);
  const pctLeft = budgetCents === 0 ? 0 : ((budgetCents - spentCents) * 100) / budgetCents;
  return { budgetCents, spentCents, pctLeft, daysLogged, noSpendDays };
}

export interface BudgetRow extends BudgetScore {
  rank: number;
  userId: string;
  username: string;
}

/**
 * Scores and ranks every member: % left highest first, then more no-spend days; still tied
 * shares the rank ("1224", as on hustle boards). Ties list alphabetically by username.
 */
export function rankBudgetBoard(members: readonly BudgetMember[], span: Span, today?: string): BudgetRow[] {
  return rankRows(members.map((m) => ({ userId: m.userId, username: m.username, ...scoreMember(m, span, today) })));
}

function rankRows(rows: readonly Omit<BudgetRow, "rank">[]): BudgetRow[] {
  const sorted = [...rows].sort(
    (a, b) => b.pctLeft - a.pctLeft || b.noSpendDays - a.noSpendDays || a.username.localeCompare(b.username),
  );
  return competitionRanks(sorted, (a, b) => a.pctLeft === b.pctLeft && a.noSpendDays === b.noSpendDays);
}

/** Rank-1 members with % left above 0. Empty when everyone finished at or over budget. */
export function budgetLeaders(rows: readonly BudgetRow[]): MemberRef[] {
  return rows.filter((r) => r.rank === 1 && r.pctLeft > 0).map(({ userId, username }) => ({ userId, username }));
}

/**
 * The two board spans for the week starting `weekId` (a Sunday), clipped to the challenge:
 * the week itself and the whole challenge up to the week's end. For the live board pass the
 * current week and `today` to rankBudgetBoard, which leaves out days after today.
 */
export function budgetSpans(window: DateWindow, weekId: string): { week: Span; challenge: Span } {
  const lastDay = addDays(window.endDate, -1);
  const weekEnd = addDays(weekId, 6);
  const end = weekEnd < lastDay ? weekEnd : lastDay;
  return {
    week: { start: weekId > window.startDate ? weekId : window.startDate, end },
    challenge: { start: window.startDate, end },
  };
}

/**
 * A published budget board. Rows hold only scores and counting totals: no essential
 * spending, income, notes or category names.
 */
export interface BudgetSnapshot {
  weekId: string;
  /** First and last days covered (inclusive), clipped to the challenge. */
  weekStart: string;
  weekEnd: string;
  publishedAt: number;
  weekly: BudgetRow[];
  /** The whole challenge up to the end of this week. */
  cumulative: BudgetRow[];
  /** Rank 1 with % left above 0; empty when everyone finished at or over budget. */
  leaders: MemberRef[];
  final: boolean;
}

/** Freezes the board for `weekId`. Every day in it is past, so missing days count in full. */
export function buildBudgetSnapshot(
  weekId: string,
  members: readonly BudgetMember[],
  window: DateWindow,
  publishedAt: number,
  final = false,
): BudgetSnapshot {
  const spans = budgetSpans(window, weekId);
  const weekly = rankBudgetBoard(members, spans.week);
  return {
    weekId,
    weekStart: spans.week.start,
    weekEnd: spans.week.end,
    publishedAt,
    weekly,
    cumulative: rankBudgetBoard(members, spans.challenge),
    leaders: budgetLeaders(weekly),
    final,
  };
}

/** A published snapshot with one person removed (account deletion); the rest keep their scores and are re-ranked. */
export function removeFromBudgetSnapshot(snap: BudgetSnapshot, userId: string): BudgetSnapshot {
  const rerank = (rows: readonly BudgetRow[]) => rankRows(rows.filter((r) => r.userId !== userId).map(({ rank: _rank, ...r }) => r));
  const weekly = rerank(snap.weekly);
  return { ...snap, weekly, cumulative: rerank(snap.cumulative), leaders: budgetLeaders(weekly) };
}

/**
 * Whole percents with a real minus sign ("−20%"). A nonzero value never shows as "0%":
 * slightly over budget reads "−1%", so the number agrees with the "over budget" label.
 */
export function formatPctLeft(pctLeft: number): string {
  const whole = Math.round(Math.abs(pctLeft));
  const shown = pctLeft !== 0 && whole === 0 ? 1 : whole;
  return `${pctLeft < 0 ? "\u2212" : ""}${shown}%`;
}

/** The Sunday email's headline for a budget group. */
export function budgetLeaderLine(snap: BudgetSnapshot): string {
  if (snap.leaders.length === 0) return "No leader this week: everyone finished at or over budget.";
  const names = snap.leaders.map((l) => `@${l.username}`).join(" and ");
  return `${names} finished ${formatPctLeft(snap.weekly[0]?.pctLeft ?? 0)} under budget.`;
}

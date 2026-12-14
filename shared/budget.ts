import { competitionRanks, type MemberRef } from "./leaderboard";
import { addDays } from "./time";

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
  /** ISO date the member joined; earlier days count as the full allowance spent. */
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
 * Scores one member over `span`. With `today` (the live board) days after today are left out
 * of the period and today counts at its actual spending so far; without it (an official
 * snapshot) every day of the span is past and final.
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
    const isLogged = f.logged || f.checkIn;
    if (isLogged) daysLogged++;
    if (f.checkIn && f.countingCents === 0) noSpendDays++;
    spent += isLogged || day === today ? f.countingCents : Math.max(allowance, f.countingCents);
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

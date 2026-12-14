import { addDays, weekIdForDate } from "./time";

export interface MemberRef {
  userId: string;
  username: string;
}

export interface LedgerEntry {
  userId: string;
  amountCents: number;
  expenseCents?: number;
  categoryId: string;
  date: string;
}

export interface RankedRow {
  rank: number;
  userId: string;
  username: string;
  totalCents: number;
}

/**
 * Standard competition ranking ("1224"): tied totals share a rank and the next
 * rank skips. Ties are listed alphabetically by username so ordering is stable.
 * Every member appears, including those with $0.
 */
export function rankMembers(members: readonly MemberRef[], totals: ReadonlyMap<string, number>): RankedRow[] {
  const rows = members.map((m) => ({ userId: m.userId, username: m.username, totalCents: totals.get(m.userId) ?? 0 }));
  rows.sort((a, b) => b.totalCents - a.totalCents || a.username.localeCompare(b.username));
  return competitionRanks(rows, (a, b) => a.totalCents === b.totalCents);
}

/**
 * Assigns "1224" ranks to rows already sorted best first: a row tied with the one before it
 * shares its rank, and the next untied row's rank skips past the tie.
 */
export function competitionRanks<T>(sorted: readonly T[], tied: (a: T, b: T) => boolean): (T & { rank: number })[] {
  const ranked: (T & { rank: number })[] = [];
  sorted.forEach((row, i) => {
    const prev = ranked[i - 1];
    const rank = prev && tied(prev, row) ? prev.rank : i + 1;
    ranked.push({ rank, ...row });
  });
  return ranked;
}

export function sumByUser(entries: readonly LedgerEntry[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const e of entries) totals.set(e.userId, (totals.get(e.userId) ?? 0) + e.amountCents);
  return totals;
}

export function sumByCategory(entries: readonly { categoryId: string; amountCents: number }[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const e of entries) totals.set(e.categoryId, (totals.get(e.categoryId) ?? 0) + e.amountCents);
  return totals;
}

export interface CategoryTotal {
  categoryId: string;
  totalCents: number;
}

/** Top N categories by total, ties broken by id for determinism. Zero totals are excluded. */
export function topCategories(totals: ReadonlyMap<string, number>, n = 5): CategoryTotal[] {
  return [...totals.entries()]
    .filter(([, cents]) => cents > 0)
    .map(([categoryId, totalCents]) => ({ categoryId, totalCents }))
    .sort((a, b) => b.totalCents - a.totalCents || a.categoryId.localeCompare(b.categoryId))
    .slice(0, n);
}

/** "earned" ranks by money taken in; "profit" (groups that track expenses) ranks by earned - spent. */
export type RankingMetric = "earned" | "profit";

export function metricFor(trackExpenses: boolean | undefined): RankingMetric {
  return trackExpenses ? "profit" : "earned";
}

/** What one entry contributes to the leaderboard under a metric. Profit can be negative. */
export function scoreCents(e: { amountCents: number; expenseCents?: number }, metric: RankingMetric): number {
  return metric === "profit" ? e.amountCents - (e.expenseCents ?? 0) : e.amountCents;
}

/** Re-expresses entries as their leaderboard score so the generic sum/rank helpers apply. */
export function scoredEntries<T extends LedgerEntry>(entries: readonly T[], metric: RankingMetric): LedgerEntry[] {
  return entries.map((e) => ({ userId: e.userId, categoryId: e.categoryId, date: e.date, amountCents: scoreCents(e, metric) }));
}

export interface WeeklySnapshot {
  weekId: string;
  /** What the totals mean. Older snapshots without it were "earned". */
  metric?: RankingMetric;
  /** First and last entry dates covered (inclusive). */
  weekStart: string;
  weekEnd: string;
  publishedAt: number;
  weekly: RankedRow[];
  cumulative: RankedRow[];
  /** Users holding rank 1 for the week (more than one on a tie). Empty if nobody earned anything. */
  leaders: MemberRef[];
  weeklyCategories: CategoryTotal[];
  final: boolean;
}

/**
 * Builds the frozen leaderboard for `weekId`. The cumulative ranking includes every
 * entry dated on or before the end of the week, so it never counts the future.
 */
export function buildWeeklySnapshot(
  weekId: string,
  members: readonly MemberRef[],
  entries: readonly LedgerEntry[],
  publishedAt: number,
  final = false,
  metric: RankingMetric = "earned",
): WeeklySnapshot {
  const weekEnd = addDays(weekId, 6);
  const scored = scoredEntries(entries, metric);
  const inWeek = scored.filter((e) => weekIdForDate(e.date) === weekId);
  const upToWeek = scored.filter((e) => e.date <= weekEnd);
  const weekly = rankMembers(members, sumByUser(inWeek));
  const cumulative = rankMembers(members, sumByUser(upToWeek));
  const leaders = weekly
    .filter((r) => r.rank === 1 && r.totalCents > 0)
    .map(({ userId, username }) => ({ userId, username }));
  return {
    weekId,
    metric,
    weekStart: weekId,
    weekEnd,
    publishedAt,
    weekly,
    cumulative,
    leaders,
    weeklyCategories: topCategories(sumByCategory(inWeek), 50),
    final,
  };
}

/**
 * A published snapshot with one person removed, for account deletion. Remaining people keep
 * their totals and are re-ranked; the week's category totals are recomputed from the entries
 * that remain, so none of the removed person's money is left in it.
 */
export function removeFromSnapshot(snap: WeeklySnapshot, userId: string, remainingEntries: readonly LedgerEntry[]): WeeklySnapshot {
  const metric = snap.metric ?? "earned";
  const rerank = (rows: readonly RankedRow[]) => {
    const kept = rows.filter((r) => r.userId !== userId);
    return rankMembers(kept, new Map(kept.map((r) => [r.userId, r.totalCents])));
  };
  const weekly = rerank(snap.weekly);
  const inWeek = scoredEntries(remainingEntries, metric).filter((e) => e.userId !== userId && weekIdForDate(e.date) === snap.weekId);
  return {
    ...snap,
    weekly,
    cumulative: rerank(snap.cumulative),
    leaders: weekly.filter((r) => r.rank === 1 && r.totalCents > 0).map(({ userId: id, username }) => ({ userId: id, username })),
    weeklyCategories: topCategories(sumByCategory(inWeek), 50),
  };
}

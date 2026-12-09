import {
  rankMembers,
  scoredEntries,
  sumByCategory,
  sumByUser,
  topCategories,
  type CategoryTotal,
  type RankedRow,
  type RankingMetric,
} from "../../../shared/leaderboard";
import { weekIdForDate } from "../../../shared/time";
import type { GroupEntry, GroupMember } from "../../../shared/types";

/**
 * Client-side computations. These run in the browser on data the user is already
 * allowed to see, so the Worker doesn't have to (offloading work to the front end).
 */

/** Today's date in the user's own time zone as YYYY-MM-DD. */
export function localToday(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Unofficial standings for the week in progress, from the group's entry feed, scored like the official board. */
export function liveWeekStandings(
  entries: readonly GroupEntry[],
  members: readonly GroupMember[],
  today: string,
  metric: RankingMetric = "earned",
): RankedRow[] {
  const week = weekIdForDate(today);
  const thisWeek = entries.filter((e) => weekIdForDate(e.date) === week);
  return rankMembers(members, sumByUser(scoredEntries(thisWeek, metric)));
}

export function categoryBreakdown(entries: readonly { categoryId: string; amountCents: number }[]): CategoryTotal[] {
  return topCategories(sumByCategory(entries), 50);
}

export function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}

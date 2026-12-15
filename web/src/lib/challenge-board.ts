import type { BudgetRow } from "../../../shared/budget";
import type { ChallengeType } from "../../../shared/challenge";
import type { RankedRow } from "../../../shared/leaderboard";
import { formatCents } from "../../../shared/money";
import { isoDateToMs } from "../../../shared/time";
import type { GroupStatus } from "../../../shared/types";
import { gapText } from "./standings";

/** One member's column on a challenge's vertical-bar leaderboard. */
export interface VBar {
  userId: string;
  username: string;
  rank: number;
  /** What the bar measures: cents earned (hustle) or % of budget used (budget). */
  value: number;
  /** Bar height, 0–100, as a share of the chart's scale. */
  height: number;
  /** The value, short enough to sit above a narrow bar: "$118", "$1.2K" or "62%". */
  label: string;
  /** The value in full, for screen readers and lists: "$118.00" or "62% used". */
  full: string;
  /** Budget boards: past 100% of the member's budget. */
  over: boolean;
  mine: boolean;
}

export interface VBarChart {
  type: ChallengeType;
  bars: VBar[];
  lowerIsBetter: boolean;
  /** Budget boards: where 100% of the budget sits on the scale, 0–100. */
  cap: { height: number; label: string } | null;
}

/** Money short enough for a bar's label: "$118", "$12K", "$1.2M". */
export function shortMoney(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const dollars = Math.abs(cents) / 100;
  const short = (n: number, unit: string) => `${n < 10 ? Math.floor(n * 10) / 10 : Math.floor(n)}${unit}`;
  if (dollars >= 1_000_000) return `${sign}$${short(dollars / 1_000_000, "M")}`;
  if (dollars >= 1_000) return `${sign}$${short(dollars / 1_000, "K")}`;
  return `${sign}$${Math.round(dollars)}`;
}

/** Heights relative to the tallest of the bars and the cap; losses draw as empty bars. */
function scale(values: number[], cap: number | null): (v: number) => number {
  const top = Math.max(0, cap ?? 0, ...values);
  return (v) => (top > 0 ? Math.round((Math.max(0, v) / top) * 1000) / 10 : 0);
}

/** Hustle boards: money earned (or profit), rank 1 on the left, higher is better. */
export function hustleBars(rows: readonly RankedRow[], myId: string): VBarChart {
  const h = scale(rows.map((r) => r.totalCents), null);
  return {
    type: "hustle",
    lowerIsBetter: false,
    cap: null,
    bars: rows.map((r) => ({
      userId: r.userId,
      username: r.username,
      rank: r.rank,
      value: r.totalCents,
      height: h(r.totalCents),
      label: shortMoney(r.totalCents),
      full: formatCents(r.totalCents),
      over: false,
      mine: r.userId === myId,
    })),
  };
}

/**
 * Budget boards: % of each member's own budget used, so shared and personal budgets compare.
 * Lower is better; the dashed cap line marks 100%.
 */
export function budgetBars(rows: readonly BudgetRow[], myId: string): VBarChart {
  const used = rows.map((r) => 100 - r.pctLeft);
  const h = scale(used, 100);
  return {
    type: "budget",
    lowerIsBetter: true,
    cap: { height: h(100), label: "100% of budget" },
    bars: rows.map((r, i) => ({
      userId: r.userId,
      username: r.username,
      rank: r.rank,
      value: used[i] ?? 0,
      height: h(used[i] ?? 0),
      label: `${Math.round(used[i] ?? 0)}%`,
      full: `${Math.round(used[i] ?? 0)}% used`,
      over: (used[i] ?? 0) > 100,
      mine: r.userId === myId,
    })),
  };
}

export interface Tile {
  value: string;
  label: string;
  accent?: boolean;
}

/** Days left in the challenge, counting today; or how long until it starts; or that it ended. */
export function timeLeft(group: { startDate: string; endDate: string; status: GroupStatus }, today: string): Tile {
  const days = (from: string, to: string) => Math.round((isoDateToMs(to) - isoDateToMs(from)) / 86_400_000);
  if (group.status === "archived" || today > group.endDate) return { value: "Ended", label: group.endDate };
  if (today < group.startDate) return { value: `${days(today, group.startDate)}d`, label: "until it starts" };
  return { value: `${days(today, group.endDate) + 1}d`, label: "left" };
}

/** Your rank, and your gap to the next person down (or, in last place, the person above). */
export function challengeTiles(chart: VBarChart, myId: string): Tile[] {
  const at = chart.bars.findIndex((b) => b.userId === myId);
  const me = chart.bars[at];
  if (!me) return [];
  const tiles: Tile[] = [{ value: `#${me.rank}`, label: `your rank of ${chart.bars.length}`, accent: true }];
  const below = chart.bars[at + 1];
  const above = chart.bars[at - 1];
  const rival = below ?? above;
  if (!rival) return tiles;
  // Bars measure "lower is better" on budget boards; the gap is always a positive distance.
  const gap = Math.abs(rival.value - me.value);
  if (gap === 0) return [...tiles, { value: "Tied", label: `with #${rival.rank}` }];
  const amount = gapText(chart.type, gap);
  return [...tiles, below ? { value: amount, label: `lead over #${below.rank}` } : { value: amount, label: `behind #${rival.rank}` }];
}

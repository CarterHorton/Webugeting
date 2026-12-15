import { formatPctLeft, type BudgetRow } from "../../../shared/budget";
import type { ChallengeType } from "../../../shared/challenge";
import type { RankedRow } from "../../../shared/leaderboard";
import { formatCents } from "../../../shared/money";

/**
 * One member's place on a live board, whatever the challenge type: budget boards score by % of
 * budget left, hustle boards by money earned (or profit). Higher `score` is always better.
 */
export interface Standing {
  userId: string;
  username: string;
  rank: number;
  score: number;
  /** The score as members read it: "34%" or "$120.00". */
  shown: string;
}

/** A challenge's live board, as Home, Challenges and the post-log rank check show it. */
export interface LiveBoard {
  groupId: string;
  groupName: string;
  type: ChallengeType;
  /** What the board covers, e.g. "so far" or "this week". */
  span: string;
  rows: Standing[];
}

export function budgetStandings(rows: readonly BudgetRow[]): Standing[] {
  return rows.map((r) => ({ userId: r.userId, username: r.username, rank: r.rank, score: r.pctLeft, shown: `${formatPctLeft(r.pctLeft)} left` }));
}

export function hustleStandings(rows: readonly RankedRow[]): Standing[] {
  return rows.map((r) => ({ userId: r.userId, username: r.username, rank: r.rank, score: r.totalCents, shown: formatCents(r.totalCents) }));
}

/** The gap between two scores, in the board's own unit. */
export function gapText(type: ChallengeType, gap: number): string {
  if (type === "hustle") return formatCents(Math.abs(gap));
  const points = Math.round(Math.abs(gap) * 10) / 10;
  return `${points} point${points === 1 ? "" : "s"}`;
}

/**
 * Up to `size` rows around `myId`, so a pinned card shows you and the people next to you rather
 * than only the top of a long board. Falls back to the top rows when you aren't on it.
 */
export function rowsAround(rows: readonly Standing[], myId: string, size = 3): Standing[] {
  const at = rows.findIndex((r) => r.userId === myId);
  if (at < 0 || rows.length <= size) return rows.slice(0, size);
  const start = Math.min(Math.max(0, at - Math.floor(size / 2)), rows.length - size);
  return rows.slice(start, start + size);
}

export interface RankCheck {
  /** "Up to #1 of 5", "Still #2 of 5", "Down to #3 of 5" or "Doesn't count toward …". */
  headline: string;
  /** The nearest rival, e.g. "@maya is 3.5 points behind you." Empty when you're alone. */
  detail: string;
  /** Whether the log changed your score on this board at all. */
  counted: boolean;
}

/**
 * What a new log did to your place on one board: compares the board from before the log with the
 * board after it. Only the rank and the closest rival are read out, never anyone's full totals
 * beyond what the board already shows.
 */
export function rankCheck(board: LiveBoard, before: readonly Standing[] | null, myId: string): RankCheck | null {
  const rows = board.rows;
  const me = rows.find((r) => r.userId === myId);
  if (!me) return null;
  const was = before?.find((r) => r.userId === myId);
  const of = rows.length;
  const counted = !was || was.score !== me.score;
  if (!counted) return { headline: `Doesn't change ${board.groupName}`, detail: `You're still #${me.rank} of ${of}.`, counted };

  const place = `#${me.rank} of ${of}`;
  const headline = !was || was.rank === me.rank ? `Still ${place}` : me.rank < was.rank ? `Up to ${place}` : `Down to ${place}`;
  return { headline, detail: rivalLine(board.type, rows, me), counted };
}

function rivalLine(type: ChallengeType, rows: readonly Standing[], me: Standing): string {
  const others = rows.filter((r) => r.userId !== me.userId);
  if (others.length === 0) return "";
  const tied = others.find((r) => r.score === me.score);
  if (tied) return `You're tied with @${tied.username}.`;
  // The person just behind you is the threat; when nobody is, the person just ahead is the target.
  const behind = others.filter((r) => r.score < me.score).sort((a, b) => b.score - a.score)[0];
  if (behind) return `@${behind.username} is ${gapText(type, me.score - behind.score)} behind you.`;
  const ahead = others.filter((r) => r.score > me.score).sort((a, b) => a.score - b.score)[0];
  return ahead ? `@${ahead.username} is ${gapText(type, ahead.score - me.score)} ahead.` : "";
}

import type { ChallengeType } from "../../../shared/challenge";
import { metricFor } from "../../../shared/leaderboard";
import type { GroupDetail, GroupEntry, GroupSpendingData, GroupSummary } from "../../../shared/types";
import { api } from "../api";
import { liveBudgetBoards } from "./budget-board";
import { budgetStandings, hustleStandings, type LiveBoard } from "./standings";
import { liveWeekStandings, localToday } from "./stats";

/**
 * The live board of every active challenge (of `types`, when given), built in the browser from the
 * same data the challenge page uses. Budget boards cover the challenge so far; hustle boards cover
 * this week, as their "This week so far" card does. Unofficial until Sunday's snapshot.
 */
export async function loadLiveBoards(types?: readonly ChallengeType[], groups?: readonly GroupSummary[]): Promise<LiveBoard[]> {
  const list = groups ?? (await api<GroupSummary[]>("/groups"));
  const live = list.filter((g) => g.status === "active" && (!types || types.includes(g.type)));
  const boards = await Promise.all(live.map((g) => loadBoard(g.id)));
  return boards.filter((b): b is LiveBoard => b !== null);
}

async function loadBoard(groupId: string): Promise<LiveBoard | null> {
  const today = localToday();
  const group = await api<GroupDetail>(`/groups/${groupId}`);
  const base = { groupId, groupName: group.name, type: group.type };
  if (group.type === "budget") {
    const data = await api<GroupSpendingData>(`/groups/${groupId}/spending`);
    const boards = liveBudgetBoards(group, data, today);
    return boards ? { ...base, span: "so far", rows: budgetStandings(boards.challenge) } : null;
  }
  const entries = await api<GroupEntry[]>(`/groups/${groupId}/entries`);
  return { ...base, span: "this week", rows: hustleStandings(liveWeekStandings(entries, group.members, today, metricFor(group.trackExpenses))) };
}

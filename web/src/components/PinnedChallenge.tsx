import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { GroupSummary } from "../../../shared/types";
import { loadLiveBoards } from "../lib/live-boards";
import { rowsAround, type LiveBoard } from "../lib/standings";
import { StandingRows, useLogSheet } from "./LogSheet";

/**
 * Home's pinned live challenge: where you stand and who's next to you, one tap from the full
 * board. Hidden when you're in no live challenge. The first live challenge is pinned; the rest
 * are a link away on the Challenges tab.
 */
export function PinnedChallenge({ myId, groups }: { myId: string; groups: readonly GroupSummary[] | null }) {
  const { version } = useLogSheet();
  const [boards, setBoards] = useState<LiveBoard[]>([]);

  useEffect(() => {
    if (!groups) return;
    loadLiveBoards(undefined, groups).then(setBoards, () => setBoards([]));
  }, [groups, version]);

  const board = boards.find((b) => b.rows.some((r) => r.userId === myId));
  if (!board) return null;
  const mine = board.rows.find((r) => r.userId === myId);
  const more = boards.length - 1;

  return (
    <section className="card pinned" aria-labelledby="pinned-title">
      <div className="row spread">
        <h2 id="pinned-title">{board.groupName}</h2>
        <span className="badge active">Live</span>
      </div>
      <p className="muted">
        You're <strong className="pinned-rank">#{mine?.rank} of {board.rows.length}</strong> {board.span}
      </p>
      <StandingRows rows={rowsAround(board.rows, myId)} myId={myId} />
      <div className="row spread pinned-links">
        <Link to={`/groups/${board.groupId}`}>Full leaderboard →</Link>
        {more > 0 && <Link to="/challenges" className="small">{more} more live</Link>}
      </div>
    </section>
  );
}

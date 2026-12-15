import { Link } from "react-router-dom";
import type { RankedRow } from "../../../shared/leaderboard";
import { formatCents } from "../../../shared/money";

export function RankTable({
  rows,
  highlightUserId,
  caption,
  valueLabel = "Earned",
}: {
  rows: readonly RankedRow[];
  highlightUserId?: string;
  caption: string;
  valueLabel?: string;
}) {
  return (
    <div className="table-scroll">
      <table className="ranks">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">Member</th>
            <th scope="col" className="num">{valueLabel}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.userId} className={r.userId === highlightUserId ? "me" : ""}>
              <td>{r.rank === 1 && r.totalCents > 0 ? "🏆 1" : r.rank}</td>
              <td>
                <Link to={`/u/${r.username}`}>@{r.username}</Link>
              </td>
              <td className="num">{formatCents(r.totalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

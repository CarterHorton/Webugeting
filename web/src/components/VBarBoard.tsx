import { useState, type ReactNode } from "react";
import type { VBarChart } from "../lib/challenge-board";
import { rowsAround, type Standing } from "../lib/standings";
import { StandingRows } from "./LogSheet";

/** How crowded the chart is: decides (with the chart's width, in CSS) which labels fit. */
function density(n: number): "few" | "mid" | "many" | "crowd" {
  return n <= 4 ? "few" : n <= 8 ? "mid" : n <= 16 ? "many" : "crowd";
}

/**
 * A challenge's leaderboard as vertical bars, rank 1 on the left (CachedOut flow redesign).
 * With a few members every bar carries its value and name; with many, only the bars and ranks
 * fit on a phone, so an "Around you" list follows the chart.
 */
export function VBarBoard({
  chart,
  caption,
  myId,
  table,
}: {
  chart: VBarChart;
  caption: string;
  myId: string;
  /** The same board as a table, with every column (days logged, no-spend days…), behind "Full table". */
  table?: ReactNode;
}) {
  const [all, setAll] = useState(false);
  const size = density(chart.bars.length);
  const standings: Standing[] = chart.bars.map((b) => ({ userId: b.userId, username: b.username, rank: b.rank, score: b.value, shown: b.full }));
  const listed = all ? standings : rowsAround(standings, myId);

  return (
    <figure className={`vbars ${size}`}>
      <figcaption className="vbars-head">
        <span className="vbars-caption">{caption}</span>
        <span className="vbars-key">
          <span className="eyebrow">{chart.lowerIsBetter ? "Lower is better" : "Higher is better"}</span>
          {chart.cap && (
            <span className="vbars-cap-key">
              <span aria-hidden="true" className="vbars-cap-swatch" />
              {chart.cap.label}
            </span>
          )}
        </span>
      </figcaption>
      {chart.bars.length === 0 ? (
        <p className="muted">Nobody on the board yet.</p>
      ) : (
        <div className="vbars-scroll">
          <ol className="vbars-cols" style={{ ["--cols" as string]: chart.bars.length }}>
            {chart.bars.map((b) => (
              <li key={b.userId} className={[b.mine && "mine", b.over && "over"].filter(Boolean).join(" ") || undefined}>
                <span className="sr-only">
                  {`#${b.rank} ${b.mine ? "You" : `@${b.username}`}: ${b.full}${b.over ? ", over budget" : ""}`}
                </span>
                <div className="vbar-plot" aria-hidden="true">
                  {chart.cap && <span className="vbar-cap" style={{ bottom: `calc(${chart.cap.height}% * 0.85)` }} />}
                  <span className="vbar-value mono" title={b.full}>{b.label}</span>
                  <span className="vbar" style={{ height: `calc(${b.height}% * 0.85)` }} />
                </div>
                <div className="vbar-who" aria-hidden="true">
                  <span className="vbar-rank mono">{b.rank}</span>
                  <span className="avatar vbar-avatar">{b.username.slice(0, 2).toUpperCase()}</span>
                  <span className="vbar-name">{b.mine ? "You" : `@${b.username}`}</span>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
      {size !== "few" && chart.bars.length > 0 && (
        <div className="vbars-around">
          <div className="row spread">
            <span className="eyebrow">{all ? "Everyone" : "Around you"}</span>
            {standings.length > listed.length || all ? (
              <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? "Show less" : `All ${standings.length} →`}
              </button>
            ) : null}
          </div>
          <StandingRows rows={listed} myId={myId} />
        </div>
      )}
      {table && chart.bars.length > 0 && (
        <details className="vbars-table">
          <summary>Full table</summary>
          {table}
        </details>
      )}
    </figure>
  );
}

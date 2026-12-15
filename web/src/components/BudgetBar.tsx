import { useEffect, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { formatPctLeft, type BudgetRow } from "../../../shared/budget";
import { formatCents } from "../../../shared/money";
import { prefersStillMotion } from "../lib/motion";

/**
 * The worst (lowest) % left this device has shown for each bar, so the over-budget
 * animation plays once and again only when a row gets worse.
 */
export interface SeenStore {
  worst(rowKey: string): number | undefined;
  record(rowKey: string, pctLeft: number): void;
}

const SEEN_KEY = "wb-budget-seen";
const SEEN_LIMIT = 500;

function readSeen(): Record<string, number> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** Keeps the last SEEN_LIMIT rows in localStorage; with storage off, every visit is a first sight. */
export function localSeenStore(): SeenStore {
  return {
    worst: (rowKey) => {
      const v = readSeen()[rowKey];
      return typeof v === "number" ? v : undefined;
    },
    record: (rowKey, pctLeft) => {
      const all = readSeen();
      delete all[rowKey];
      all[rowKey] = pctLeft;
      const keys = Object.keys(all);
      for (const k of keys.slice(0, Math.max(0, keys.length - SEEN_LIMIT))) delete all[k];
      try {
        localStorage.setItem(SEEN_KEY, JSON.stringify(all));
      } catch {
        // Storage can be off (private mode); the bar just animates again next time.
      }
    },
  };
}

const defaultSeen = localSeenStore();

/**
 * One member's share of budget used, with % left as text. Over budget (pctLeft < 0) the bar
 * turns red, cracks at 100%, and the overflow breaks out of the track into space reserved
 * beside it: it grows with how far over (full width at 100% over) and never past that space,
 * so it can't cover names, numbers or the next row.
 *
 * `rowKey` identifies the row for the animation memory; include the group, board (week id
 * or "challenge") and user, e.g. "g1:2026-12-06:u2".
 */
export function BudgetBar({
  pctLeft,
  rowKey,
  seen = defaultSeen,
  reduceMotion,
}: {
  pctLeft: number;
  rowKey: string;
  seen?: SeenStore;
  /** Defaults to the Appearance setting and the device's prefers-reduced-motion. */
  reduceMotion?: boolean;
}) {
  const over = pctLeft < 0;
  const still = reduceMotion ?? prefersStillMotion();
  const [shown, setShown] = useState<{ rowKey: string; pctLeft: number; animate: boolean } | null>(null);
  let decision = shown;
  if (!decision || decision.rowKey !== rowKey || decision.pctLeft !== pctLeft) {
    const worst = seen.worst(rowKey);
    decision = { rowKey, pctLeft, animate: over && !still && (worst === undefined || pctLeft < worst) };
    setShown(decision);
  }

  useEffect(() => {
    const worst = seen.worst(rowKey);
    if (pctLeft < 0 && (worst === undefined || pctLeft < worst)) seen.record(rowKey, pctLeft);
  }, [seen, rowKey, pctLeft]);

  const used = Math.max(0, 100 - pctLeft);
  const className = ["budget-bar", over && "over", over && decision.animate && "animate"].filter(Boolean).join(" ");
  return (
    <div className={className}>
      <span className="budget-bar-lane" aria-hidden="true">
        <span className="budget-bar-track">
          <span className="budget-bar-fill" style={{ width: `${Math.min(100, used)}%` }} />
          {over && <span className="budget-bar-crack" />}
          {over && (
            <span className="budget-bar-overflow" style={{ "--overflow": String(Math.min(1, -pctLeft / 100)) } as CSSProperties} />
          )}
        </span>
      </span>
      <span className="budget-bar-value">
        {formatPctLeft(pctLeft)}
        {over && <span className="budget-bar-flag">over budget</span>}
      </span>
    </div>
  );
}

/** A budget board from already-scored rows (rankBudgetBoard or a snapshot). No fetching. */
export function BudgetBoard({
  rows,
  caption,
  rowKeyPrefix,
  highlightUserId,
  seen,
  reduceMotion,
}: {
  rows: readonly BudgetRow[];
  caption: string;
  /** Group and board, e.g. "g1:2026-12-06" or "g1:challenge"; the user id is appended per row. */
  rowKeyPrefix: string;
  highlightUserId?: string;
  seen?: SeenStore;
  reduceMotion?: boolean;
}) {
  return (
    <div className="table-scroll">
      <table className="ranks budget-board">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">Member</th>
            <th scope="col">% left</th>
            <th scope="col" className="num">Spent / budget</th>
            <th scope="col" className="num">Days logged</th>
            <th scope="col" className="num">No-spend days</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.userId} className={r.userId === highlightUserId ? "me" : ""}>
              <td>{r.rank === 1 && r.pctLeft > 0 ? "🏆 1" : r.rank}</td>
              <th scope="row">
                <Link to={`/u/${r.username}`}>@{r.username}</Link>
              </th>
              <td className="budget-board-bar">
                <BudgetBar pctLeft={r.pctLeft} rowKey={`${rowKeyPrefix}:${r.userId}`} seen={seen} reduceMotion={reduceMotion} />
              </td>
              <td className="num">
                {formatCents(r.spentCents)} / {formatCents(r.budgetCents)}
              </td>
              <td className="num">{r.daysLogged}</td>
              <td className="num">{r.noSpendDays}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

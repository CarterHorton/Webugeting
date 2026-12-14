import { categoryLabel, type Category } from "../../../shared/categories";
import type { CategoryTotal } from "../../../shared/leaderboard";
import { formatCents } from "../../../shared/money";
import { percentOf } from "../lib/stats";

/**
 * Earnings by category as a labeled bar list (name, bar, amount, share).
 * Chosen over a pie chart: bars let people compare close values at a glance, and
 * every value is printed as text so nothing relies on color alone.
 */
export function CategoryBars({
  data,
  custom = [],
  showAmounts = true,
  caption,
  labelFor = (id) => categoryLabel(id, custom),
  emptyText = "No earnings logged yet.",
}: {
  data: readonly CategoryTotal[];
  custom?: readonly Category[];
  showAmounts?: boolean;
  caption?: string;
  /** Defaults to hustle (earnings) category names. */
  labelFor?: (categoryId: string) => string;
  emptyText?: string;
}) {
  if (data.length === 0) return <p className="muted">{emptyText}</p>;
  const total = data.reduce((s, d) => s + d.totalCents, 0);
  const max = Math.max(...data.map((d) => d.totalCents));
  return (
    <figure className="bars">
      {caption && <figcaption className="muted">{caption}</figcaption>}
      <ul>
        {data.map((d) => {
          const label = labelFor(d.categoryId);
          const pct = percentOf(d.totalCents, total);
          return (
            <li key={d.categoryId} title={`${label}: ${formatCents(d.totalCents)} (${pct}%)`}>
              <span className="bar-label">{label}</span>
              <span className="bar-track" aria-hidden="true">
                <span className="bar-fill" style={{ width: `${Math.max(2, (d.totalCents / max) * 100)}%` }} />
              </span>
              <span className="bar-value">
                {showAmounts ? formatCents(d.totalCents) : ""} <span className="muted">{pct}%</span>
              </span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

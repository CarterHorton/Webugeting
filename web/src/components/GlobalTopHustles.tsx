import { useEffect, useState } from "react";
import type { GlobalStats } from "../../../shared/types";
import { api } from "../api";
import { CategoryBars } from "./CategoryBars";

/** The app-wide top 5 hustles by profit, refreshed by the daily cron. */
export function GlobalTopHustles() {
  const [stats, setStats] = useState<GlobalStats | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api<GlobalStats>("/global/top-categories").then(setStats, () => setFailed(true));
  }, []);

  return (
    <section className="card">
      <h2>Top 5 most profitable side hustles</h2>
      {failed && <p className="error">Couldn't load the global leaderboard.</p>}
      {stats && stats.top.length === 0 && (
        <p className="muted">
          This shows up once enough people have logged earnings to keep everyone's numbers anonymous.
        </p>
      )}
      {stats && stats.top.length > 0 && (
        <>
          <CategoryBars data={stats.top} caption={`Across everyone on CachedOut, last ${stats.windowDays} days`} />
          <p className="muted small">
            {stats.updatedAt ? `Updated ${new Date(stats.updatedAt).toLocaleString()} · refreshes daily` : "First update arrives at 09:00 UTC."}
          </p>
        </>
      )}
    </section>
  );
}

import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { GlobalStats } from "../../../shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { CategoryBars } from "../components/CategoryBars";

export function Home() {
  const { me } = useAuth();
  const [stats, setStats] = useState<GlobalStats | null>(null);
  const [failed, setFailed] = useState(false);
  const [params] = useSearchParams();

  useEffect(() => {
    api<GlobalStats>("/global/top-categories").then(setStats, () => setFailed(true));
  }, []);

  return (
    <>
      {params.get("deleted") === "1" && <p role="status" className="card">Your account has been deleted.</p>}
      <section className="hero">
        <h1>Out-hustle your friends.</h1>
        <p>
          Start a side-gig challenge, invite your crew, log what you earn each day, and see who tops the leaderboard every
          Sunday morning.
        </p>
        <div className="row">
          {me ? (
            <>
              <Link className="button" to="/dashboard">Log today's earnings</Link>
              <Link className="button secondary" to="/groups/new">Start a challenge</Link>
            </>
          ) : (
            <>
              <Link className="button" to="/register">Create an account</Link>
              <Link className="button secondary" to="/login">Sign in</Link>
            </>
          )}
        </div>
      </section>

      <section className="card">
        <h2>Top 5 most profitable side hustles</h2>
        {failed && <p className="error">Couldn't load the global leaderboard.</p>}
        {stats && (
          <>
            <CategoryBars data={stats.top} caption={`Across everyone on Hustle Board, last ${stats.windowDays} days`} />
            <p className="muted small">
              {stats.updatedAt ? `Updated ${new Date(stats.updatedAt).toLocaleString()} · refreshes daily` : "First update arrives at 09:00 UTC."}
            </p>
          </>
        )}
      </section>
    </>
  );
}

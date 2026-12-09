import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { categoryLabel } from "../../../shared/categories";
import { formatCents } from "../../../shared/money";
import type { PublicProfile } from "../../../shared/privacy";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { CategoryBars } from "../components/CategoryBars";
import { FriendActions } from "../components/FriendActions";

export function Profile() {
  const { username = "" } = useParams();
  const { me } = useAuth();
  const [p, setP] = useState<PublicProfile | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setP(null);
    setError("");
    api<PublicProfile>(`/users/${encodeURIComponent(username)}`).then(setP, (e) => setError(errorText(e)));
  }, [username]);

  if (error) return <p className="error">{error}</p>;
  if (!p) return <p className="muted">Loading…</p>;
  const isMe = me?.username === p.username;
  const nothingShared = !p.displayName && !p.bio && p.totalCents === undefined && !p.categories && !p.groups && !p.recentNotes;

  return (
    <>
      <section className="card">
        <h1>{p.displayName ?? `@${p.username}`}</h1>
        {p.displayName && <p className="muted">@{p.username}</p>}
        {p.bio && <p>{p.bio}</p>}
        <p className="muted small">Member since {new Date(p.joinedAt).toLocaleDateString()}</p>
        {p.totalCents !== undefined && (
          <div className="stat">
            <span className="stat-value">{formatCents(p.totalCents)}</span>
            <span className="stat-label">Earned on Hustle Board</span>
          </div>
        )}
        {me && !isMe && <FriendActions username={p.username} />}
        {nothingShared && <p className="muted">{isMe ? "Your profile is private. Choose what to share in " : "This profile is private."}{isMe && <Link to="/settings">Settings</Link>}</p>}
      </section>
      {p.categories && (
        <section className="card">
          <h2>Earnings by category</h2>
          <CategoryBars data={p.categories} showAmounts={p.totalCents !== undefined} />
        </section>
      )}
      {p.groups && p.groups.length > 0 && (
        <section className="card">
          <h2>Challenges</h2>
          <ul className="list">{p.groups.map((g) => <li key={g.id}>{g.name}</li>)}</ul>
        </section>
      )}
      {p.recentNotes && p.recentNotes.length > 0 && (
        <section className="card">
          <h2>Recent hustles</h2>
          <ul className="feed">
            {p.recentNotes.map((n, i) => (
              <li key={i}>
                <div className="muted small">
                  {n.date} · {categoryLabel(n.categoryId)}
                  {n.amountCents !== undefined && ` · ${formatCents(n.amountCents)}`}
                </div>
                <blockquote>{n.note}</blockquote>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

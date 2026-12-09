import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { GroupSummary } from "../../../shared/types";
import { api, errorText } from "../api";
import { useAuth } from "../auth";

export function Join() {
  const { code = "" } = useParams();
  const { me, loading } = useAuth();
  const navigate = useNavigate();
  const [group, setGroup] = useState<(GroupSummary & { description: string }) | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<GroupSummary & { description: string }>(`/invites/${encodeURIComponent(code)}`).then(setGroup, (e) => setError(errorText(e)));
  }, [code]);

  async function join() {
    try {
      const g = await api<GroupSummary>(`/invites/${encodeURIComponent(code)}/join`, { body: {} });
      navigate(`/groups/${g.id}`);
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (error) return <section className="card narrow"><p className="error">{error}</p></section>;
  if (!group || loading) return <p className="muted">Loading…</p>;
  const next = encodeURIComponent(`/join/${code}`);

  return (
    <section className="card narrow">
      <p className="muted">You're invited to join</p>
      <h1>{group.name}</h1>
      {group.description && <p>{group.description}</p>}
      <p className="muted">
        {group.startDate} → {group.endDate} · {group.memberCount} member{group.memberCount === 1 ? "" : "s"}
      </p>
      {me ? (
        <button onClick={join}>Join challenge</button>
      ) : (
        <div className="row">
          <Link className="button" to={`/register?next=${next}`}>Create account to join</Link>
          <Link className="button secondary" to={`/login?next=${next}`}>Sign in</Link>
        </div>
      )}
    </section>
  );
}

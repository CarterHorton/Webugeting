import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { GroupSummary, SocialSummary } from "../../../shared/types";
import { api, errorText } from "../api";

/** Friend requests and challenge invites waiting on the signed-in user. Hidden when there are none. */
export function InvitesCard({ social, onChange }: { social: SocialSummary | null; onChange: () => Promise<void> }) {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  if (!social || (social.groupInvites.length === 0 && social.incoming.length === 0)) return null;

  async function run(action: () => Promise<unknown>) {
    setError("");
    try {
      await action();
      await onChange();
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <section className="card highlight">
      <h2>Waiting on you</h2>
      <ul className="list">
        {social.groupInvites.map((i) => (
          <li key={i.groupId} className="row spread">
            <span>
              <Link to={`/u/${i.fromUsername}`}>@{i.fromUsername}</Link> invited you to <strong>{i.groupName}</strong>
            </span>
            <span className="row">
              <button
                onClick={() =>
                  run(async () => {
                    const g = await api<GroupSummary>(`/me/group-invites/${i.groupId}/accept`, { body: {} });
                    navigate(`/groups/${g.id}`);
                  })
                }
              >
                Join
              </button>
              <button className="link" onClick={() => run(() => api(`/me/group-invites/${i.groupId}`, { method: "DELETE" }))}>Dismiss</button>
            </span>
          </li>
        ))}
        {social.incoming.length > 0 && (
          <li>
            <Link to="/friends">
              {social.incoming.length} friend request{social.incoming.length === 1 ? "" : "s"}
            </Link>
          </li>
        )}
      </ul>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

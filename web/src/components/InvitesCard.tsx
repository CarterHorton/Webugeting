import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { GroupInvite, GroupSummary, SocialSummary } from "../../../shared/types";
import { api, errorText } from "../api";
import { JoinBudget, joinBody, needsOwnBudget } from "./JoinBudget";

/** Friend requests and challenge invites waiting on the signed-in user. Hidden when there are none. */
export function InvitesCard({ social, onChange }: { social: SocialSummary | null; onChange: () => Promise<void> }) {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  /** A budget challenge with personal budgets waiting for the joiner's amount. */
  const [asking, setAsking] = useState<{ invite: GroupInvite; group: GroupSummary } | null>(null);
  const [amount, setAmount] = useState("");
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

  async function accept(groupId: string, body: Record<string, unknown>) {
    const g = await api<GroupSummary>(`/me/group-invites/${groupId}/accept`, { body });
    navigate(`/groups/${g.id}`);
  }

  /** Looks at the challenge first: budget challenges with personal budgets ask for the amount. */
  async function join(invite: GroupInvite) {
    const group = await api<GroupSummary>(`/me/group-invites/${invite.groupId}`);
    if (needsOwnBudget(group.budgetRules)) {
      setAmount("");
      setAsking({ invite, group });
      return;
    }
    await accept(invite.groupId, {});
  }

  async function joinWithBudget() {
    if (!asking) return;
    const body = joinBody(asking.group.budgetRules, amount);
    if (!body.ok) return setError(body.error);
    await accept(asking.invite.groupId, body.value);
  }

  return (
    <section className="card highlight">
      <h2>Waiting on you</h2>
      <ul className="list">
        {social.groupInvites.map((i) => (
          <li key={i.groupId} className="stack">
            <div className="row spread">
              <span>
                <Link to={`/u/${i.fromUsername}`}>@{i.fromUsername}</Link> invited you to <strong>{i.groupName}</strong>
              </span>
              <span className="row">
                <button onClick={() => run(() => join(i))}>Join</button>
                <button className="link" onClick={() => run(() => api(`/me/group-invites/${i.groupId}`, { method: "DELETE" }))}>Dismiss</button>
              </span>
            </div>
            {asking?.invite.groupId === i.groupId && asking.group.budgetRules && (
              <div className="stack">
                <JoinBudget rules={asking.group.budgetRules} amount={amount} onAmount={setAmount} />
                <button onClick={() => run(joinWithBudget)}>Join with this budget</button>
              </div>
            )}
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

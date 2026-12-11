import { useState } from "react";
import { Link } from "react-router-dom";
import { api, errorText } from "../api";
import { personNamed, relationTo, useSocial } from "../lib/social";

/** Add / accept / remove friend and block / unblock buttons for someone's profile. */
export function FriendActions({ username }: { username: string }) {
  const { social, reload } = useSocial();
  const [error, setError] = useState("");
  if (!social) return null;
  const relation = relationTo(social, username);
  const person = personNamed(social, username);

  async function run(action: () => Promise<unknown>) {
    setError("");
    try {
      await action();
      await reload();
    } catch (e) {
      setError(errorText(e));
    }
  }

  const sendRequest = () => run(() => api("/friends/requests", { body: { username } }));
  const sever = () => person && run(() => api(`/friends/${person.userId}`, { method: "DELETE" }));

  return (
    <div className="stack" style={{ gap: "0.5rem" }}>
      <div className="row">
        {relation === "none" && <button onClick={sendRequest}>Add friend</button>}
        {relation === "outgoing" && (
          <>
            <span className="muted">Friend request sent</span>
            <button className="link" onClick={sever}>Cancel</button>
          </>
        )}
        {relation === "incoming" && person && (
          <>
            <button onClick={() => run(() => api(`/friends/requests/${person.userId}/accept`, { body: {} }))}>Accept friend request</button>
            <button className="link" onClick={sever}>Decline</button>
          </>
        )}
        {relation === "friend" && (
          <>
            <span className="badge active">Friends</span>
            <Link to={`/messages/${username}`} className="button">Message</Link>
            <button className="link" onClick={() => confirm(`Remove @${username} as a friend?`) && sever()}>Remove friend</button>
          </>
        )}
        {relation === "blocked" && person ? (
          <button className="link" onClick={() => run(() => api(`/blocks/${person.userId}`, { method: "DELETE" }))}>Unblock</button>
        ) : (
          <button
            className="link danger"
            onClick={() => confirm(`Block @${username}? This ends your friendship and they won't be told.`) && run(() => api("/blocks", { body: { username } }))}
          >
            Block
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

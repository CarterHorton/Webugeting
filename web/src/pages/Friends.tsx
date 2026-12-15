import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { PersonRef } from "../../../shared/types";
import { api, errorText } from "../api";
import { SectionPanel, type PanelSection } from "../components/SectionPanel";
import { useSocial } from "../lib/social";

export function Friends() {
  const { social, reload } = useSocial();
  const [username, setUsername] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  /** Runs an action, refreshes the lists, and shows the action's message (or the fixed `ok` text). */
  async function run(action: () => Promise<unknown>, ok?: string) {
    try {
      const result = await action();
      await reload();
      const text = typeof result === "string" ? result : ok;
      setMsg(text ? { kind: "ok", text } : null);
    } catch (e) {
      setMsg({ kind: "error", text: errorText(e) });
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const name = username.trim().replace(/^@/, "");
    if (!name) return;
    await run(async () => {
      const r = await api<{ status: "requested" | "friends" }>("/friends/requests", { body: { username: name } });
      setUsername("");
      return r.status === "friends" ? `You and @${name} are now friends.` : `Friend request sent to @${name}.`;
    });
  }

  const remove = (p: PersonRef, verb: string) =>
    run(() => api(`/friends/${p.userId}`, { method: "DELETE" }), `${verb} @${p.username}.`);

  if (!social) return <p className="muted">Loading…</p>;

  const message = msg && <p className={msg.kind === "ok" ? "success" : "error"} role="status">{msg.text}</p>;
  const sections: PanelSection[] = [
    {
      id: "friends",
      label: `Your friends (${social.friends.length})`,
      content: (
        <section className="card">
          <h2>Your friends ({social.friends.length})</h2>
          {social.friends.length === 0 ? (
            <p className="muted">No friends yet. Add someone by their @username.</p>
          ) : (
            <ul className="list">
              {social.friends.map((p) => (
                <li key={p.userId} className="row spread">
                  <Link to={`/u/${p.username}`}>@{p.username}</Link>
                  <span className="row">
                    <Link to={`/messages/${p.username}`} className="button">Message</Link>
                    <button className="link danger" onClick={() => confirm(`Remove @${p.username} as a friend?`) && remove(p, "Removed")}>Remove</button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ),
    },
    {
      id: "requests",
      label: `Requests (${social.incoming.length})`,
      content: (
        <section className="card">
          <h2>Requests for you</h2>
          {message}
          {social.incoming.length === 0 ? (
            <p className="muted">No friend requests right now.</p>
          ) : (
            <>
              <ul className="list">
                {social.incoming.map((p) => (
                  <li key={p.userId} className="row spread">
                    <Link to={`/u/${p.username}`}>@{p.username}</Link>
                    <span className="row">
                      <button onClick={() => run(() => api(`/friends/requests/${p.userId}/accept`, { body: {} }), `You and @${p.username} are now friends.`)}>Accept</button>
                      <button className="link" onClick={() => remove(p, "Declined")}>Decline</button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      ),
    },
    {
      id: "add",
      label: "Add a friend",
      content: (
        <section className="card">
          <h2>Add a friend</h2>
          <form onSubmit={add} className="row">
            <input aria-label="Username" className="grow" placeholder="@username" value={username} onChange={(e) => setUsername(e.target.value)} />
            <button type="submit" disabled={!username.trim()}>Send request</button>
          </form>
          {message}
          {social.outgoing.length > 0 && (
            <>
              <h3>Waiting for a reply</h3>
              <ul className="list">
                {social.outgoing.map((p) => (
                  <li key={p.userId} className="row spread">
                    <Link to={`/u/${p.username}`}>@{p.username}</Link>
                    <button className="link" onClick={() => remove(p, "Cancelled the request to")}>Cancel</button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      ),
    },
    {
      id: "blocked",
      label: "Blocked",
      content: (
        <section className="card">
          <h2>Blocked</h2>
          <p className="muted small">
            Blocking someone ends your friendship and silently drops their friend requests. They aren't told.
          </p>
          {social.blocked.length === 0 ? (
            <p className="muted">Nobody. Block someone from their profile.</p>
          ) : (
            <ul className="list">
              {social.blocked.map((p) => (
                <li key={p.userId} className="row spread">
                  <span>@{p.username}</span>
                  <button className="link" onClick={() => run(() => api(`/blocks/${p.userId}`, { method: "DELETE" }), `Unblocked @${p.username}.`)}>Unblock</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ),
    },
  ];

  return (
    <>
      <h1>Friends</h1>
      <SectionPanel label="Friends sections" sections={sections} defaultId={social.incoming.length > 0 ? "requests" : "friends"} />
    </>
  );
}

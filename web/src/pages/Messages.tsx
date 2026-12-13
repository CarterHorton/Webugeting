import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { Conversation } from "../../../shared/types";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { Chat } from "../components/Chat";
import { relationTo, useSocial } from "../lib/social";

/** Inbox (/messages) and one conversation (/messages/:username). */
export function Messages() {
  const { username } = useParams();
  const { me } = useAuth();
  const { social, reload: reloadSocial } = useSocial();
  const [inbox, setInbox] = useState<Conversation[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Conversation[]>("/dms").then(setInbox, (e) => setError(errorText(e)));
  }, [username]);

  if (!me) return null;
  // Friends you haven't messaged yet, so you can start a conversation.
  const talkedTo = new Set((inbox ?? []).map((c) => c.userId));
  const newChats = (social?.friends ?? []).filter((f) => !talkedTo.has(f.userId));

  return (
    <div className="dm-layout">
      <section className="card">
        <h2>Messages</h2>
        {error && <p className="error">{error}</p>}
        {inbox && inbox.length === 0 && newChats.length === 0 && (
          <p className="muted">Direct messages are for friends. <Link to="/friends">Add a friend</Link> to start one.</p>
        )}
        <p className="muted small">Messages are private between you and your friend. Moderators can review a conversation when it's reported or to enforce the rules, and every review is logged.</p>
        <ul className="list">
          {inbox?.map((c) => (
            <li key={c.userId} className="row spread">
              <Link to={`/messages/${c.username}`} aria-current={c.username === username ? "page" : undefined}>@{c.username}</Link>
              {c.unread > 0 && <span className="badge active">{c.unread} new</span>}
            </li>
          ))}
        </ul>
        {newChats.length > 0 && (
          <>
            <h3>Start a conversation</h3>
            <ul className="list">
              {newChats.map((f) => (
                <li key={f.userId}><Link to={`/messages/${f.username}`}>@{f.username}</Link></li>
              ))}
            </ul>
          </>
        )}
      </section>
      {username ? (
        <div>
          <h1 className="row spread">
            <span>@{username}</span>
            <Link to={`/u/${username}`} className="small">View profile</Link>
          </h1>
          <Chat
            key={username}
            messagesPath={`/dms/${encodeURIComponent(username)}/messages`}
            socketPath={`/dms/${encodeURIComponent(username)}/socket`}
            sendViaSocket={false}
            myUserId={me.userId}
            readOnly={social !== null && relationTo(social, username) !== "friend"}
            readOnlyText={`You can only message friends. Add @${username} as a friend to keep talking.`}
            label={`Direct messages with @${username}`}
            placeholder={`Message @${username}…`}
            emptyText="No messages yet. Say hi!"
            reportTarget={{ kind: "dm", peer: username }}
            onBlocked={() => void reloadSocial()}
          />
        </div>
      ) : (
        <p className="muted">Pick a conversation.</p>
      )}
    </div>
  );
}

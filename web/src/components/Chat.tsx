import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { ChatMessage } from "../../../shared/types";
import { CHAT_MAX } from "../../../shared/validation";
import { api, errorText } from "../api";

/**
 * Group chat over a WebSocket to the group's Durable Object (wss:// = TLS in transit).
 * History loads over REST; new messages arrive live. Falls back to POST if the socket is down.
 */
export function Chat({ groupId, myUserId, readOnly }: { groupId: string; myUserId: string; readOnly: boolean }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const ws = useRef<WebSocket | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<ChatMessage[]>(`/groups/${groupId}/messages?limit=50`)
      .then((m) => {
        if (cancelled) return;
        setMessages(m);
        setHasMore(m.length === 50);
      })
      .catch((e) => setError(errorText(e)));

    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      if (cancelled || readOnly) return;
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const sock = new WebSocket(`${proto}://${location.host}/api/groups/${groupId}/chat`);
      ws.current = sock;
      sock.onopen = () => {
        retry = 0;
        setConnected(true);
      };
      sock.onmessage = (ev) => {
        const data = JSON.parse(String(ev.data)) as { type: string; message?: ChatMessage; error?: string };
        if (data.type === "message" && data.message) {
          const msg = data.message;
          setMessages((prev) => (prev.some((p) => p.id === msg.id) ? prev : [...prev, msg]));
        } else if (data.type === "error" && data.error) setError(data.error);
      };
      sock.onclose = (ev) => {
        setConnected(false);
        if (cancelled || ev.code === 4004) return;
        timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      ws.current?.close();
    };
  }, [groupId, readOnly]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  async function loadOlder() {
    const first = messages[0];
    if (!first) return;
    try {
      const older = await api<ChatMessage[]>(`/groups/${groupId}/messages?limit=50&before=${first.sentAt}`);
      setHasMore(older.length === 50);
      setMessages((prev) => [...older, ...prev]);
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setError("");
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type: "send", text: t }));
    } else {
      try {
        const msg = await api<ChatMessage>(`/groups/${groupId}/messages`, { body: { text: t } });
        setMessages((prev) => [...prev, msg]);
      } catch (err) {
        setError(errorText(err));
        return;
      }
    }
    setText("");
  }

  return (
    <section className="chat" aria-label="Group chat">
      <div className="chat-log" role="log" aria-live="polite">
        {hasMore && messages.length > 0 && (
          <button className="link" onClick={loadOlder}>
            Load older messages
          </button>
        )}
        {messages.length === 0 && <p className="muted">No messages yet. Share an idea or cheer someone on!</p>}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.userId === myUserId ? "mine" : ""}`}>
            <div className="msg-meta">
              <Link to={`/u/${m.username}`}>@{m.username}</Link>{" "}
              <time dateTime={new Date(m.sentAt).toISOString()}>
                {new Date(m.sentAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
              </time>
            </div>
            <div className="msg-text">{m.text}</div>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      {readOnly ? (
        <p className="muted">This challenge has ended. Chat is read-only.</p>
      ) : (
        <form onSubmit={send} className="chat-form">
          <input
            aria-label="Message"
            value={text}
            maxLength={CHAT_MAX}
            onChange={(e) => setText(e.target.value)}
            placeholder={connected ? "Message the group…" : "Connecting… (messages still send)"}
          />
          <button type="submit" disabled={!text.trim()}>
            Send
          </button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

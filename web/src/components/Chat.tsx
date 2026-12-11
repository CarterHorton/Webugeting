import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { ChatMessage } from "../../../shared/types";
import { CHAT_MAX } from "../../../shared/validation";
import { api, errorText } from "../api";
import { hideBlocked } from "../lib/social";
import { ReportMessage, type ReportTarget } from "./ReportMessage";

export interface ChatProps {
  /** REST path for history (GET, `?limit&before`) and sending (POST), e.g. `/groups/abc/messages`. */
  messagesPath: string;
  /** WebSocket path under /api for live messages. */
  socketPath: string;
  /** Group chat sends over the socket; direct messages always POST so the Worker can check friendship. */
  sendViaSocket: boolean;
  myUserId: string;
  readOnly: boolean;
  readOnlyText?: string;
  label: string;
  placeholder: string;
  emptyText: string;
  /** People whose messages this viewer doesn't want to see (blocked users). */
  hiddenUserIds?: ReadonlySet<string>;
  /** Where this chat is, so other people's messages can be reported. */
  reportTarget?: ReportTarget;
  /** Called after someone is blocked from the report form. */
  onBlocked?: () => void;
}

/** Matches SIGNED_OUT_CLOSE in worker/src/durable.ts. */
const SIGNED_OUT_CLOSE = 4001;

/**
 * Chat over a WebSocket to a Durable Object (wss:// = TLS in transit). History loads over
 * REST; new messages arrive live. Sending falls back to POST when the socket is down.
 */
export function Chat({ messagesPath, socketPath, sendViaSocket, myUserId, readOnly, readOnlyText, label, placeholder, emptyText, hiddenUserIds, reportTarget, onBlocked }: ChatProps) {
  const [reporting, setReporting] = useState<string | null>(null);
  const [reported, setReported] = useState<ReadonlySet<string>>(new Set());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const ws = useRef<WebSocket | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<ChatMessage[]>(`${messagesPath}?limit=50`)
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
      const sock = new WebSocket(`${proto}://${location.host}/api${socketPath}`);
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
        if (ev.code === SIGNED_OUT_CLOSE) {
          // Sessions were ended (e.g. a password reset). If this one was among them, the 401
          // signs the screen out; if not (it's the device that reset), just reconnect.
          api("/me").then(connect, () => undefined);
          return;
        }
        timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      ws.current?.close();
    };
  }, [messagesPath, socketPath, readOnly]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  async function loadOlder() {
    const first = messages[0];
    if (!first) return;
    try {
      const older = await api<ChatMessage[]>(`${messagesPath}?limit=50&before=${first.sentAt}`);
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
    if (sendViaSocket && ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type: "send", text: t }));
    } else {
      try {
        const msg = await api<ChatMessage>(messagesPath, { body: { text: t } });
        // The socket may have delivered it already.
        setMessages((prev) => (prev.some((p) => p.id === msg.id) ? prev : [...prev, msg]));
      } catch (err) {
        setError(errorText(err));
        return;
      }
    }
    setText("");
  }

  const { visible, hidden } = hideBlocked(messages, hiddenUserIds ?? new Set());

  return (
    <section className="chat" aria-label={label}>
      <div className="chat-log" role="log" aria-live="polite">
        {hasMore && messages.length > 0 && (
          <button className="link" onClick={loadOlder}>
            Load older messages
          </button>
        )}
        {messages.length === 0 && <p className="muted">{emptyText}</p>}
        {hidden > 0 && <p className="muted small">{hidden} message{hidden === 1 ? "" : "s"} from people you blocked {hidden === 1 ? "is" : "are"} hidden.</p>}
        {visible.map((m) => (
          <div key={m.id} className={`msg ${m.userId === myUserId ? "mine" : ""}`}>
            <div className="msg-meta">
              <Link to={`/u/${m.username}`}>@{m.username}</Link>{" "}
              <time dateTime={new Date(m.sentAt).toISOString()}>
                {new Date(m.sentAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
              </time>
            </div>
            <div className="msg-text">{m.text}</div>
            {reportTarget && m.userId !== myUserId && (
              <div className="msg-actions">
                {reported.has(m.id) ? (
                  <span className="muted small">Reported</span>
                ) : (
                  reporting !== m.id && (
                    <button type="button" className="link small" onClick={() => setReporting(m.id)} aria-label={`Report message from @${m.username}`}>
                      Report
                    </button>
                  )
                )}
              </div>
            )}
            {reportTarget && reporting === m.id && (
              <ReportMessage
                target={reportTarget}
                message={m}
                onBlocked={onBlocked}
                onClose={(done) => {
                  setReporting(null);
                  if (done) setReported(new Set([...reported, m.id]));
                }}
              />
            )}
          </div>
        ))}
        <div ref={bottom} />
      </div>
      {readOnly ? (
        <p className="muted">{readOnlyText}</p>
      ) : (
        <form onSubmit={send} className="chat-form">
          <input
            aria-label="Message"
            value={text}
            maxLength={CHAT_MAX}
            onChange={(e) => setText(e.target.value)}
            placeholder={connected ? placeholder : "Connecting… (messages still send)"}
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

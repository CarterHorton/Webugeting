import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { isStaff, REASON_MIN, type Role } from "../../../shared/roles";
import { reportReasonLabel } from "../../../shared/reports";
import type { AdminUserSummary, AuditEntry, ChatMessage, ChatReport, Me } from "../../../shared/types";
import { api, errorText } from "../api";
import { useAuth } from "../auth";

interface UserRow {
  userId: string;
  username: string;
  role: Role;
}

interface UserDetail {
  user: AdminUserSummary;
  can: { suspend: boolean; delete: boolean; reviewDms: boolean; grant: Role[] };
}

const ROLE_LABEL: Record<Role, string> = { user: "User", moderator: "Moderator", admin: "Admin", owner: "Owner" };
const when = (ms: number) => new Date(ms).toLocaleString();

/**
 * Staff dashboard: find users, change roles, suspend or delete accounts, and review direct
 * messages. The Worker enforces every rule (shared/roles.ts); this page only hides what it
 * would refuse. Every sensitive action asks for a reason that goes in the audit log.
 */
export function Admin() {
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  if (!me) return null;
  if (!isStaff(me.role)) return <BecomeOwner />;

  const canAudit = me.role === "admin" || me.role === "owner";
  const tabs = ["reports", "users", "staff", ...(canAudit ? ["audit"] : [])] as const;
  const tab = (tabs as readonly string[]).includes(params.get("tab") ?? "") ? params.get("tab") : "reports";
  const selected = params.get("user");

  return (
    <section>
      <h1>Admin</h1>
      <p className="muted small">
        Signed in as @{me.username} ({ROLE_LABEL[me.role]}). Reviewing messages, suspending and deleting are recorded with your reason in the audit log.
      </p>
      <nav className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "active" : ""} onClick={() => setParams({ tab: t })}>
            {TAB_LABEL[t]}
          </button>
        ))}
      </nav>
      {tab === "users" && (
        <div className="admin-layout">
          <UserSearch selected={selected} onSelect={(id) => setParams({ tab: "users", user: id })} />
          {selected ? (
            <UserPanel key={selected} userId={selected} me={me} onGone={() => setParams({ tab: "users" })} />
          ) : (
            <p className="muted">Pick a user to see their account.</p>
          )}
        </div>
      )}
      {tab === "reports" && <Reports onOpenUser={(id) => setParams({ tab: "users", user: id })} />}
      {tab === "staff" && <StaffList onSelect={(id) => setParams({ tab: "users", user: id })} />}
      {tab === "audit" && <AuditLog />}
    </section>
  );
}

function BecomeOwner() {
  const { setMe } = useAuth();
  const [token, setToken] = useState("");
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      setMe(await api<Me>("/admin/bootstrap", { method: "POST", body: { token } }));
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section className="card narrow">
      <h1>Admin</h1>
      <p>This page is for staff. If you're setting up the app, enter the bootstrap token to become its owner. It only works once.</p>
      <form onSubmit={submit} className="stack">
        <label>
          Bootstrap token
          <input type="password" value={token} autoComplete="off" onChange={(e) => setToken(e.target.value)} />
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={!token}>
          Become owner
        </button>
      </form>
    </section>
  );
}

function UserSearch({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<UserRow[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (query: string, after: string | null) => {
    try {
      const page = await api<UserRow[]>(`/admin/users?q=${encodeURIComponent(query)}${after ? `&after=${encodeURIComponent(after)}` : ""}`);
      setRows((prev) => (after ? [...prev, ...page] : page));
      setMore(page.length === 50);
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(q.trim().replace(/^@/, ""), null), 250);
    return () => clearTimeout(t);
  }, [q, load]);

  return (
    <div className="card admin-list">
      <label>
        Find by username
        <input value={q} placeholder="@username" onChange={(e) => setQ(e.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <ul className="plain">
        {rows.map((u) => (
          <li key={u.userId}>
            <button type="button" className={`link${selected === u.userId ? " active" : ""}`} onClick={() => onSelect(u.userId)}>
              @{u.username}
            </button>
            {u.role !== "user" && <span className="badge">{ROLE_LABEL[u.role]}</span>}
          </li>
        ))}
      </ul>
      {rows.length === 0 && !error && <p className="muted small">No matching users.</p>}
      {more && (
        <button type="button" className="secondary" onClick={() => void load(q.trim().replace(/^@/, ""), rows[rows.length - 1]?.username ?? null)}>
          Show more
        </button>
      )}
    </div>
  );
}

function UserPanel({ userId, me, onGone }: { userId: string; me: Me; onGone: () => void }) {
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [peer, setPeer] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDetail(await api<UserDetail>(`/admin/users/${userId}`));
    } catch (err) {
      setError(errorText(err));
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(path: string, method: string, body: unknown, done: string) {
    try {
      await api(path, { method, body });
      setStatus(done);
      setError("");
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (!detail) return <div className="card">{error ? <p role="alert">{error}</p> : <p className="muted">Loading…</p>}</div>;
  const { user, can } = detail;
  const self = user.userId === me.userId;

  return (
    <div className="card stack">
      <div>
        <h2>
          @{user.username} <span className="badge">{ROLE_LABEL[user.role]}</span>
        </h2>
        <p className="muted small">
          Joined {when(user.joinedAt)} · {user.groupCount} challenge{user.groupCount === 1 ? "" : "s"} · {user.friendCount} friend{user.friendCount === 1 ? "" : "s"} · sign-in:{" "}
          {[user.hasPassword && "password", user.hasGoogle && "Google"].filter(Boolean).join(" + ") || "none"}
          {user.email && <> · {user.email}</>}
        </p>
        <Link to={`/u/${user.username}`}>Public profile</Link>
      </div>

      {user.suspended && (
        <p className="notice danger" role="status">
          Suspended {when(user.suspended.at)}: “{user.suspended.reason}”
        </p>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      {self && <p className="muted small">This is your own account. Staff can't change their own role or act on themselves.</p>}

      {can.grant.length > 0 && (
        <label>
          Role
          <select
            value=""
            onChange={(e) => {
              const role = e.target.value as Role;
              if (role) void act(`/admin/users/${userId}/role`, "POST", { role }, `Role changed to ${ROLE_LABEL[role]}.`);
            }}
          >
            <option value="">{ROLE_LABEL[user.role]} (change…)</option>
            {can.grant.map((r) => (
              <option key={r} value={r}>
                Make {ROLE_LABEL[r].toLowerCase()}
              </option>
            ))}
          </select>
        </label>
      )}

      {can.suspend &&
        (user.suspended ? (
          <ReasonAction label="Lift suspension" onSubmit={(reason) => act(`/admin/users/${userId}/suspend`, "DELETE", { reason }, "Suspension lifted.")} />
        ) : (
          <ReasonAction
            label="Suspend"
            danger
            help="Signs them out everywhere and blocks sign-in until lifted. Their data stays."
            onSubmit={(reason) => act(`/admin/users/${userId}/suspend`, "POST", { reason }, "Suspended.")}
          />
        ))}

      {can.delete && (
        <ReasonAction
          label="Delete account"
          danger
          confirmText={user.username}
          help="Permanently deletes the account and everything tied to it, the same as deleting it themselves. Can't be undone."
          onSubmit={async (reason) => {
            try {
              await api(`/admin/users/${userId}`, { method: "DELETE", body: { reason } });
              onGone();
            } catch (err) {
              setError(errorText(err));
            }
          }}
        />
      )}

      {can.reviewDms && (
        <div>
          <h3>Direct messages</h3>
          {user.conversations.length === 0 ? (
            <p className="muted small">No conversations.</p>
          ) : (
            <ul className="plain">
              {user.conversations.map((c) => (
                <li key={c.userId}>
                  with @{c.username} <span className="muted small">(last {when(c.lastAt)})</span>{" "}
                  <button type="button" className="link" onClick={() => setPeer(c.userId)}>
                    Review…
                  </button>
                </li>
              ))}
            </ul>
          )}
          {peer && <ConversationReview key={peer} userId={userId} peerId={peer} onClose={() => setPeer(null)} />}
        </div>
      )}
    </div>
  );
}

/** A button that opens a reason box (and optionally a type-to-confirm box) before acting. */
const TAB_LABEL: Record<string, string> = { reports: "Reports", users: "Users", staff: "Staff", audit: "Audit log" };

type ReportRow = ChatReport & { reportedRole: Role; canClose: boolean };

/**
 * Reports from the chat Report button, newest first. Everything users wrote is shown as plain
 * text (React escapes it); links aren't made clickable. Reports about yourself aren't listed.
 */
function Reports({ onOpenUser }: { onOpenUser: (userId: string) => void }) {
  const [which, setWhich] = useState<"open" | "closed">("open");
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    api<ReportRow[]>(`/admin/reports?status=${which}`).then(setRows, (e) => setError(errorText(e)));
  }, [which]);
  useEffect(load, [load]);

  async function close(r: ReportRow, status: "resolved" | "dismissed", note: string) {
    try {
      await api(`/admin/reports/${r.id}/close`, { body: { status, note } });
      load();
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <div className="stack">
      <div className="segmented report-filter" role="radiogroup" aria-label="Which reports">
        {(["open", "closed"] as const).map((w) => (
          <label key={w} className={`segment${which === w ? " on" : ""}`}>
            <input type="radio" className="sr-only" name="report-status" checked={which === w} onChange={() => setWhich(w)} />
            {w === "open" ? "Open" : "Closed"}
          </label>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {rows && rows.length === 0 && <p className="muted">{which === "open" ? "No open reports." : "No closed reports yet."}</p>}
      <ul className="plain report-list">
        {rows?.map((r) => (
          <li key={r.id} className="card report">
            <div className="row spread">
              <span className="badge upcoming">{reportReasonLabel(r.reason)}</span>
              <time className="muted small" dateTime={new Date(r.createdAt).toISOString()}>{when(r.createdAt)}</time>
            </div>
            <p>
              @{r.reporter.username} reported a message from{" "}
              <button type="button" className="link" onClick={() => onOpenUser(r.reported.userId)}>
                @{r.reported.username}
              </button>
              {r.reportedRole !== "user" && ` (${ROLE_LABEL[r.reportedRole]})`} in {r.where.kind === "dm" ? "a direct message" : <>the group chat “{r.where.groupName}”</>}.
            </p>
            <blockquote className="reported-text">{r.message.text}</blockquote>
            <p className="muted small">Sent {when(r.message.sentAt)}. Don't open links from reports.</p>
            {r.details && (
              <>
                <p className="small"><strong>What they added</strong></p>
                <blockquote className="reported-text">{r.details}</blockquote>
              </>
            )}
            {r.status === "open" ? (
              r.canClose ? (
                <div className="row">
                  <ReasonAction label="Resolve" help="Say what you did, e.g. warned, suspended, removed the message." onSubmit={(note) => close(r, "resolved", note)} />
                  <ReasonAction label="Dismiss" help="Say why no action is needed." onSubmit={(note) => close(r, "dismissed", note)} />
                </div>
              ) : (
                <p className="muted small">@{r.reported.username} is {ROLE_LABEL[r.reportedRole].toLowerCase()} staff, so someone who outranks them has to handle this.</p>
              )
            ) : (
              r.resolution && (
                <p className="small">
                  <strong>{r.status === "resolved" ? "Resolved" : "Dismissed"}</strong> by @{r.resolution.byUsername} on {when(r.resolution.at)}: {r.resolution.note}
                </p>
              )
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReasonAction({
  label,
  help,
  danger,
  confirmText,
  onSubmit,
}: {
  label: string;
  help?: string;
  danger?: boolean;
  confirmText?: string;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = reason.trim().length >= REASON_MIN && (!confirmText || confirm.trim().replace(/^@/, "").toLowerCase() === confirmText);

  if (!open) {
    return (
      <div>
        <button type="button" className={danger ? "danger" : "secondary"} onClick={() => setOpen(true)}>
          {label}…
        </button>
      </div>
    );
  }
  return (
    <form
      className="stack reason-box"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onSubmit(reason.trim());
        setBusy(false);
        setOpen(false);
        setReason("");
      }}
    >
      {help && <p className="small">{help}</p>}
      <label>
        Reason (goes in the audit log)
        <textarea rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </label>
      {confirmText && (
        <label>
          Type <strong>{confirmText}</strong> to confirm
          <input value={confirm} autoComplete="off" onChange={(e) => setConfirm(e.target.value)} />
        </label>
      )}
      <div className="row">
        <button type="submit" className={danger ? "danger" : ""} disabled={!ready || busy}>
          {label}
        </button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Reading a conversation needs a reason first; each load is logged. Messages can be removed. */
function ConversationReview({ userId, peerId, onClose }: { userId: string; peerId: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [data, setData] = useState<{ peer: { username: string }; messages: ChatMessage[] } | null>(null);
  const [error, setError] = useState("");

  async function open(e?: FormEvent) {
    e?.preventDefault();
    try {
      setData(await api(`/admin/users/${userId}/dms/${peerId}`, { method: "POST", body: { reason: reason.trim() } }));
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove(m: ChatMessage) {
    try {
      await api(`/admin/users/${userId}/dms/${peerId}/messages/${m.id}`, { method: "DELETE", body: { reason: reason.trim() } });
      setData((d) => d && { ...d, messages: d.messages.filter((x) => x.id !== m.id) });
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className="card review">
      {!data ? (
        <form onSubmit={open} className="stack">
          <label>
            Why are you reviewing this conversation? (logged)
            <textarea rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Reported for harassment on Dec 9" />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="row">
            <button type="submit" disabled={reason.trim().length < REASON_MIN}>
              Open conversation
            </button>
            <button type="button" className="secondary" onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="row spread">
            <strong>Conversation with @{data.peer.username}</strong>
            <button type="button" className="secondary" onClick={onClose}>
              Close
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          {data.messages.length === 0 && <p className="muted small">No messages.</p>}
          <ul className="plain review-messages">
            {data.messages.map((m) => (
              <li key={m.id}>
                <span className="muted small">{when(m.sentAt)}</span> <strong>@{m.username}</strong>: {m.text}{" "}
                <button type="button" className="link danger" onClick={() => void remove(m)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">Removing a message deletes it for both people and logs it with the reason above.</p>
        </>
      )}
    </div>
  );
}

function StaffList({ onSelect }: { onSelect: (id: string) => void }) {
  const [rows, setRows] = useState<(UserRow & { username: string })[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<(UserRow & { username: string })[]>("/admin/staff").then(setRows, (e) => setError(errorText(e)));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!rows) return <p className="muted">Loading…</p>;
  return (
    <div className="card">
      <ul className="plain">
        {rows.map((r) => (
          <li key={r.userId}>
            <button type="button" className="link" onClick={() => onSelect(r.userId)}>
              @{r.username}
            </button>{" "}
            <span className="badge">{ROLE_LABEL[r.role]}</span>
          </li>
        ))}
      </ul>
      <p className="muted small">To add staff, open a user and change their role. Owners grant admins; admins grant moderators.</p>
    </div>
  );
}

const ACTION_LABEL: Record<AuditEntry["action"], string> = {
  "bootstrap-owner": "became owner",
  "set-role": "changed role of",
  suspend: "suspended",
  unsuspend: "lifted suspension of",
  "delete-user": "deleted",
  "review-dms": "reviewed messages of",
  "remove-dm": "removed a message by",
  "close-report": "closed a report about",
};

function AuditLog() {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<AuditEntry[]>("/admin/audit").then(setRows, (e) => setError(errorText(e)));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!rows) return <p className="muted">Loading…</p>;
  return (
    <div className="card">
      {rows.length === 0 && <p className="muted">Nothing yet.</p>}
      <ul className="plain audit">
        {rows.map((e, i) => (
          <li key={`${e.at}-${i}`}>
            <span className="muted small">{when(e.at)}</span> <strong>@{e.actorUsername}</strong> {ACTION_LABEL[e.action]}{" "}
            {e.action !== "bootstrap-owner" && <strong>@{e.targetUsername}</strong>}
            {e.detail && <> · {e.detail}</>}
            {e.reason && <div className="small">Reason: {e.reason}</div>}
          </li>
        ))}
      </ul>
      <p className="muted small">Newest 100 entries.</p>
    </div>
  );
}

import { useState, type FormEvent } from "react";
import { REPORT_DETAILS_MAX, REPORT_REASONS, type ReportReason } from "../../../shared/reports";
import type { ChatMessage } from "../../../shared/types";
import { api, errorText } from "../api";

/** Where a reported message lives, as POST /api/reports expects it. */
export type ReportTarget = { kind: "dm"; peer: string } | { kind: "group"; groupId: string };

/**
 * The form under a message after "Report". Moderators get the message itself from the
 * server; this only sends which message, why, and optional details.
 */
export function ReportMessage({ target, message, onClose, onBlocked }: { target: ReportTarget; message: ChatMessage; onClose: (reported: boolean) => void; onBlocked?: () => void }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [block, setBlock] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const name = `report-${message.id}`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason) return;
    setBusy(true);
    setError("");
    try {
      await api("/reports", { body: { ...target, messageId: message.id, reason, details } });
      let blocked = false;
      if (block) {
        await api("/blocks", { body: { username: message.username } });
        blocked = true;
        onBlocked?.();
      }
      setDone(`Thanks. The moderators will look at it.${blocked ? ` You've blocked @${message.username}.` : ""}`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="report-form" role="status">
        <p>{done}</p>
        <button type="button" className="secondary small" onClick={() => onClose(true)}>
          Close
        </button>
      </div>
    );
  }

  return (
    <form className="report-form" onSubmit={submit} aria-label={`Report message from @${message.username}`}>
      <fieldset className="choices compact">
        <legend>What's wrong with this message?</legend>
        {REPORT_REASONS.map((r) => (
          <label key={r.id} className={`choice${reason === r.id ? " on" : ""}`}>
            <input type="radio" className="sr-only" name={name} checked={reason === r.id} onChange={() => setReason(r.id)} />
            {r.label}
            {"hint" in r && <span className="muted small">{r.hint}</span>}
          </label>
        ))}
      </fieldset>
      <label>
        Anything else moderators should know? <span className="hint">{reason === "other" ? "required" : "optional"}</span>
        <textarea value={details} maxLength={REPORT_DETAILS_MAX} rows={2} onChange={(e) => setDetails(e.target.value)} />
      </label>
      {target.kind === "dm" && (
        <label className="check">
          <input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} />
          Also block @{message.username}
        </label>
      )}
      <p className="muted small">Moderators will see this message, who sent it, and that you reported it. @{message.username} isn't told who reported them.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button type="submit" disabled={!reason || busy}>
          {busy ? "Sending…" : "Send report"}
        </button>
        <button type="button" className="ghost" onClick={() => onClose(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

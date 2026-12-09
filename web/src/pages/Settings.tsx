import { startTransition, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { DEFAULT_PRIVACY, type PrivacySettings } from "../../../shared/privacy";
import type { Me } from "../../../shared/types";
import { BIO_MAX, DISPLAY_NAME_MAX } from "../../../shared/validation";
import { api, errorText } from "../api";
import { useAuth } from "../auth";

const PRIVACY_LABELS: Record<keyof PrivacySettings, string> = {
  showDisplayName: "Display name",
  showBio: "Bio",
  showTotalEarnings: "Total earnings (and amounts on notes)",
  showCategoryBreakdown: "Earnings-by-category chart",
  showGroups: "Which challenges I'm in",
  showRecentNotes: "My recent \"how I made it\" notes (only notes I chose to share)",
  showSkills: "My skills",
};

export function Settings() {
  const { me, setMe } = useAuth();
  const [params] = useSearchParams();
  const [displayName, setDisplayName] = useState(me?.displayName ?? "");
  const [bio, setBio] = useState(me?.bio ?? "");
  const [emailOptIn, setEmailOptIn] = useState(me?.emailOptIn ?? false);
  const [privacy, setPrivacy] = useState<PrivacySettings>(me?.privacy ?? DEFAULT_PRIVACY);
  const [status, setStatus] = useState(params.get("linked") === "google" ? "Google account linked." : "");

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      setMe(await api<Me>("/me", { method: "PATCH", body: { displayName, bio, emailOptIn, privacy } }));
      setStatus("Saved.");
    } catch (err) {
      setStatus(errorText(err));
    }
  }

  if (!me) return null;
  return (
    <section className="card narrow">
      <h1>Settings</h1>
      <form onSubmit={save} className="stack">
        <label>
          Display name
          <input value={displayName} maxLength={DISPLAY_NAME_MAX} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <label>
          Bio
          <textarea value={bio} maxLength={BIO_MAX} rows={3} onChange={(e) => setBio(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={emailOptIn} onChange={(e) => setEmailOptIn(e.target.checked)} />
          Email me weekly leaderboard results
        </label>
        <fieldset>
          <legend>Show on my public profile (<Link to={`/u/${me.username}`}>@{me.username}</Link>)</legend>
          {(Object.keys(PRIVACY_LABELS) as (keyof PrivacySettings)[]).map((k) => (
            <label key={k} className="check">
              <input type="checkbox" checked={privacy[k]} onChange={(e) => setPrivacy({ ...privacy, [k]: e.target.checked })} />
              {PRIVACY_LABELS[k]}
            </label>
          ))}
          <p className="muted small">Everything is hidden by default. Group members always see what you share with that group. Chats are never public.</p>
        </fieldset>
        {status && <p role="status">{status}</p>}
        <button type="submit">Save</button>
      </form>
      <h2>Sign-in methods</h2>
      <p>Password: {me.hasPassword ? "set" : "not set (Google only)"}</p>
      <p>
        Google: {me.hasGoogle ? "linked" : <a href="/api/auth/google?mode=link">Link Google account</a>}
      </p>
      <LogOutEverywhere />
      <DeleteAccount me={me} />
    </section>
  );
}

/** Ends every session on every device, this one included (e.g. after using a shared computer). */
function LogOutEverywhere() {
  const { setMe } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setError("");
    try {
      await api("/auth/logout-everywhere", { method: "POST", body: {} });
      // Same transition as the navigation, so the sign-in guard doesn't redirect first.
      startTransition(() => {
        navigate("/login", { replace: true });
        setMe(null);
      });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Devices</h2>
      <p className="muted small">Signed in somewhere you shouldn't be, like a shared computer? This signs you out everywhere, including here.</p>
      <button type="button" className="secondary" onClick={run} disabled={busy}>
        {busy ? "Logging out…" : "Log out of all devices"}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

/** Permanently deletes the account. Asks for the username (and password, if set) first. */
export function DeleteAccount({ me }: { me: Me }) {
  const { setMe } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/me", { method: "DELETE", body: { confirm, password } });
      // React Router navigates inside a transition. Signing out in the same transition makes both
      // land together; otherwise this page's sign-in guard sees no user first and goes to /login.
      startTransition(() => {
        navigate("/?deleted=1", { replace: true });
        setMe(null);
      });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <div className="danger-zone">
      <h2>Delete account</h2>
      {!open ? (
        <button type="button" className="danger" onClick={() => setOpen(true)}>
          Delete my account…
        </button>
      ) : (
        <form onSubmit={submit} className="stack">
          <p>This permanently deletes everything tied to your account, and it can't be undone:</p>
          <ul className="small">
            <li>Your profile, entries, notes and settings</li>
            <li>Your entries, chat messages and leaderboard rows in every group (groups you own pass to the longest-standing member; groups with nobody else are deleted)</li>
            <li>All your direct-message conversations, for both people</li>
            <li>You disappear from everyone's friends, requests and block lists</li>
          </ul>
          <p className="muted small">You'll be signed out everywhere right away. Your username and email become free to use again.</p>
          <label>
            Type <strong>{me.username}</strong> to confirm
            <input value={confirm} autoComplete="off" onChange={(e) => setConfirm(e.target.value)} />
          </label>
          {me.hasPassword && (
            <label>
              Password
              <input type="password" value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="row">
            <button type="submit" className="danger" disabled={busy || confirm.trim().replace(/^@/, "").toLowerCase() !== me.username}>
              {busy ? "Deleting…" : "Permanently delete my account"}
            </button>
            <button type="button" className="secondary" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

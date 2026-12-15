import { startTransition, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BUDGET_ITEMS, DEFAULT_PRIVACY, PROFILE_ITEMS, type PrivacySettings } from "../../../shared/privacy";
import type { Me } from "../../../shared/types";
import { BIO_MAX, DISPLAY_NAME_MAX } from "../../../shared/validation";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { PrivacyAudiences } from "../components/PrivacyAudiences";
import { SectionPanel, type PanelSection } from "../components/SectionPanel";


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
  const saveRow = (
    <>
      {status && <p role="status">{status}</p>}
      <button type="submit">Save</button>
    </>
  );
  const sections: PanelSection[] = [
    {
      id: "profile",
      label: "Profile",
      content: (
        <section className="card">
          <h2>Profile</h2>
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
            {saveRow}
          </form>
        </section>
      ),
    },
    {
      id: "privacy",
      label: "Privacy",
      content: (
        <section className="card">
          <h2>Privacy</h2>
          <form onSubmit={save} className="stack">
            <p className="muted small">
              Choose who sees each item on your profile (<Link to={`/u/${me.username}`}>@{me.username}</Link>): people in a challenge with you, your friends, or anyone (public). Everything is hidden by default, and people you block never see any of it. Group members always see what you share with that group. Chats are never public.
            </p>
            <PrivacyAudiences caption="Profile" items={PROFILE_ITEMS} value={privacy} onChange={setPrivacy} />
            <PrivacyAudiences caption="Budget" items={BUDGET_ITEMS} value={privacy} onChange={setPrivacy} />
            <ul className="muted small">
              <li>Members of a budget challenge you're in always see your budget, % used and $ spent there: the game needs them.</li>
              <li>Spending totals for group members: each budget challenge sees your counting spending split by category. Untick it and it sees only your total. For friends and the public: this month's non-essential totals on your profile.</li>
              <li>Essentials (unless a challenge counts everything), income, notes on entries you didn't share and your own subcategory names are never shown to anyone.</li>
            </ul>
            {saveRow}
          </form>
        </section>
      ),
    },
    {
      id: "personalize",
      label: "Personalize",
      content: (
        <section className="card">
          <h2>Personalize</h2>
          <p>
            <Link to="/welcome">Edit your skills, interests, weekly goal, look and privacy preset</Link>
          </p>
        </section>
      ),
    },
    {
      id: "sign-in",
      label: "Sign-in methods",
      content: (
        <section className="card">
          <h2>Sign-in methods</h2>
          {status && <p role="status">{status}</p>}
          <p>Password: {me.hasPassword ? "set" : "not set (Google only)"}</p>
          <p>
            Google: {me.hasGoogle ? "linked" : <a href="/api/auth/google?mode=link">Link Google account</a>}
          </p>
        </section>
      ),
    },
    { id: "devices", label: "Devices", content: <section className="card"><LogOutEverywhere /></section> },
    { id: "delete", label: "Delete account", content: <section className="card danger-card"><DeleteAccount me={me} /></section> },
  ];
  return (
    <>
      <h1>Settings</h1>
      {/* Coming back from linking Google lands on the sign-in methods. */}
      <SectionPanel label="Settings sections" sections={sections} defaultId={params.get("linked") ? "sign-in" : "profile"} />
    </>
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

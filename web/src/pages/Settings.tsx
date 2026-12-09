import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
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
    </section>
  );
}

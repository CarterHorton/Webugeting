import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { checkPassword } from "../../../shared/password";
import type { Me } from "../../../shared/types";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { PasswordChecklist } from "../components/PasswordChecklist";

/** Reads `u` (user id) and `t` (token) from the link's #fragment, which never reaches any server log. */
export function readResetLink(hash: string): { userId: string; token: string } | null {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const userId = p.get("u");
  const token = p.get("t");
  return userId && token ? { userId, token } : null;
}

export function ResetPassword() {
  const { setMe } = useAuth();
  const navigate = useNavigate();
  const [link] = useState(() => readResetLink(location.hash));
  const [username, setUsername] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(link ? "" : "This reset link is incomplete. Request a new one.");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!link) return;
    // Keep the token out of the address bar and browser history once it's been read.
    history.replaceState(null, "", location.pathname);
    api<{ username: string }>("/auth/reset-password/check", { body: link }).then(
      (r) => setUsername(r.username),
      (e) => setError(errorText(e)),
    );
  }, [link]);

  const strongEnough = username !== null && checkPassword(password, { username, email: "" }).length === 0;
  const matches = password === confirm;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!link || !strongEnough || !matches) return;
    setBusy(true);
    setError("");
    try {
      setMe(await api<Me>("/auth/reset-password", { body: { ...link, password } }));
      navigate("/dashboard");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card narrow">
      <h1>Choose a new password</h1>
      {username === null ? (
        error ? (
          <>
            <p className="error" role="alert">{error}</p>
            <p><Link to="/forgot-password">Request a new link</Link></p>
          </>
        ) : (
          <p className="muted">Checking your link…</p>
        )
      ) : (
        <form onSubmit={submit} className="stack">
          <p className="muted">For @{username}</p>
          <input type="text" autoComplete="username" value={username} readOnly hidden />
          <label>
            New password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
          </label>
          <PasswordChecklist password={password} username={username} email="" />
          <label>
            Confirm new password
            <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
            {confirm && !matches && <span className="hint error">Passwords don't match</span>}
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" disabled={busy || !strongEnough || !matches}>{busy ? "Saving…" : "Set new password"}</button>
        </form>
      )}
    </section>
  );
}

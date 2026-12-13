import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { validateEmail } from "../../../shared/email";
import { isStrongPassword } from "../../../shared/password";
import type { Me } from "../../../shared/types";
import { validateNewUsername } from "../../../shared/username";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { PasswordChecklist } from "../components/PasswordChecklist";
import { safeNext } from "./Login";

/** Debounced live check that a username is valid and not taken. */
export function useUsernameCheck(username: string): string {
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!username) {
      setStatus("");
      return;
    }
    const v = validateNewUsername(username);
    if (!v.ok) {
      setStatus(v.error);
      return;
    }
    setStatus("Checking…");
    const t = setTimeout(() => {
      api<{ available: boolean; reason?: string }>(`/auth/username-available?username=${encodeURIComponent(v.value)}`)
        .then((r) => setStatus(r.available ? `@${v.value} is available` : (r.reason ?? "That username is taken")))
        .catch(() => setStatus(""));
    }, 350);
    return () => clearTimeout(t);
  }, [username]);
  return status;
}

export function Register() {
  const [params] = useSearchParams();
  const { setMe } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [emailOptIn, setEmailOptIn] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const usernameStatus = useUsernameCheck(username);

  const canSubmit =
    validateNewUsername(username).ok &&
    validateEmail(email).ok &&
    isStrongPassword(password, { username, email }) &&
    password === confirm;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setMe(await api<Me>("/auth/register", { body: { username, email, password, emailOptIn } }));
      navigate(safeNext(params.get("next")));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card narrow">
      <h1>Create your account</h1>
      <form onSubmit={submit} className="stack">
        <label>
          Username
          <div className="prefixed">
            <span>@</span>
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
          </div>
          {usernameStatus && <span className="hint">{usernameStatus}</span>}
        </label>
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
        </label>
        <PasswordChecklist password={password} username={username} email={email} />
        <label>
          Confirm password
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
          {confirm && confirm !== password && <span className="hint error">Passwords don't match</span>}
        </label>
        <label className="check">
          <input type="checkbox" checked={emailOptIn} onChange={(e) => setEmailOptIn(e.target.checked)} />
          Email me the weekly leaderboard results
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={!canSubmit || busy}>{busy ? "Creating…" : "Create account"}</button>
      </form>
      <div className="divider">or</div>
      <a className="button secondary block" href="/api/auth/google">Sign up with Google</a>
      <p className="muted">
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
    </section>
  );
}

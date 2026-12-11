import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { Me } from "../../../shared/types";
import { api, errorText } from "../api";
import { useAuth } from "../auth";

const OAUTH_ERRORS: Record<string, string> = {
  google_state: "Google sign-in expired or was interrupted. Please try again.",
  google_failed: "Google sign-in failed. Please try again.",
  google_unverified: "Your Google email isn't verified.",
  google_email: "Your Google account has no usable email.",
  google_link_session: "Sign in again before linking Google.",
  email_in_use: "An account with that email already exists. Sign in with your password, then link Google in Settings.",
};

/** Only allow in-app relative redirects (prevents open redirects via ?next=). */
export function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export function Login() {
  const [params] = useSearchParams();
  const { setMe } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(OAUTH_ERRORS[params.get("error") ?? ""] ?? "");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setMe(await api<Me>("/auth/login", { body: { identifier, password } }));
      navigate(safeNext(params.get("next")));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card narrow">
      <h1>Sign in</h1>
      <form onSubmit={submit} className="stack">
        <label>
          Username or email
          <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" required />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          <Link to="/forgot-password" className="hint">Forgot password?</Link>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <div className="divider">or</div>
      <a className="button secondary block" href="/api/auth/google">Continue with Google</a>
      <p className="muted">
        New here? <Link to={`/register${params.get("next") ? `?next=${encodeURIComponent(params.get("next") as string)}` : ""}`}>Create an account</Link>
      </p>
    </section>
  );
}

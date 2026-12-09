import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, errorText } from "../api";

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/auth/forgot-password", { body: { email } });
      setSent(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card narrow">
      <h1>Reset your password</h1>
      {sent ? (
        <>
          <p role="status">
            If an account uses <strong>{email}</strong>, we've sent it a link to choose a new password. It expires in 30 minutes.
          </p>
          <p className="muted small">Nothing after a few minutes? Check your spam folder, or try again.</p>
          <p><Link to="/login">Back to sign in</Link></p>
        </>
      ) : (
        <form onSubmit={submit} className="stack">
          <p className="muted">Enter the email you signed up with and we'll send you a reset link.</p>
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</button>
          <p className="muted"><Link to="/login">Back to sign in</Link></p>
        </form>
      )}
    </section>
  );
}

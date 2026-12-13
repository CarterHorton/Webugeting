import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import type { Me } from "../../../shared/types";
import { validateNewUsername } from "../../../shared/username";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { useUsernameCheck } from "./Register";

/** Last step of signing up with Google: pick the unique @username. */
export function ChooseUsername() {
  const { setMe } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [emailOptIn, setEmailOptIn] = useState(true);
  const [error, setError] = useState("");
  const status = useUsernameCheck(username);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      setMe(await api<Me>("/auth/google/complete", { body: { username, emailOptIn } }));
      navigate("/dashboard");
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section className="card narrow">
      <h1>Pick your username</h1>
      <p className="muted">This is how friends will find you. It can't be changed later.</p>
      <form onSubmit={submit} className="stack">
        <label>
          Username
          <div className="prefixed">
            <span>@</span>
            <input value={username} onChange={(e) => setUsername(e.target.value)} required />
          </div>
          {status && <span className="hint">{status}</span>}
        </label>
        <label className="check">
          <input type="checkbox" checked={emailOptIn} onChange={(e) => setEmailOptIn(e.target.checked)} />
          Email me the weekly leaderboard results
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={!validateNewUsername(username).ok}>Finish sign-up</button>
      </form>
    </section>
  );
}

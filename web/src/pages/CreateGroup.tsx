import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { computeGroupEndDate, type DurationUnit } from "../../../shared/time";
import type { GroupSummary } from "../../../shared/types";
import { api, errorText } from "../api";
import { localToday } from "../lib/stats";

export function CreateGroup() {
  const navigate = useNavigate();
  const today = localToday();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [amount, setAmount] = useState(4);
  const [unit, setUnit] = useState<DurationUnit>("weeks");
  const [trackExpenses, setTrackExpenses] = useState(false);
  const [error, setError] = useState("");

  // Computed in the browser with the same rules the server uses.
  const end = computeGroupEndDate(startDate, { amount, unit });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const g = await api<GroupSummary>("/groups", { body: { name, description, startDate, duration: { amount, unit }, trackExpenses } });
      navigate(`/groups/${g.id}?tab=members`);
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section className="card narrow">
      <h1>Start a challenge</h1>
      <form onSubmit={submit} className="stack">
        <label>
          Challenge name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required placeholder="Winter Side-Hustle Showdown" />
        </label>
        <label>
          Description <span className="muted small">(optional)</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={3} />
        </label>
        <div className="row">
          <label>
            Starts
            <input type="date" value={startDate} min={today} onChange={(e) => setStartDate(e.target.value)} required />
          </label>
          <label>
            Lasts
            <input type="number" min={1} max={unit === "days" ? 731 : unit === "weeks" ? 104 : 24} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
          </label>
          <label>
            &nbsp;
            <select value={unit} onChange={(e) => setUnit(e.target.value as DurationUnit)}>
              <option value="days">days</option>
              <option value="weeks">weeks</option>
              <option value="months">months</option>
            </select>
          </label>
        </div>
        <p className={end.ok ? "muted" : "error"}>
          {end.ok ? `Runs ${startDate} through the day before ${end.value}. Leaderboards publish Sundays at 09:00 UTC.` : end.error}
        </p>
        <label className="check">
          <input type="checkbox" checked={trackExpenses} onChange={(e) => setTrackExpenses(e.target.checked)} />
          <span>
            Track expenses and rank by profit
            <span className="hint"> Members also log what they spent (supplies, gas, fees). The leaderboard ranks earned minus spent. Can be changed until the first entry is logged.</span>
          </span>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={!end.ok}>Create challenge</button>
      </form>
    </section>
  );
}

import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { formatCents, parseDollarsToCents } from "../../../shared/money";
import { monthlyBudgetPace } from "../../../shared/monthly-budget";
import { monthlyOverview, monthRange } from "../../../shared/overview";
import type { SpendingEntry } from "../../../shared/spending";
import type { PrivateEntry } from "../../../shared/types";
import { api, errorText } from "../api";
import { localToday } from "../lib/stats";
import { useLogSheet } from "./LogSheet";

/** "December", for the month containing `date`. */
export function monthName(date: string): string {
  const [y, m] = date.split("-").map(Number) as [number, number];
  return new Date(y, m - 1, 1).toLocaleString("en-US", { month: "long" });
}

/** This month's budget: what's left, a bar, the days left and whether spending is on pace. */
export function BudgetSummary({ budgetCents, spentCents, today }: { budgetCents: number; spentCents: number; today: string }) {
  const pace = monthlyBudgetPace({ budgetCents, spentCents, today, month: monthRange(today) });
  const over = pace.leftCents < 0;
  return (
    <div className="month-budget">
      <span className="eyebrow">{monthName(today)} budget</span>
      <p className="month-budget-left">
        <span className="mono">{formatCents(Math.abs(pace.leftCents))}</span>{" "}
        <span className="muted">{over ? "over" : "left"} of {formatCents(budgetCents)}</span>
      </p>
      <div className="bar-track" role="progressbar" aria-label="Budget used" aria-valuenow={Math.round(pace.usedFraction * 100)} aria-valuemin={0} aria-valuemax={100}>
        <span className={`bar-fill${pace.status === "on pace" ? "" : " warn"}`} style={{ width: `${pace.usedFraction * 100}%` }} />
      </div>
      <p className="muted small">
        {pace.daysLeft} day{pace.daysLeft === 1 ? "" : "s"} left · {pace.status}
      </p>
    </div>
  );
}

/** Home's budget card: loads this month's spending itself and refreshes after every log. */
export function HomeBudget() {
  const { version } = useLogSheet();
  const today = localToday();
  const [state, setState] = useState<{ budgetCents: number | null; spentCents: number } | null>(null);

  useEffect(() => {
    const month = monthRange(today);
    (async () => {
      const [setup, list, earnings] = await Promise.all([
        api<{ monthlyBudgetCents?: number | null }>("/me/spending/setup"),
        api<{ entries: SpendingEntry[] }>(`/me/spending/entries?from=${month.startDate}&to=${month.endDate}`),
        api<PrivateEntry[]>("/me/entries"),
      ]);
      const spentCents = monthlyOverview({ spending: list.entries, earnings, essentials: {}, month }).spentCents;
      setState({ budgetCents: setup.monthlyBudgetCents ?? null, spentCents });
    })().catch(() => setState(null)); // Optional: Home works without it.
  }, [today, version]);

  if (!state) return null;
  return (
    <section className="card home-budget" aria-label={`${monthName(today)} budget`}>
      {state.budgetCents ? (
        <>
          <BudgetSummary budgetCents={state.budgetCents} spentCents={state.spentCents} today={today} />
          <Link to="/spending" className="small">Open Budget →</Link>
        </>
      ) : (
        <p className="muted">
          {formatCents(state.spentCents)} spent in {monthName(today)}. <Link to="/spending">Set a monthly budget →</Link>
        </p>
      )}
    </section>
  );
}

/** Set, change or remove the monthly budget (Budget page). */
export function MonthlyBudgetForm({ budgetCents, onChange }: { budgetCents: number | null; onChange: (cents: number | null) => void }) {
  const [amount, setAmount] = useState(budgetCents ? (budgetCents / 100).toFixed(2) : "");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const parsed = parseDollarsToCents(amount);

  async function save(cents: number | null) {
    setError("");
    setSaved(false);
    try {
      const res = await api<{ amountCents: number | null }>("/me/spending/monthly-budget", { method: "PUT", body: { amountCents: cents } });
      onChange(res.amountCents);
      if (res.amountCents === null) setAmount("");
      setSaved(true);
    } catch (err) {
      setError(errorText(err));
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (parsed.ok) void save(parsed.value);
  }

  return (
    <form onSubmit={submit} className="row">
      <label>
        Monthly budget
        <span className="amount">
          <span aria-hidden="true">$</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" aria-label="Monthly budget" />
        </span>
      </label>
      <button type="submit" disabled={!parsed.ok}>{budgetCents ? "Update" : "Set budget"}</button>
      {budgetCents !== null && (
        <button type="button" className="secondary" onClick={() => void save(null)}>Remove</button>
      )}
      {amount && !parsed.ok && <span className="hint error">{parsed.error}</span>}
      {error && <p className="error">{error}</p>}
      {saved && <span className="success small" role="status">Saved.</span>}
    </form>
  );
}

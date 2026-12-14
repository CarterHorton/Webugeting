import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { categoryLabel, DEFAULT_CATEGORIES, type Category } from "../../../shared/categories";
import { hustleEntries } from "../../../shared/income";
import { formatCents, parseDollarsToCents } from "../../../shared/money";
import { isEntryDateLocked, weekIdForDate } from "../../../shared/time";
import { CHALLENGE_TYPE_LABEL } from "../../../shared/challenge";
import type { GroupDetail, GroupSummary, OnboardingView, PrivateEntry } from "../../../shared/types";
import { NOTE_MAX } from "../../../shared/validation";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { CategoryBars } from "../components/CategoryBars";
import { GlobalTopHustles } from "../components/GlobalTopHustles";
import { InvitesCard } from "../components/InvitesCard";
import { SectionPanel, type PanelSection } from "../components/SectionPanel";
import { PersonalizeCard, WeeklyGoal } from "../components/OnboardingCards";
import { useSocial } from "../lib/social";
import { categoryBreakdown, localToday } from "../lib/stats";

export function Dashboard() {
  const { me } = useAuth();
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [details, setDetails] = useState<GroupDetail[]>([]);
  const [entries, setEntries] = useState<PrivateEntry[]>([]);
  const [loadError, setLoadError] = useState("");
  const [onboarding, setOnboarding] = useState<OnboardingView | null>(null);
  const { social, reload: reloadSocial } = useSocial();

  const load = useCallback(async () => {
    try {
      const [g, e] = await Promise.all([api<GroupSummary[]>("/groups"), api<PrivateEntry[]>("/me/entries")]);
      setGroups(g);
      // Private job income lives on the Spending page; hustle stats never include it.
      setEntries(hustleEntries(e));
      setDetails(await Promise.all(g.filter((x) => x.status !== "archived").map((x) => api<GroupDetail>(`/groups/${x.id}`))));
    } catch (err) {
      setLoadError(errorText(err));
    }
  }, []);

  useEffect(() => {
    void load();
    // Only for the goal ring and the personalize card; the dashboard works without it.
    api<OnboardingView>("/me/onboarding").then(setOnboarding, () => {});
  }, [load]);

  const today = localToday();
  const thisWeek = weekIdForDate(today);
  const allCustom = useMemo(() => details.flatMap((d) => d.customCategories), [details]);
  const total = entries.reduce((s, e) => s + e.amountCents, 0);
  const weekTotal = entries.filter((e) => weekIdForDate(e.date) === thisWeek).reduce((s, e) => s + e.amountCents, 0);
  const anyExpenses = entries.some((e) => (e.expenseCents ?? 0) > 0);

  async function remove(id: string) {
    if (!confirm("Delete this entry? It will also be removed from your groups.")) return;
    try {
      await api(`/me/entries/${id}`, { method: "DELETE" });
      setEntries((prev) => prev.filter((e) => e.id !== id));
    } catch (err) {
      alert(errorText(err));
    }
  }

  const sections: PanelSection[] = [
    {
      id: "overview",
      label: "Overview",
      content: (
        <>
          <div className="stats-row">
            {onboarding?.profile.weeklyGoalCents ? <WeeklyGoal goalCents={onboarding.profile.weeklyGoalCents} weekCents={weekTotal} /> : null}
            <div className="stat">
              <span className="stat-value">{formatCents(weekTotal)}</span>
              <span className="stat-label">This week</span>
            </div>
            <div className="stat">
              <span className="stat-value">{formatCents(total)}</span>
              <span className="stat-label">All time</span>
            </div>
            <div className="stat">
              <span className="stat-value">{groups.filter((g) => g.status !== "archived").length}</span>
              <span className="stat-label">Active challenges</span>
            </div>
          </div>
          {me && <PersonalizeCard me={me} view={onboarding} />}
        </>
      ),
    },
    {
      id: "log",
      label: "Log earnings",
      content: <EntryForm groups={details.filter((d) => d.type === "hustle")} onSaved={(e) => setEntries((prev) => [e, ...prev])} />,
    },
    {
      id: "challenges",
      label: "Your challenges",
      content: (
        <section className="card">
          <div className="row spread">
            <h2>Your challenges</h2>
            <Link className="button small" to="/groups/new">New challenge</Link>
          </div>
          {groups.length === 0 ? (
            <p className="muted">You're not in any challenges yet. Start one and send your friends the invite link.</p>
          ) : (
            <ul className="list">
              {groups.map((g) => (
                <li key={g.id}>
                  <Link to={`/groups/${g.id}`}>{g.name}</Link>{" "}
                  <span className={`badge ${g.status}`}>{g.status}</span>
                  <div className="muted small">
                    {CHALLENGE_TYPE_LABEL[g.type]} · {g.memberCount} member{g.memberCount === 1 ? "" : "s"} · {g.startDate} → {g.endDate}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ),
    },
    {
      id: "sources",
      label: "Where your money comes from",
      content: (
        <section className="card">
          <h2>Where your money comes from</h2>
          <CategoryBars data={categoryBreakdown(entries)} custom={allCustom} />
        </section>
      ),
    },
    { id: "top-hustles", label: "Top hustles", content: <GlobalTopHustles /> },
    {
      id: "entries",
      label: "Your entries",
      content: (
        <section className="card">
          <h2>Your entries</h2>
          {entries.length === 0 ? (
            <p className="muted">Nothing logged yet.</p>
          ) : (
            <table className="entries">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Category</th>
                  <th scope="col">Note</th>
                  <th scope="col" className="num">Earned</th>
                  {anyExpenses && <th scope="col" className="num">Spent</th>}
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td>{e.date}</td>
                    <td>{categoryLabel(e.categoryId, allCustom)}</td>
                    <td>{e.note}{e.note && !e.shareNote && <span className="muted small"> (private)</span>}</td>
                    <td className="num">{formatCents(e.amountCents)}</td>
                    {anyExpenses && <td className="num">{e.expenseCents ? formatCents(e.expenseCents) : "—"}</td>}
                    <td>
                      {isEntryDateLocked(e.date, Date.now()) ? (
                        <span className="muted small" title="This week's leaderboard is published">locked</span>
                      ) : (
                        <button className="link danger" onClick={() => remove(e.id)}>Delete</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ),
    },
  ];

  return (
    <>
      <h1>Hey @{me?.username}</h1>
      {loadError && <p className="error">{loadError}</p>}
      <InvitesCard social={social} onChange={reloadSocial} />
      <SectionPanel label="Dashboard sections" sections={sections} />
    </>
  );
}

export function EntryForm({ groups, onSaved }: { groups: GroupDetail[]; onSaved: (e: PrivateEntry) => void }) {
  const today = localToday();
  const [amount, setAmount] = useState("");
  const [expense, setExpense] = useState("");
  const [categoryId, setCategoryId] = useState("freelance");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [shareNote, setShareNote] = useState(true);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Default: share with every active group.
  const chosen = selected ?? new Set(groups.map((g) => g.id));
  const customChoices: (Category & { group: string })[] = groups
    .filter((g) => chosen.has(g.id))
    .flatMap((g) => g.customCategories.map((c) => ({ ...c, group: g.name })));
  // Expenses only matter (and are only asked for) when a selected group ranks by profit.
  const showExpenses = groups.some((g) => chosen.has(g.id) && g.trackExpenses);
  const parsedExpense = showExpenses && expense.trim() ? parseDollarsToCents(expense, { allowZero: true }) : ({ ok: true, value: 0 } as const);
  const expenseCents = parsedExpense.ok ? parsedExpense.value : 0;
  // A supplies-only day: $0 earned is fine when something was spent.
  const parsed = parseDollarsToCents(amount.trim() || (expenseCents > 0 ? "0" : ""), { allowZero: expenseCents > 0 });
  const canSubmit = parsed.ok && parsedExpense.ok;

  function toggle(id: string) {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!parsed.ok || !canSubmit) return;
    setMessage(null);
    try {
      const res = await api<{ entry: PrivateEntry; errors: string[] }>("/me/entries", {
        body: { amountCents: parsed.value, expenseCents, categoryId, date, note, shareNote, groupIds: [...chosen] },
      });
      onSaved(res.entry);
      setAmount("");
      setExpense("");
      setNote("");
      setMessage(
        res.errors.length
          ? { kind: "error", text: `Saved, but: ${res.errors.join("; ")}` }
          : {
              kind: "ok",
              text: res.entry.expenseCents
                ? `Logged ${formatCents(res.entry.amountCents)} earned, ${formatCents(res.entry.expenseCents)} spent.`
                : `Logged ${formatCents(res.entry.amountCents)}. Nice work!`,
            },
      );
    } catch (err) {
      setMessage({ kind: "error", text: errorText(err) });
    }
  }

  return (
    <section className="card">
      <h2>Log earnings</h2>
      <form onSubmit={submit} className="stack">
        <div className="row">
          <label className="grow">
            Amount
            <div className="prefixed">
              <span>$</span>
              <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required={expenseCents === 0} />
            </div>
            {amount && !parsed.ok && <span className="hint error">{parsed.error}</span>}
          </label>
          {showExpenses && (
            <label className="grow">
              Spent
              <div className="prefixed">
                <span>$</span>
                <input inputMode="decimal" value={expense} onChange={(e) => setExpense(e.target.value)} placeholder="0.00" aria-describedby="spent-hint" />
              </div>
              {expense && !parsedExpense.ok ? (
                <span className="hint error">{parsedExpense.error}</span>
              ) : (
                <span className="hint" id="spent-hint">Supplies, gas, fees</span>
              )}
            </label>
          )}
          <label>
            Date
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required />
          </label>
        </div>
        <label>
          Category
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {DEFAULT_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
            {customChoices.length > 0 && (
              <optgroup label="Group categories">
                {customChoices.map((c) => (
                  <option key={`${c.group}-${c.id}`} value={c.id}>{c.label} ({c.group})</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <label>
          How did you make it? <span className="muted small">(optional)</span>
          <textarea value={note} maxLength={NOTE_MAX} rows={3} onChange={(e) => setNote(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={shareNote} onChange={(e) => setShareNote(e.target.checked)} />
          Share this note with my groups
        </label>
        {groups.length > 0 && (
          <fieldset>
            <legend>Count it toward</legend>
            {groups.map((g) => (
              <label key={g.id} className="check">
                <input type="checkbox" checked={chosen.has(g.id)} onChange={() => toggle(g.id)} />
                {g.name}
              </label>
            ))}
          </fieldset>
        )}
        {message && <p className={message.kind === "ok" ? "success" : "error"} role="status">{message.text}</p>}
        <button type="submit" disabled={!canSubmit}>Log it</button>
      </form>
    </section>
  );
}

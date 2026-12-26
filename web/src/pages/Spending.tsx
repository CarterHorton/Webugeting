import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatCents, parseDollarsToCents } from "../../../shared/money";
import type { CheckIn, SpendingEntry } from "../../../shared/spending";
import { isIncomeEntry } from "../../../shared/income";
import type { RecurringRule } from "../../../shared/recurring";
import type { GroupSubcategory } from "../../../shared/budget-group";
import type { GroupDetail, GroupSummary, PrivateEntry } from "../../../shared/types";
import {
  countsAsEssential,
  SPENDING_CATEGORIES,
  spendingCategoryLabel,
  type EssentialOverride,
  type PersonalSubcategory,
  type SpendingCategoryId,
} from "../../../shared/spending-categories";
import { addDays, isEntryDateLocked, isoDateToMs, isWithinPersonalHistory, PERSONAL_HISTORY_DAYS, weekIdForDate } from "../../../shared/time";
import { NOTE_MAX } from "../../../shared/validation";
import { api, errorText } from "../api";
import { CategoryBars } from "../components/CategoryBars";
import { SectionPanel, type PanelSection } from "../components/SectionPanel";
import { BudgetSummary, MonthlyBudgetForm } from "../components/MonthlyBudget";
import { monthlyOverview, monthRange, type MonthlyOverview as Overview } from "../../../shared/overview";
import { categoriesByRecentUse } from "../lib/budget";
import { localToday, percentOf } from "../lib/stats";

export interface Setup {
  subcategories: PersonalSubcategory[];
  essentials: EssentialOverride;
  rules: RecurringRule[];
  /** The private monthly budget; null when not set. */
  monthlyBudgetCents: number | null;
}

/** Personal budgeting: log spending fast and see the month (docs/BUDGET_CHALLENGE.md §10). */
export function Spending() {
  const today = localToday();
  const month = monthRange(today);
  const [entries, setEntries] = useState<SpendingEntry[]>([]);
  const [checkIns, setCheckIns] = useState<CheckIn[]>([]);
  const [earnings, setEarnings] = useState<PrivateEntry[]>([]);
  const [setup, setSetup] = useState<Setup>({ subcategories: [], essentials: {}, rules: [], monthlyBudgetCents: null });
  const [loadError, setLoadError] = useState("");
  const [groupSubs, setGroupSubs] = useState<GroupSubcategoryChoice[]>([]);

  const load = useCallback(async () => {
    try {
      // The previous month too, so "recently used" and "same as last time" work on the 1st.
      const [list, s, e] = await Promise.all([
        api<{ entries: SpendingEntry[]; checkIns: CheckIn[] }>(`/me/spending/entries?from=${month.previousStart}&to=${month.endDate}`),
        api<Setup>("/me/spending/setup"),
        api<PrivateEntry[]>("/me/entries"),
      ]);
      setEarnings(e);
      setEntries(list.entries);
      setCheckIns(list.checkIns);
      setSetup(s);
    } catch (err) {
      setLoadError(errorText(err));
    }
  }, [month.previousStart, month.endDate]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    // Optional: logging works without them.
    loadGroupSubcategories().then(setGroupSubs, () => setGroupSubs([]));
  }, []);

  const thisMonth = entries.filter((e) => e.date >= month.startDate && e.date < month.endDate);
  const income = earnings.filter((e) => isIncomeEntry(e) && e.date >= month.startDate && e.date < month.endDate);
  const hustleCosts = earnings.filter((e) => (e.expenseCents ?? 0) > 0 && e.date >= month.startDate && e.date < month.endDate);
  const overview = monthlyOverview({ spending: entries, earnings, essentials: setup.essentials, month });

  async function remove(e: SpendingEntry) {
    if (!confirm("Delete this entry?")) return;
    try {
      await api(`/me/spending/entries/${e.date}/${e.id}`, { method: "DELETE" });
      setEntries((prev) => prev.filter((x) => x.id !== e.id));
    } catch (err) {
      alert(errorText(err));
    }
  }

  async function removeIncome(id: string) {
    if (!confirm("Delete this income entry?")) return;
    try {
      await api(`/me/entries/${id}`, { method: "DELETE" });
      setEarnings((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      alert(errorText(err));
    }
  }

  const subLabel = (e: SpendingEntry) =>
    e.groupSubcategory
      ? groupSubs.find((g) => g.groupId === e.groupSubcategory?.groupId && g.sub.id === e.groupSubcategory.id)?.sub.label
      : setup.subcategories.find((s) => s.id === e.subcategoryId)?.label;

  const sections: PanelSection[] = [
    {
      id: "overview",
      label: "Overview",
      content: (
        <>
          <section className="card">
            {setup.monthlyBudgetCents !== null && <BudgetSummary budgetCents={setup.monthlyBudgetCents} spentCents={overview.spentCents} today={today} />}
            <MonthlyBudgetForm
              key={setup.monthlyBudgetCents ?? "none"}
              budgetCents={setup.monthlyBudgetCents}
              onChange={(monthlyBudgetCents) => setSetup((prev) => ({ ...prev, monthlyBudgetCents }))}
            />
            <p className="muted small">Private: only you see it. It covers all spending, plus hustle costs.</p>
          </section>
          <MonthlyOverview overview={overview} />
        </>
      ),
    },
    {
      id: "log",
      label: "Log spending",
      content: <SpendingForm recent={entries} subcategories={setup.subcategories} groupSubcategories={groupSubs} onSaved={(e) => setEntries((prev) => [e, ...prev])} />,
    },
    {
      id: "income",
      label: "Log income",
      content: (
        <>
          <IncomeForm onSaved={(e) => setEarnings((prev) => [e, ...prev])} />
          {income.length > 0 && (
            <section className="card">
              <h2>This month's job / other income</h2>
              <ul className="list">
                {income.map((e) => (
                  <li key={e.id}>
                    {e.date} · {formatCents(e.amountCents)} {e.note && <span className="muted">{e.note}</span>}{" "}
                    {isWithinPersonalHistory(e.date, Date.now()) && (
                      <button type="button" className="link danger" onClick={() => removeIncome(e.id)}>Delete</button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      ),
    },
    {
      id: "check-in",
      label: "Nothing to log?",
      content: (
        <section className="card">
          <h2>Nothing to log?</h2>
          <p className="muted">Check in on days you spent nothing in the categories your challenges count. Essentials are fine.</p>
          <CheckInButton today={today} checkIns={checkIns} onChange={setCheckIns} />
        </section>
      ),
    },
    {
      id: "entries",
      label: "This month's spending",
      content: (
        <section className="card">
          <h2>This month's spending</h2>
          {thisMonth.length === 0 && hustleCosts.length === 0 ? (
            <p className="muted">No spending logged this month.</p>
          ) : (
            <div className="table-scroll">
              <table className="entries">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Category</th>
                    <th scope="col">Note</th>
                    <th scope="col" className="num">Amount</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {thisMonth.map((e) => (
                    <tr key={e.id}>
                      <td>{e.date}</td>
                      <td>
                        {spendingCategoryLabel(e.categoryId)}
                        {subLabel(e) && <span className="muted small"> · {subLabel(e)}</span>}
                        {e.recurringRuleId && <span className="muted small"> (repeating)</span>}
                      </td>
                      <td className="wrap">{e.note}</td>
                      <td className="num">{formatCents(e.amountCents)}</td>
                      <td>
                        {!isWithinPersonalHistory(e.date, Date.now()) ? (
                          <span className="muted small" title={`Older than ${PERSONAL_HISTORY_DAYS} days`}>locked</span>
                        ) : (
                          <button className="link danger" onClick={() => remove(e)}>Delete</button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {hustleCosts.map((e) => (
                    <tr key={`hustle-${e.id}`}>
                      <td>{e.date}</td>
                      <td>Hustle</td>
                      <td className="muted small">From your earnings log</td>
                      <td className="num">{formatCents(e.expenseCents ?? 0)}</td>
                      <td />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ),
    },
    {
      id: "repeating",
      label: "Repeating spending",
      content: (
        <RecurringRules
          rules={setup.rules}
          onChange={(rules) => {
            setSetup((prev) => ({ ...prev, rules }));
            // A new rule that is due today has already created today's entry.
            void load();
          }}
        />
      ),
    },
    { id: "categories", label: "Your categories", content: <CategorySettings setup={setup} onChange={setSetup} /> },
  ];

  return (
    <>
      <h1>Budget</h1>
      {loadError && <p className="error">{loadError}</p>}
      <SectionPanel label="Spending sections" sections={sections} />
    </>
  );
}

/** Spent vs. income, the essential split and category bars for one month. */
export function MonthlyOverview({ overview }: { overview: Overview }) {
  const o = overview;
  return (
    <section className="card">
      <h2>This month</h2>
      <div className="stats-row">
        <div className="stat">
          <span className="stat-value">{formatCents(o.spentCents)}</span>
          <span className="stat-label">Spent</span>
        </div>
        <div className="stat">
          <span className="stat-value">{formatCents(o.incomeCents)}</span>
          <span className="stat-label">Income</span>
        </div>
        <div className="stat">
          <span className="stat-value">{o.savingsRate === null ? "—" : `${Math.round(o.savingsRate * 1000) / 10}%`}</span>
          <span className="stat-label">Savings rate</span>
          {o.savingsRate === null && <span className="muted small">No income logged this month</span>}
        </div>
      </div>
      <p className="muted">
        Essentials {formatCents(o.essentialCents)} ({percentOf(o.essentialCents, o.spentCents)}%) · Non-essentials{" "}
        {formatCents(o.nonEssentialCents)} ({percentOf(o.nonEssentialCents, o.spentCents)}%)
        {o.hustleCents > 0 && <> · Hustle {formatCents(o.hustleCents)} ({percentOf(o.hustleCents, o.spentCents)}%)</>}
      </p>
      <CategoryBars data={o.categories} labelFor={spendingCategoryLabel} emptyText="No spending logged this month." />
    </section>
  );
}

/**
 * Fast logging: a large amount field, recently used categories first, and
 * "same as last time" for the chosen category.
 */
export function SpendingForm({
  recent,
  subcategories,
  groupSubcategories = [],
  defaultDate,
  onSaved,
}: {
  recent: readonly SpendingEntry[];
  subcategories: readonly PersonalSubcategory[];
  /** Subcategories from the user's active budget challenges (only that challenge sees the choice). */
  groupSubcategories?: readonly GroupSubcategoryChoice[];
  /** The day to start on, e.g. the last one used when entering a week at once. Today by default. */
  defaultDate?: string;
  onSaved: (e: SpendingEntry) => void;
}) {
  const today = localToday();
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState<SpendingCategoryId | null>(null);
  const [subcategoryId, setSubcategoryId] = useState("");
  // The day stays picked after each save, so a week can be entered one day at a time.
  const [date, setDate] = useState(defaultDate ?? today);
  const [note, setNote] = useState("");
  const [shared, setShared] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const parsed = parseDollarsToCents(amount);
  const order = categoriesByRecentUse(recent);
  const last = categoryId ? recent.find((e) => e.categoryId === categoryId && !e.recurringRuleId) : undefined;
  const subs = subcategories.filter((s) => s.parentId === categoryId);
  const groupSubs = groupSubcategories.filter((g) => g.sub.parentId === categoryId);

  function pick(id: SpendingCategoryId) {
    setCategoryId(id);
    setSubcategoryId("");
  }

  function sameAsLast() {
    if (!last) return;
    setAmount((last.amountCents / 100).toFixed(2));
    setSubcategoryId(last.subcategoryId ?? (last.groupSubcategory ? `g:${last.groupSubcategory.groupId}:${last.groupSubcategory.id}` : ""));
    setNote(last.note);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!parsed.ok || !categoryId) return;
    setMessage(null);
    try {
      const saved = await api<SpendingEntry>("/me/spending/entries", {
        body: { amountCents: parsed.value, categoryId, ...subcategoryBody(subcategoryId), date, note, shared },
      });
      onSaved(saved);
      setAmount("");
      setNote("");
      const day = saved.date === today ? "" : ` for ${dayLabel(saved.date, { weekday: "short", month: "short", day: "numeric" })}`;
      setMessage({ kind: "ok", text: `Logged ${formatCents(saved.amountCents)} on ${spendingCategoryLabel(saved.categoryId)}${day}.` });
    } catch (err) {
      setMessage({ kind: "error", text: errorText(err) });
    }
  }

  return (
    <section className="card">
      <h2>Log spending</h2>
      <form onSubmit={submit} className="stack">
        <label>
          Amount
          <span className="amount">
            <span aria-hidden="true">$</span>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus aria-label="Amount" />
          </span>
          {amount && !parsed.ok && <span className="hint error">{parsed.error}</span>}
        </label>
        <fieldset className="chip-group" role="group" aria-label="Category">
          <legend>Category</legend>
          <div className="chips">
            {order.map((id) => (
              <button type="button" key={id} className={categoryId === id ? "chip on" : "chip"} aria-pressed={categoryId === id} onClick={() => pick(id)}>
                {spendingCategoryLabel(id)}
              </button>
            ))}
          </div>
        </fieldset>
        {last && (
          <button type="button" className="link" onClick={sameAsLast}>
            Same as last time ({formatCents(last.amountCents)})
          </button>
        )}
        {(subs.length > 0 || groupSubs.length > 0) && (
          <label>
            Subcategory
            <select value={subcategoryId} onChange={(e) => setSubcategoryId(e.target.value)}>
              <option value="">None</option>
              {subs.length > 0 && (
                <optgroup label="Yours (private)">
                  {subs.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </optgroup>
              )}
              {groupSubs.length > 0 && (
                <optgroup label="Your challenges'">
                  {groupSubs.map((g) => (
                    <option key={`${g.groupId}:${g.sub.id}`} value={`g:${g.groupId}:${g.sub.id}`}>{g.sub.label} ({g.groupName})</option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}
        <fieldset className="chip-group" role="group" aria-label="Day">
          <legend>Day</legend>
          <div className="chips">
            {weekSoFar(today).map((d) => (
              <button type="button" key={d} className={date === d ? "chip on" : "chip"} aria-pressed={date === d} onClick={() => setDate(d)}>
                {d === today ? "Today" : `${dayLabel(d, { weekday: "short" })} ${Number(d.slice(8))}`}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="row">
          <label>
            Date
            <input type="date" value={date} min={addDays(today, -PERSONAL_HISTORY_DAYS)} max={addDays(today, 1)} onChange={(e) => setDate(e.target.value)} required />
          </label>
          <label className="grow">
            Note <span className="muted small">(optional)</span>
            <input value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        {date < today && (
          <p className="muted small">
            {isEntryDateLocked(date, Date.now())
              ? "That week is already final in challenges, so this counts in your own budget only."
              : "Counts in your budget challenges until this week becomes official Sunday at 09:00 UTC."}
          </p>
        )}
        <label className="check">
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          Share this <span className="muted small">(show the details in your budget challenges' feeds)</span>
        </label>
        {message && <p className={message.kind === "ok" ? "success" : "error"} role="status">{message.text}</p>}
        <button type="submit" disabled={!parsed.ok || !categoryId}>Log spending</button>
      </form>
    </section>
  );
}

/** Sunday of `today`'s week through today: the days a challenge still takes spending for. */
function weekSoFar(today: string): string[] {
  const days: string[] = [];
  for (let d = weekIdForDate(today); d <= today; d = addDays(d, 1)) days.push(d);
  return days;
}

/** An ISO date in words, read as a calendar date (no time zone shift). */
function dayLabel(date: string, format: Intl.DateTimeFormatOptions): string {
  return new Date(isoDateToMs(date)).toLocaleDateString("en-US", { ...format, timeZone: "UTC" });
}

/** A budget challenge's subcategory, offered when logging spending. */
export interface GroupSubcategoryChoice {
  groupId: string;
  groupName: string;
  sub: GroupSubcategory;
}

/** The select's value is a personal subcategory id, or "g:<groupId>:<subId>" for a challenge's. */
function subcategoryBody(value: string): { subcategoryId?: string; groupSubcategory?: { groupId: string; id: string } } {
  if (!value) return {};
  if (!value.startsWith("g:")) return { subcategoryId: value };
  const [, groupId = "", id = ""] = value.split(":");
  return { groupSubcategory: { groupId, id } };
}

/** Subcategories of the user's active budget challenges, for the logging form. */
export async function loadGroupSubcategories(): Promise<GroupSubcategoryChoice[]> {
  const groups = (await api<GroupSummary[]>("/groups")).filter((g) => g.type === "budget" && g.status !== "archived");
  const details = await Promise.all(groups.map((g) => api<GroupDetail>(`/groups/${g.id}`)));
  return details.flatMap((d) => (d.budgetView?.subcategories ?? []).map((sub) => ({ groupId: d.id, groupName: d.name, sub })));
}

/** Private "Job / other income": only for your own overview, never shared with a challenge. */
export function IncomeForm({ onSaved }: { onSaved: (e: PrivateEntry) => void }) {
  const today = localToday();
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const parsed = parseDollarsToCents(amount);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!parsed.ok) return;
    setMessage(null);
    try {
      const res = await api<{ entry: PrivateEntry }>("/me/entries", { body: { kind: "income", amountCents: parsed.value, date, note } });
      onSaved(res.entry);
      setAmount("");
      setNote("");
      setMessage({ kind: "ok", text: `Logged ${formatCents(res.entry.amountCents)} of income.` });
    } catch (err) {
      setMessage({ kind: "error", text: errorText(err) });
    }
  }

  return (
    <section className="card">
      <h2>Log job / other income</h2>
      <p className="muted small">Private: never shared with a challenge, your profile or app stats. Log hustle earnings under Earnings.</p>
      <form onSubmit={submit} className="stack">
        <span className="amount">
          <span aria-hidden="true">$</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" aria-label="Income amount" />
        </span>
        {amount && !parsed.ok && <span className="hint error">{parsed.error}</span>}
        <div className="row">
          <label>
            Date
            <input type="date" value={date} min={addDays(today, -PERSONAL_HISTORY_DAYS)} max={addDays(today, 1)} onChange={(e) => setDate(e.target.value)} required />
          </label>
          <label className="grow">
            Note <span className="muted small">(optional)</span>
            <input value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        {message && <p className={message.kind === "ok" ? "success" : "error"} role="status">{message.text}</p>}
        <button type="submit" disabled={!parsed.ok}>Log income</button>
      </form>
    </section>
  );
}

/** One tap marks today as a day with no counted spending (one check-in covers every challenge). */
export function CheckInButton({
  today,
  checkIns,
  onChange,
}: {
  today: string;
  checkIns: readonly CheckIn[];
  onChange: (next: CheckIn[]) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const done = checkIns.some((c) => c.date === today);

  async function run(fn: () => Promise<CheckIn[]>) {
    setBusy(true);
    setError("");
    try {
      onChange(await fn());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const checkIn = () =>
    run(async () => {
      const c = await api<CheckIn>("/me/check-ins", { body: { date: today } });
      return [...checkIns.filter((x) => x.date !== c.date), c];
    });
  const undo = () =>
    run(async () => {
      await api(`/me/check-ins/${today}`, { method: "DELETE" });
      return checkIns.filter((x) => x.date !== today);
    });

  return (
    <div className="stack">
      {done ? (
        <p className="success" role="status">
          Checked in for today.{" "}
          <button type="button" className="link" onClick={undo} disabled={busy}>Undo</button>
        </p>
      ) : (
        <button type="button" onClick={checkIn} disabled={busy}>No counted spending today</button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Private subcategories and which base categories are essential in your own views (never in a challenge). */
export function CategorySettings({ setup, onChange }: { setup: Setup; onChange: (next: Setup) => void }) {
  const [label, setLabel] = useState("");
  const [parentId, setParentId] = useState<SpendingCategoryId>("other");
  const [error, setError] = useState("");

  async function add(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const sub = await api<PersonalSubcategory>("/me/spending/subcategories", { body: { label, parentId } });
      onChange({ ...setup, subcategories: [...setup.subcategories, sub] });
      setLabel("");
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove(id: string) {
    setError("");
    try {
      await api(`/me/spending/subcategories/${id}`, { method: "DELETE" });
      onChange({ ...setup, subcategories: setup.subcategories.filter((s) => s.id !== id) });
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function toggle(id: SpendingCategoryId) {
    setError("");
    try {
      const essentials = await api<EssentialOverride>("/me/spending/essentials", {
        method: "PUT",
        body: { ...setup.essentials, [id]: !countsAsEssential(id, setup.essentials) },
      });
      onChange({ ...setup, essentials });
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section className="card">
      <h2>Your categories</h2>
      <h3>Subcategories <span className="muted small">(private: groups only see the main category)</span></h3>
      {setup.subcategories.length > 0 && (
        <ul className="list">
          {setup.subcategories.map((s) => (
            <li key={s.id}>
              {s.label} <span className="muted small">under {spendingCategoryLabel(s.parentId)}</span>{" "}
              <button type="button" className="link danger" onClick={() => remove(s.id)} aria-label={`Remove ${s.label}`}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="row">
        <label className="grow">
          New subcategory
          <input value={label} maxLength={32} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Gym" />
        </label>
        <label>
          Under
          <select value={parentId} onChange={(e) => setParentId(e.target.value as SpendingCategoryId)}>
            {SPENDING_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={label.trim().length < 2}>Add</button>
      </form>
      <fieldset>
        <legend>Essential for me</legend>
        <p className="muted small">Only changes your own overview. Challenges always use the standard split.</p>
        {SPENDING_CATEGORIES.map((c) => (
          <label key={c.id} className="check">
            <input type="checkbox" checked={countsAsEssential(c.id, setup.essentials)} onChange={() => toggle(c.id)} />
            {c.label}
          </label>
        ))}
      </fieldset>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function describeRule(r: RecurringRule): string {
  const when = r.schedule.every === "month" ? `monthly on day ${r.schedule.day}` : `every ${WEEKDAYS[r.schedule.weekday]}`;
  return `${formatCents(r.amountCents)} ${spendingCategoryLabel(r.categoryId)}, ${when}`;
}

/** Repeating spending (rent, subscriptions). The daily job logs them; they never count as a logged day. */
export function RecurringRules({ rules, onChange }: { rules: readonly RecurringRule[]; onChange: (next: RecurringRule[]) => void }) {
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState<SpendingCategoryId>("housing");
  const [every, setEvery] = useState<"month" | "week">("month");
  const [on, setOn] = useState("1");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const parsed = parseDollarsToCents(amount);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!parsed.ok) return;
    setError("");
    const schedule = every === "month" ? { every, day: Number(on) } : { every, weekday: Number(on) };
    try {
      const rule = await api<RecurringRule>("/me/spending/rules", { body: { amountCents: parsed.value, categoryId, schedule, note } });
      onChange([...rules, rule]);
      setAmount("");
      setNote("");
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove(id: string) {
    setError("");
    try {
      await api(`/me/spending/rules/${id}`, { method: "DELETE" });
      onChange(rules.filter((r) => r.id !== id));
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section className="card">
      <h2>Repeating spending</h2>
      <p className="muted small">Logged automatically each time it's due. They count as spending, but don't count as a day you logged.</p>
      {rules.length > 0 && (
        <ul className="list">
          {rules.map((r) => (
            <li key={r.id}>
              {describeRule(r)} {r.note && <span className="muted">{r.note}</span>}{" "}
              <button type="button" className="link danger" onClick={() => remove(r.id)} aria-label={`Remove ${r.note || describeRule(r)}`}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="row">
        <label>
          Amount
          <span className="amount">
            <span aria-hidden="true">$</span>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" aria-label="Repeating amount" />
          </span>
        </label>
        <label>
          Category
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value as SpendingCategoryId)}>
            {SPENDING_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </label>
        <label>
          Repeats
          <select
            value={every}
            onChange={(e) => {
              const next = e.target.value as "month" | "week";
              setEvery(next);
              setOn("1");
            }}
          >
            <option value="month">Monthly</option>
            <option value="week">Weekly</option>
          </select>
        </label>
        <label>
          On
          {every === "month" ? (
            <select value={on} onChange={(e) => setOn(e.target.value)}>
              {Array.from({ length: 31 }, (_, i) => (
                <option key={i + 1} value={String(i + 1)}>Day {i + 1}</option>
              ))}
            </select>
          ) : (
            <select value={on} onChange={(e) => setOn(e.target.value)}>
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={String(i)}>{d}</option>
              ))}
            </select>
          )}
        </label>
        <label className="grow">
          Note <span className="muted small">(optional)</span>
          <input value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Rent" />
        </label>
        <button type="submit" disabled={!parsed.ok}>Add repeating entry</button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

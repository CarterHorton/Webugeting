import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { categoryLabel, type Category } from "../../../shared/categories";
import { metricFor, scoredEntries, type RankingMetric, type WeeklySnapshot } from "../../../shared/leaderboard";
import { formatCents, parseDollarsToCents } from "../../../shared/money";
import { budgetLeaderLine, type BudgetSnapshot } from "../../../shared/budget";
import { budgetAmountPhrase, budgetRulesSentence, countingIds, subcategoryCounts, type GroupSubcategory } from "../../../shared/budget-group";
import { CHALLENGE_TYPE_LABEL } from "../../../shared/challenge";
import { SPENDING_CATEGORIES, spendingCategoryLabel, type SpendingCategoryId } from "../../../shared/spending-categories";
import { weekIdForDate } from "../../../shared/time";
import type { GroupDetail, GroupEntry, GroupSpendingData, GroupSummary } from "../../../shared/types";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { BudgetBoard } from "../components/BudgetBar";
import { BUDGET_PERIOD_PHRASE } from "../components/JoinBudget";
import { CategoryBars } from "../components/CategoryBars";
import { Chat } from "../components/Chat";
import { RankTable } from "../components/RankTable";
import { budgetCategoryLabel, budgetCategoryTotals, liveBudgetBoards } from "../lib/budget-board";
import { useSocial } from "../lib/social";
import { categoryBreakdown, liveWeekStandings, localToday } from "../lib/stats";

const TABS = ["leaderboard", "activity", "chat", "members"] as const;
type Tab = (typeof TABS)[number];

const valueLabel = (m: RankingMetric | undefined) => (m === "profit" ? "Profit" : "Earned");

export function GroupPage() {
  const { id = "" } = useParams();
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "leaderboard";
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [entries, setEntries] = useState<GroupEntry[]>([]);
  /** Budget challenges: members' counting days and shared entries. */
  const [spending, setSpending] = useState<GroupSpendingData>({ days: [], feed: [] });
  const [error, setError] = useState("");
  const { social, reload: reloadSocial } = useSocial();
  const blockedIds = useMemo(() => new Set(social?.blocked.map((p) => p.userId)), [social]);

  useEffect(() => {
    setGroup(null);
    (async () => {
      const g = await api<GroupDetail>(`/groups/${id}`);
      if (g.type === "budget") setSpending(await api<GroupSpendingData>(`/groups/${id}/spending`));
      else setEntries(await api<GroupEntry[]>(`/groups/${id}/entries`));
      setGroup(g);
    })().catch((e) => setError(errorText(e)));
  }, [id]);

  if (error) return <p className="error">{error}</p>;
  if (!group || !me) return <p className="muted">Loading…</p>;

  return (
    <>
      <div className="row spread">
        <div>
          <h1>{group.name} <span className={`badge ${group.status}`}>{group.status}</span></h1>
          <p className="muted">
            {CHALLENGE_TYPE_LABEL[group.type]} · {group.startDate} → {group.endDate} · {group.members.length} member{group.members.length === 1 ? "" : "s"} ·{" "}
            {group.budgetRules ? budgetRulesSentence(group.budgetRules) : group.trackExpenses ? "ranked by profit (earned − spent)" : "ranked by money earned"}
          </p>
          {group.description && <p>{group.description}</p>}
        </div>
      </div>
      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "active" : ""} onClick={() => setParams({ tab: t })}>
            {t[0]?.toUpperCase() + t.slice(1)}
          </button>
        ))}
      </nav>
      {tab === "leaderboard" &&
        (group.type === "budget" ? <BudgetLeaderboardTab group={group} spending={spending} myId={me.userId} /> : <LeaderboardTab group={group} entries={entries} myId={me.userId} />)}
      {tab === "activity" && (group.type === "budget" ? <BudgetActivityTab group={group} spending={spending} /> : <ActivityTab group={group} entries={entries} />)}
      {tab === "chat" && (
        <Chat
          messagesPath={`/groups/${group.id}/messages`}
          socketPath={`/groups/${group.id}/chat`}
          sendViaSocket
          myUserId={me.userId}
          readOnly={group.status === "archived"}
          readOnlyText="This challenge has ended. Chat is read-only."
          label="Group chat"
          placeholder="Message the group…"
          emptyText="No messages yet. Share an idea or cheer someone on!"
          hiddenUserIds={blockedIds}
          reportTarget={{ kind: "group", groupId: group.id }}
          onBlocked={() => void reloadSocial()}
        />
      )}
      {tab === "members" && <MembersTab group={group} setGroup={setGroup} myId={me.userId} hasEntries={entries.length > 0} />}
    </>
  );
}

function LeaderboardTab({ group, entries, myId }: { group: GroupDetail; entries: GroupEntry[]; myId: string }) {
  const [data, setData] = useState<{ weeks: WeeklySnapshot[]; final: WeeklySnapshot | null } | null>(null);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    api<{ weeks: WeeklySnapshot[]; final: WeeklySnapshot | null }>(`/groups/${group.id}/leaderboard`).then(setData, () => setData({ weeks: [], final: null }));
  }, [group.id]);

  const metric = metricFor(group.trackExpenses);
  const live = liveWeekStandings(entries, group.members, localToday(), metric);
  const snap = data?.weeks[selected];

  return (
    <div className="grid">
      {data?.final && (
        <section className="card highlight">
          <h2>Final results</h2>
          <RankTable rows={data.final.cumulative} highlightUserId={myId} caption="Total over the whole challenge" valueLabel={valueLabel(data.final.metric)} />
        </section>
      )}
      <section className="card">
        <h2>Official weekly leaderboard</h2>
        {!data ? (
          <p className="muted">Loading…</p>
        ) : !snap ? (
          <p className="muted">The first leaderboard publishes Sunday at 09:00 UTC.</p>
        ) : (
          <>
            <label>
              Week{" "}
              <select value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
                {data.weeks.map((w, i) => (
                  <option key={w.weekId} value={i}>{w.weekStart} – {w.weekEnd}</option>
                ))}
              </select>
            </label>
            <p>
              {snap.leaders.length ? <>🏆 Leader: {snap.leaders.map((l) => `@${l.username}`).join(", ")}</> : "Nobody came out ahead that week."}
            </p>
            <RankTable rows={snap.weekly} highlightUserId={myId} caption="That week" valueLabel={valueLabel(snap.metric)} />
            <RankTable rows={snap.cumulative} highlightUserId={myId} caption="Overall, through that week" valueLabel={valueLabel(snap.metric)} />
            <CategoryBars data={snap.weeklyCategories} custom={group.customCategories} caption={`Top categories that week (${valueLabel(snap.metric).toLowerCase()})`} />
          </>
        )}
      </section>
      {group.status !== "archived" && (
        <section className="card">
          <h2>This week so far</h2>
          <p className="muted small">Unofficial, from the activity feed. It becomes official Sunday at 09:00 UTC.</p>
          <RankTable rows={live} highlightUserId={myId} caption="Week in progress" valueLabel={valueLabel(metric)} />
        </section>
      )}
    </div>
  );
}

/** Budget challenges: the live board, this week or the whole challenge so far (unofficial until Sunday). */
function BudgetLeaderboardTab({ group, spending, myId }: { group: GroupDetail; spending: GroupSpendingData; myId: string }) {
  const [board, setBoard] = useState<"week" | "challenge">("week");
  const [data, setData] = useState<{ weeks: BudgetSnapshot[]; final: BudgetSnapshot | null } | null>(null);
  const [selected, setSelected] = useState(0);
  const today = localToday();
  const live = liveBudgetBoards(group, spending, today);

  useEffect(() => {
    api<{ weeks: BudgetSnapshot[]; final: BudgetSnapshot | null }>(`/groups/${group.id}/leaderboard`).then(setData, () => setData({ weeks: [], final: null }));
  }, [group.id]);
  const snap = data?.weeks[selected];

  return (
    <div className="grid">
      {data?.final && (
        <section className="card highlight">
          <h2>Final results</h2>
          <BudgetBoard rows={data.final.cumulative} caption="The whole challenge" rowKeyPrefix={`${group.id}:final`} highlightUserId={myId} />
        </section>
      )}
      <section className="card">
        <h2>Official weekly leaderboard</h2>
        {!data ? (
          <p className="muted">Loading…</p>
        ) : !snap ? (
          <p className="muted">The first leaderboard publishes Sunday at 09:00 UTC.</p>
        ) : (
          <>
            <label>
              Week{" "}
              <select value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
                {data.weeks.map((w, i) => (
                  <option key={w.weekId} value={i}>{w.weekStart} – {w.weekEnd}</option>
                ))}
              </select>
            </label>
            <p>{budgetLeaderLine(snap)}</p>
            <BudgetBoard rows={snap.weekly} caption="That week" rowKeyPrefix={`${group.id}:${snap.weekId}`} highlightUserId={myId} />
            <BudgetBoard rows={snap.cumulative} caption="Overall, through that week" rowKeyPrefix={`${group.id}:${snap.weekId}:overall`} highlightUserId={myId} />
          </>
        )}
      </section>
      {group.status !== "archived" && (
        <section className="card">
          <h2>Live standings</h2>
          <p className="muted small">Unofficial. Each week becomes official Sunday at 09:00 UTC; missed days then count as the full budget spent.</p>
          {!live ? (
            <p className="muted">The board starts on {group.startDate}.</p>
          ) : (
            <>
              <div className="tabs" role="tablist" aria-label="Board">
                <button role="tab" aria-selected={board === "week"} className={board === "week" ? "active" : ""} onClick={() => setBoard("week")}>
                  This week so far
                </button>
                <button role="tab" aria-selected={board === "challenge"} className={board === "challenge" ? "active" : ""} onClick={() => setBoard("challenge")}>
                  Whole challenge
                </button>
              </div>
              {board === "week" ? (
                <BudgetBoard rows={live.week} caption="This week so far" rowKeyPrefix={`${group.id}:${weekIdForDate(today)}`} highlightUserId={myId} />
              ) : (
                <BudgetBoard rows={live.challenge} caption="Whole challenge so far" rowKeyPrefix={`${group.id}:challenge`} highlightUserId={myId} />
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}

/** Budget challenges: entries members shared, and the group's counting spending by category. */
function BudgetActivityTab({ group, spending }: { group: GroupDetail; spending: GroupSpendingData }) {
  const subs = group.budgetView?.subcategories ?? [];
  const label = (id: string) => budgetCategoryLabel(id, subs);
  return (
    <div className="grid">
      <section className="card">
        <h2>Shared spending</h2>
        {spending.feed.length === 0 ? (
          <p className="muted">Nothing shared yet. Tick "Share this" when logging spending to show it here.</p>
        ) : (
          <ul className="feed" aria-label="Shared spending">
            {spending.feed.map((e) => (
              <li key={`${e.userId}:${e.id}`}>
                <div>
                  <Link to={`/u/${e.username}`}>@{e.username}</Link> spent <strong>{formatCents(e.amountCents)}</strong> on {label(e.subcategoryId ?? e.categoryId)}
                  <span className="muted small"> · {e.date}</span>
                </div>
                {e.note && <blockquote>{e.note}</blockquote>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card">
        <h2>Group spending by category</h2>
        <CategoryBars data={budgetCategoryTotals(spending)} labelFor={label} emptyText="No counted spending yet." caption="Only the categories this challenge counts." />
      </section>
    </div>
  );
}

function ActivityTab({ group, entries }: { group: GroupDetail; entries: GroupEntry[] }) {
  const metric = metricFor(group.trackExpenses);
  return (
    <div className="grid">
      <section className="card">
        <h2>Activity</h2>
        {entries.length === 0 ? (
          <p className="muted">No entries yet. Log your first earnings from the Dashboard.</p>
        ) : (
          <ul className="feed">
            {entries.map((e) => (
              <li key={e.id}>
                <div>
                  <Link to={`/u/${e.username}`}>@{e.username}</Link> earned <strong>{formatCents(e.amountCents)}</strong>
                  {group.trackExpenses && (e.expenseCents ?? 0) > 0 && (
                    <>, spent {formatCents(e.expenseCents ?? 0)} (profit <strong>{formatCents(e.amountCents - (e.expenseCents ?? 0))}</strong>)</>
                  )}{" "}
                  from {categoryLabel(e.categoryId, group.customCategories)}
                  <span className="muted small"> · {e.date}</span>
                </div>
                {e.note && <blockquote>{e.note}</blockquote>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card">
        <h2>Group {metric === "profit" ? "profit" : "earnings"} by category</h2>
        <CategoryBars data={categoryBreakdown(scoredEntries(entries, metric))} custom={group.customCategories} />
      </section>
    </div>
  );
}

function MembersTab({
  group,
  setGroup,
  myId,
  hasEntries,
}: {
  group: GroupDetail;
  setGroup: (g: GroupDetail) => void;
  myId: string;
  hasEntries: boolean;
}) {
  const navigate = useNavigate();
  const [label, setLabel] = useState("");
  const [msg, setMsg] = useState("");
  const isOwner = group.ownerId === myId;
  const inviteUrl = group.inviteCode ? `${location.origin}/join/${group.inviteCode}` : "";

  async function addCategory(e: FormEvent) {
    e.preventDefault();
    try {
      const c = await api<Category>(`/groups/${group.id}/categories`, { body: { label } });
      setGroup({ ...group, customCategories: [...group.customCategories, c] });
      setLabel("");
      setMsg("");
    } catch (err) {
      setMsg(errorText(err));
    }
  }

  async function rotate() {
    if (!confirm("Reset the invite link? The old link will stop working.")) return;
    const r = await api<{ inviteCode: string }>(`/groups/${group.id}/invite`, { body: {} });
    setGroup({ ...group, inviteCode: r.inviteCode });
  }

  async function toggleExpenses(on: boolean) {
    try {
      const s = await api<GroupSummary>(`/groups/${group.id}`, { method: "PATCH", body: { trackExpenses: on } });
      setGroup({ ...group, trackExpenses: s.trackExpenses });
      setMsg("");
    } catch (err) {
      setMsg(errorText(err));
    }
  }

  async function leave() {
    if (!confirm(`Leave "${group.name}"?`)) return;
    try {
      await api(`/groups/${group.id}/leave`, { body: {} });
      navigate("/dashboard");
    } catch (err) {
      setMsg(errorText(err));
    }
  }

  return (
    <div className="grid">
      <section className="card">
        <h2>Members</h2>
        <ul className="list">
          {group.members.map((m) => (
            <li key={m.userId}>
              <Link to={`/u/${m.username}`}>@{m.username}</Link> {m.role === "owner" && <span className="badge">owner</span>}
              {group.budgetRules && group.budgetView?.budgets[m.userId] !== undefined && (
                <span className="muted small"> · budget {budgetAmountPhrase(group.budgetView.budgets[m.userId] as number, group.budgetRules.period)}</span>
              )}
            </li>
          ))}
        </ul>
        {isOwner && inviteUrl && group.status !== "archived" && (
          <>
            <h3>Invite link</h3>
            <div className="row">
              <input readOnly value={inviteUrl} aria-label="Invite link" onFocus={(e) => e.target.select()} className="grow" />
              <button onClick={() => navigator.clipboard.writeText(inviteUrl)}>Copy</button>
            </div>
            <button className="link" onClick={rotate}>Reset invite link</button>
          </>
        )}
        {group.status !== "archived" && <InviteFriend group={group} />}
        {group.budgetRules?.mode === "personal" && group.budgetView && !group.budgetView.budgetsLocked && (
          <MyBudget group={group} setGroup={setGroup} myId={myId} />
        )}
        {isOwner && group.type === "hustle" && group.status !== "archived" && (
          <>
            <h3>Scoring</h3>
            <label className="check">
              <input type="checkbox" checked={group.trackExpenses} disabled={hasEntries} onChange={(e) => toggleExpenses(e.target.checked)} />
              Track expenses and rank by profit
            </label>
            {hasEntries && <p className="muted small">Locked because entries have been logged.</p>}
          </>
        )}
        <p>
          <button className="link danger" onClick={leave}>Leave group</button>
        </p>
        {msg && <p className="error">{msg}</p>}
      </section>
      {group.type === "budget" ? (
        <BudgetSubcategories group={group} setGroup={setGroup} isOwner={isOwner} />
      ) : (
      <section className="card">
        <h2>Group categories</h2>
        {group.customCategories.length === 0 ? (
          <p className="muted">Only the standard categories so far.</p>
        ) : (
          <ul className="list">{group.customCategories.map((c) => <li key={c.id}>{c.label}</li>)}</ul>
        )}
        {group.status !== "archived" && (
          <form onSubmit={addCategory} className="row">
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Snow shoveling" maxLength={32} aria-label="New category" className="grow" />
            <button type="submit" disabled={label.trim().length < 2}>Add</button>
          </form>
        )}
      </section>
      )}
    </div>
  );
}

/** Personal budgets: change yours until the challenge starts. */
function MyBudget({ group, setGroup, myId }: { group: GroupDetail; setGroup: (g: GroupDetail) => void; myId: string }) {
  const view = group.budgetView;
  const current = view?.budgets[myId];
  const [amount, setAmount] = useState(current !== undefined ? (current / 100).toFixed(2) : "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!view || !group.budgetRules) return null;
  const period = group.budgetRules.period;

  async function save(e: FormEvent) {
    e.preventDefault();
    const cents = parseDollarsToCents(amount);
    if (!cents.ok) return setMsg({ ok: false, text: cents.error });
    try {
      await api(`/groups/${group.id}/my-budget`, { method: "PUT", body: { amountCents: cents.value } });
      if (view) setGroup({ ...group, budgetView: { ...view, budgets: { ...view.budgets, [myId]: cents.value } } });
      setMsg({ ok: true, text: `Your budget is ${budgetAmountPhrase(cents.value, period)}.` });
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <h3>Your budget</h3>
      <div className="row">
        <label className="grow">
          {`Your budget ${BUDGET_PERIOD_PHRASE[period]}`}
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <button type="submit">Save budget</button>
      </div>
      <p className="muted small">Visible to the group. It locks when the challenge starts on {group.startDate}.</p>
      {msg && <p className={msg.ok ? "success" : "error"}>{msg.text}</p>}
    </form>
  );
}

/** A budget challenge's subcategories: everyone sees them; the owner adds them (shared/budget-group.ts). */
function BudgetSubcategories({ group, setGroup, isOwner }: { group: GroupDetail; setGroup: (g: GroupDetail) => void; isOwner: boolean }) {
  const view = group.budgetView;
  const rules = group.budgetRules;
  const [label, setLabel] = useState("");
  const [parentId, setParentId] = useState<SpendingCategoryId>("coffee");
  /** null: follows its category. */
  const [counts, setCounts] = useState<boolean | null>(null);
  const [msg, setMsg] = useState("");
  if (!view || !rules) return null;
  const inherited = countingIds(rules).includes(parentId);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!view) return;
    try {
      const sub = await api<GroupSubcategory>(`/groups/${group.id}/subcategories`, { body: { label, parentId, ...(counts === null ? {} : { counts }) } });
      setGroup({ ...group, budgetView: { ...view, subcategories: [...view.subcategories, sub] } });
      setLabel("");
      setCounts(null);
      setMsg("");
    } catch (err) {
      setMsg(errorText(err));
    }
  }

  return (
    <section className="card">
      <h2>Spending subcategories</h2>
      {view.subcategories.length === 0 ? (
        <p className="muted">None yet. Members log under the standard spending categories.</p>
      ) : (
        <ul className="list">
          {view.subcategories.map((sub) => (
            <li key={sub.id}>
              {sub.label} <span className="muted small">under {spendingCategoryLabel(sub.parentId)} · {subcategoryCounts(sub, rules) ? "counts" : "doesn't count"}</span>
            </li>
          ))}
        </ul>
      )}
      {isOwner && group.status !== "archived" && (
        <form onSubmit={add} className="stack">
          <div className="row">
            <label className="grow">
              New subcategory
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Boba" maxLength={32} />
            </label>
            <label>
              Under
              <select value={parentId} onChange={(e) => { setParentId(e.target.value as SpendingCategoryId); setCounts(null); }}>
                {SPENDING_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
          </div>
          {!view.rulesLocked && (
            <label className="check">
              <input type="checkbox" checked={counts ?? inherited} onChange={(e) => setCounts(e.target.checked === inherited ? null : e.target.checked)} />
              Counts toward the score
            </label>
          )}
          <p className="muted small">
            {view.rulesLocked
              ? "New subcategories count the same as their category (spending has been logged)."
              : "Members' entries still show the base category everywhere else. A different setting from its category is only possible before the first spending."}
          </p>
          <button type="submit" disabled={label.trim().length < 2}>Add subcategory</button>
        </form>
      )}
      {msg && <p className="error">{msg}</p>}
    </section>
  );
}

/** Friends who aren't in the group yet, one click to invite. */
function InviteFriend({ group }: { group: GroupDetail }) {
  const { social } = useSocial();
  const [chosen, setChosen] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [invited, setInvited] = useState<Set<string>>(new Set());
  const inGroup = new Set(group.members.map((m) => m.userId));
  const candidates = (social?.friends ?? []).filter((f) => !inGroup.has(f.userId) && !invited.has(f.userId));

  async function invite(e: FormEvent) {
    e.preventDefault();
    const friend = candidates.find((f) => f.userId === chosen);
    if (!friend) return;
    try {
      await api(`/groups/${group.id}/invite-friend`, { body: { userId: friend.userId } });
      setInvited((prev) => new Set(prev).add(friend.userId));
      setChosen("");
      setMsg({ ok: true, text: `Invited @${friend.username}.` });
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    }
  }

  return (
    <>
      <h3>Invite a friend</h3>
      {!social ? null : candidates.length === 0 ? (
        <p className="muted small">
          {social.friends.length === 0 ? <>Add friends on the <Link to="/friends">Friends</Link> page to invite them here.</> : "All your friends are already here or invited."}
        </p>
      ) : (
        <form onSubmit={invite} className="row">
          <select aria-label="Friend to invite" value={chosen} onChange={(e) => setChosen(e.target.value)} className="grow">
            <option value="">Choose a friend…</option>
            {candidates.map((f) => <option key={f.userId} value={f.userId}>@{f.username}</option>)}
          </select>
          <button type="submit" disabled={!chosen}>Invite</button>
        </form>
      )}
      {msg && <p className={msg.ok ? "success" : "error"}>{msg.text}</p>}
    </>
  );
}

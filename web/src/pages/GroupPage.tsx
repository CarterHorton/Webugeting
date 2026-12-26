import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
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
import { SectionPanel, type PanelSection } from "../components/SectionPanel";
import { VBarBoard } from "../components/VBarBoard";
import { budgetCategoryLabel, budgetCategoryTotals, liveBudgetBoards } from "../lib/budget-board";
import { budgetBars, challengeTiles, hustleBars, timeLeft, type Tile } from "../lib/challenge-board";
import { useSocial } from "../lib/social";
import { categoryBreakdown, liveWeekStandings, localToday } from "../lib/stats";


const valueLabel = (m: RankingMetric | undefined) => (m === "profit" ? "Profit" : "Earned");

type HustleResults = { weeks: WeeklySnapshot[]; final: WeeklySnapshot | null };
type BudgetResults = { weeks: BudgetSnapshot[]; final: BudgetSnapshot | null };

export function GroupPage() {
  const { id = "" } = useParams();
  const { me } = useAuth();
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [entries, setEntries] = useState<GroupEntry[]>([]);
  /** Budget challenges: members' counting days and shared entries. */
  const [spending, setSpending] = useState<GroupSpendingData>({ days: [], feed: [] });
  /** Published weekly snapshots and final results (hustle or budget, by the group's type). */
  const [results, setResults] = useState<HustleResults | BudgetResults | null>(null);
  const [error, setError] = useState("");
  const { social, reload: reloadSocial } = useSocial();
  const blockedIds = useMemo(() => new Set(social?.blocked.map((p) => p.userId)), [social]);

  useEffect(() => {
    setGroup(null);
    setResults(null);
    (async () => {
      const g = await api<GroupDetail>(`/groups/${id}`);
      if (g.type === "budget") setSpending(await api<GroupSpendingData>(`/groups/${id}/spending`));
      else setEntries(await api<GroupEntry[]>(`/groups/${id}/entries`));
      setGroup(g);
    })().catch((e) => setError(errorText(e)));
    api<HustleResults | BudgetResults>(`/groups/${id}/leaderboard`).then(setResults, () => setResults({ weeks: [], final: null }));
  }, [id]);

  if (error) return <p className="error">{error}</p>;
  if (!group || !me) return <p className="muted">Loading…</p>;

  const sections: PanelSection[] = [
    {
      // Keeps the id "leaderboard": invites and the create flow link to ?tab=leaderboard.
      id: "leaderboard",
      label: "Past weeks",
      content:
        group.type === "budget" ? (
          <BudgetPastWeeks group={group} data={results as BudgetResults | null} myId={me.userId} />
        ) : (
          <PastWeeks group={group} data={results as HustleResults | null} myId={me.userId} />
        ),
    },
    {
      id: "activity",
      label: "Activity",
      content: group.type === "budget" ? <BudgetActivityTab group={group} spending={spending} /> : <ActivityTab group={group} entries={entries} />,
    },
    {
      id: "chat",
      label: "Chat",
      content: (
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
      ),
    },
    { id: "members", label: "Members", content: <MembersTab group={group} setGroup={setGroup} myId={me.userId} hasEntries={entries.length > 0} /> },
  ];

  return (
    <>
      <Link to="/challenges" className="back-link">← Challenges</Link>
      <div className="challenge-head">
        <div>
          <h1>{group.name} <span className={`badge ${group.status}`}>{group.status}</span></h1>
          <p className="muted">
            {CHALLENGE_TYPE_LABEL[group.type]} · {group.startDate} → {group.endDate} · {group.members.length} member{group.members.length === 1 ? "" : "s"}
          </p>
        </div>
        {group.status !== "archived" && (
          <Link to={`/groups/${group.id}?tab=members`} className="button secondary">Invite friends</Link>
        )}
      </div>
      {group.type === "budget" ? (
        <BudgetLive group={group} spending={spending} results={results as BudgetResults | null} myId={me.userId} />
      ) : (
        <HustleLive group={group} entries={entries} results={results as HustleResults | null} myId={me.userId} />
      )}
      {/* Sections keep the old ?tab= links working (invites and the create flow use them). */}
      <SectionPanel label="Challenge sections" param="tab" sections={sections} />
    </>
  );
}

/** What decides the ranking, in a sentence, plus the owner's description. */
function Rules({ group }: { group: GroupDetail }) {
  return (
    <section className="card challenge-rules" aria-labelledby="challenge-rules">
      <h2 id="challenge-rules" className="eyebrow">Rules</h2>
      <p>
        {group.budgetRules ? budgetRulesSentence(group.budgetRules) : group.trackExpenses ? "Ranked by profit (earned − spent)." : "Ranked by money earned."}{" "}
        {group.budgetRules
          ? "Days with nothing entered count as $0. You can enter earlier days of the week until it becomes official Sunday at 09:00 UTC."
          : "Each week becomes official Sunday at 09:00 UTC."}
      </p>
      {group.description && <p>{group.description}</p>}
    </section>
  );
}

/** The latest few things that happened, beside the chart; the full feed is the Activity section. */
function RecentActivity({ group, lines }: { group: GroupDetail; lines: { key: string; who: string; text: ReactNode; date: string }[] }) {
  return (
    <section className="card challenge-recent" aria-labelledby="challenge-recent">
      <div className="row spread">
        <h2 id="challenge-recent" className="eyebrow">Activity</h2>
        {lines.length > 0 && <Link to={`/groups/${group.id}?tab=activity`} className="small">All activity →</Link>}
      </div>
      {lines.length === 0 ? (
        <p className="muted small">Nothing yet.</p>
      ) : (
        <ul className="recent">
          {lines.slice(0, 4).map((l) => (
            <li key={l.key}>
              <span className="avatar" aria-hidden="true">{l.who.slice(0, 2).toUpperCase()}</span>
              <span>
                <Link to={`/u/${l.who}`}>@{l.who}</Link> {l.text}
                <span className="muted small"> · {l.date}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Stat tiles, the bar chart, and recent activity with the rules beside it (mockup layout). */
function ChallengeTop({
  group,
  tiles,
  board,
  recent,
}: {
  group: GroupDetail;
  tiles: Tile[];
  board: ReactNode;
  recent: { key: string; who: string; text: ReactNode; date: string }[];
}) {
  return (
    <>
      <ul className="challenge-tiles" aria-label="Your standing">
        {[timeLeft(group, localToday()), ...tiles].map((t) => (
          <li key={t.label} className="card">
            <span className={`challenge-tile-value mono${t.accent ? " accent" : ""}`}>{t.value}</span>
            <span className="challenge-tile-label">{t.label}</span>
          </li>
        ))}
      </ul>
      <div className="challenge-top">
        <section className="card challenge-board" aria-labelledby="challenge-board">
          <h2 id="challenge-board">Leaderboard</h2>
          {board}
        </section>
        <div className="challenge-side">
          <RecentActivity group={group} lines={recent} />
          <Rules group={group} />
        </div>
      </div>
    </>
  );
}

/** Hustle challenges: this week's live standings as bars, or the final results once it ends. */
function HustleLive({ group, entries, results, myId }: { group: GroupDetail; entries: GroupEntry[]; results: HustleResults | null; myId: string }) {
  const metric = metricFor(group.trackExpenses);
  const final = group.status === "archived" ? results?.final : null;
  const rows = final ? final.cumulative : liveWeekStandings(entries, group.members, localToday(), metric);
  const chart = hustleBars(rows, myId);
  const caption = final ? "Final results" : "This week so far · unofficial until Sunday";
  const recent = entries.map((e) => ({
    key: e.id,
    who: e.username,
    date: e.date,
    text: (
      <>
        earned <strong>{formatCents(e.amountCents)}</strong> from {categoryLabel(e.categoryId, group.customCategories)}
      </>
    ),
  }));
  return (
    <ChallengeTop
      group={group}
      tiles={challengeTiles(chart, myId)}
      recent={recent}
      board={
        <VBarBoard
          chart={chart}
          caption={caption}
          myId={myId}
          table={<RankTable rows={rows} highlightUserId={myId} caption={final ? "Total over the whole challenge" : "Week in progress"} valueLabel={valueLabel(final?.metric ?? metric)} />}
        />
      }
    />
  );
}

/** Budget challenges: % of budget used as bars, this week or the whole challenge so far. */
function BudgetLive({ group, spending, results, myId }: { group: GroupDetail; spending: GroupSpendingData; results: BudgetResults | null; myId: string }) {
  const [span, setSpan] = useState<"week" | "challenge">("week");
  const today = localToday();
  const final = group.status === "archived" ? results?.final : null;
  const live = final ? null : liveBudgetBoards(group, spending, today);
  const subs = group.budgetView?.subcategories ?? [];
  const recent = spending.feed.map((e) => ({
    key: `${e.userId}:${e.id}`,
    who: e.username,
    date: e.date,
    text: (
      <>
        spent <strong>{formatCents(e.amountCents)}</strong> on {budgetCategoryLabel(e.subcategoryId ?? e.categoryId, subs)}
      </>
    ),
  }));

  const rows = final ? final.cumulative : live ? (span === "week" ? live.week : live.challenge) : [];
  const chart = budgetBars(rows, myId);
  const mine = live?.week.find((r) => r.userId === myId);
  const tiles = challengeTiles(chart, myId);
  if (mine && !final) tiles.push({ value: formatCents(Math.max(0, mine.budgetCents - mine.spentCents)), label: "left this week" });

  const caption = final ? "The whole challenge" : span === "week" ? "This week so far" : "Whole challenge so far";
  const board = final ? (
    <VBarBoard
      chart={chart}
      caption="Final results"
      myId={myId}
      table={<BudgetBoard rows={rows} caption="The whole challenge" rowKeyPrefix={`${group.id}:final`} highlightUserId={myId} />}
    />
  ) : !live ? (
    <p className="muted">The board starts on {group.startDate}.</p>
  ) : (
    <>
      <div className="tabs" role="tablist" aria-label="Board">
        <button role="tab" aria-selected={span === "week"} className={span === "week" ? "active" : ""} onClick={() => setSpan("week")}>
          This week so far
        </button>
        <button role="tab" aria-selected={span === "challenge"} className={span === "challenge" ? "active" : ""} onClick={() => setSpan("challenge")}>
          Whole challenge
        </button>
      </div>
      <VBarBoard
        chart={chart}
        caption={`${caption} · unofficial until Sunday`}
        myId={myId}
        table={
          <BudgetBoard
            rows={rows}
            caption={caption}
            rowKeyPrefix={span === "week" ? `${group.id}:${weekIdForDate(today)}` : `${group.id}:challenge`}
            highlightUserId={myId}
          />
        }
      />
    </>
  );
  return <ChallengeTop group={group} tiles={tiles} recent={recent} board={board} />;
}

/** Hustle challenges: each published week's tables, and the final results. */
function PastWeeks({ group, data, myId }: { group: GroupDetail; data: HustleResults | null; myId: string }) {
  const [selected, setSelected] = useState(0);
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
    </div>
  );
}

/** Budget challenges: each published week's tables, and the final results. */
function BudgetPastWeeks({ group, data, myId }: { group: GroupDetail; data: BudgetResults | null; myId: string }) {
  const [selected, setSelected] = useState(0);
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
          <p className="muted">No entries yet. Log your first earnings with ＋ Log.</p>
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

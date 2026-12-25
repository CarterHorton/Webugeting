import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { categoryLabel } from "../../../shared/categories";
import type { ChallengeType } from "../../../shared/challenge";
import { formatCents } from "../../../shared/money";
import type { CheckIn, SpendingEntry } from "../../../shared/spending";
import { spendingCategoryLabel } from "../../../shared/spending-categories";
import type { GroupDetail, GroupSummary, PrivateEntry } from "../../../shared/types";
import { monthRange } from "../../../shared/overview";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { loadLiveBoards } from "../lib/live-boards";
import { rankCheck, rowsAround, type LiveBoard, type Standing } from "../lib/standings";
import { localToday } from "../lib/stats";
import { EntryForm } from "../pages/Dashboard";
import { CheckInButton, IncomeForm, loadGroupSubcategories, SpendingForm, type GroupSubcategoryChoice, type Setup } from "../pages/Spending";

export type LogKind = "spending" | "earnings" | "income" | "check-in";

const KINDS: { id: LogKind; label: string; hint: string; icon: ReactNode }[] = [
  {
    id: "spending",
    label: "Spending",
    hint: "Something you bought",
    icon: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />,
  },
  {
    id: "earnings",
    label: "Earnings",
    hint: "Money from a side hustle",
    icon: <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />,
  },
  {
    id: "income",
    label: "Income",
    hint: "Job or other pay, private",
    icon: <path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" />,
  },
  {
    id: "check-in",
    label: "No spend today",
    hint: "Nothing counted spent today",
    icon: <path d="M4 5h16v15H4zM4 9h16M8 3v4M16 3v4M9 14.5l2 2 4-4" />,
  },
];

/** Which boards a kind of log can move. Job / other income is private and moves none. */
const BOARD_TYPES: Record<LogKind, ChallengeType[]> = { spending: ["budget"], earnings: ["hustle"], income: [], "check-in": ["budget"] };

interface LogSheetState {
  /** Opens the sheet on `kind`, or on the chooser when left out. */
  open: (kind?: LogKind) => void;
  /** Goes up by one after every save, so pages showing logged data can reload. */
  version: number;
}

const LogSheetContext = createContext<LogSheetState>({ open: () => {}, version: 0 });

/** The ＋ Log sheet, reachable from every signed-in page (docs: CachedOut flow redesign, Model A). */
export function useLogSheet(): LogSheetState {
  return useContext(LogSheetContext);
}

function typingInField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

export function LogSheetProvider({ children }: { children: ReactNode }) {
  /** Closed, open on the chooser, or open on one kind's form. */
  const [sheet, setSheet] = useState<{ kind: LogKind | null } | null>(null);
  const [version, setVersion] = useState(0);
  const open = useCallback((kind?: LogKind) => setSheet({ kind: kind ?? null }), []);

  // "N" opens the sheet from anywhere, unless you're typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheet || e.key.toLowerCase() !== "n" || e.metaKey || e.ctrlKey || e.altKey || typingInField(e.target)) return;
      e.preventDefault();
      setSheet({ kind: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet]);

  const value = useMemo(() => ({ open, version }), [open, version]);
  return (
    <LogSheetContext.Provider value={value}>
      {children}
      {sheet && (
        <LogSheet kind={sheet.kind} onKind={(kind) => setSheet({ kind })} onSaved={() => setVersion((v) => v + 1)} onClose={() => setSheet(null)} />
      )}
    </LogSheetContext.Provider>
  );
}

/** What the sheet needs to show its forms, loaded when it opens. */
interface SheetData {
  recent: SpendingEntry[];
  checkIns: CheckIn[];
  setup: Setup;
  groupSubs: GroupSubcategoryChoice[];
  hustleGroups: GroupDetail[];
  /** Every active challenge's board from before this log, to compare against after it. */
  before: LiveBoard[];
}

type Saved =
  | { kind: "spending"; entry: SpendingEntry }
  | { kind: "earnings"; entry: PrivateEntry }
  | { kind: "income"; entry: PrivateEntry }
  | { kind: "check-in" };

function LogSheet({ kind, onKind, onSaved, onClose }: { kind: LogKind | null; onKind: (k: LogKind | null) => void; onSaved: () => void; onClose: () => void }) {
  const { me } = useAuth();
  const [data, setData] = useState<SheetData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [saved, setSaved] = useState<Saved | null>(null);
  const [after, setAfter] = useState<LiveBoard[] | null>(null);
  /** The day of the last spending logged, so "Log another" stays on it while entering a week. */
  const [spendDate, setSpendDate] = useState<string | undefined>(undefined);
  const dialog = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const month = monthRange(localToday());
    const groups = await api<GroupSummary[]>("/groups");
    const active = groups.filter((g) => g.status === "active");
    const [list, setup, groupSubs, hustleGroups, before] = await Promise.all([
      api<{ entries: SpendingEntry[]; checkIns: CheckIn[] }>(`/me/spending/entries?from=${month.previousStart}&to=${month.endDate}`),
      api<Setup>("/me/spending/setup"),
      loadGroupSubcategories().catch(() => []),
      Promise.all(active.filter((g) => g.type === "hustle").map((g) => api<GroupDetail>(`/groups/${g.id}`))),
      loadLiveBoards(undefined, groups).catch(() => []),
    ]);
    setData({ recent: list.entries, checkIns: list.checkIns, setup, groupSubs, hustleGroups, before });
  }, []);

  useEffect(() => {
    load().catch((e) => setLoadError(errorText(e)));
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    // Into the sheet, unless a form already put focus on its amount field.
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus();
  }, [saved, data]);

  async function record(s: Saved) {
    setSaved(s);
    setAfter(null);
    onSaved();
    const types = BOARD_TYPES[s.kind];
    if (types.length === 0) return;
    setAfter(await loadLiveBoards(types).catch(() => []));
  }

  function logAnother() {
    setSaved(null);
    setAfter(null);
    // Fresh "before" boards and recent entries for the next log.
    load().catch((e) => setLoadError(errorText(e)));
  }

  return (
    <>
      <div className="sheet-scrim" aria-hidden="true" onClick={onClose} />
      <div className="log-sheet" role="dialog" aria-modal="true" aria-labelledby="log-sheet-title" ref={dialog} tabIndex={-1}>
        <div className="sheet-handle" aria-hidden="true" />
        <div className="row spread">
          <h2 id="log-sheet-title">{saved ? "Logged" : "Log"}</h2>
          <button type="button" className="link" onClick={onClose}>{saved ? "Close" : "Cancel"}</button>
        </div>
        {saved ? (
          <LoggedView saved={saved} before={data?.before ?? []} after={after} myId={me?.userId ?? ""} onAnother={logAnother} onDone={onClose} />
        ) : (
          <>
            {loadError && <p className="error">{loadError}</p>}
            {kind === null ? (
              <KindChooser onPick={onKind} />
            ) : (
              <>
                <button type="button" className="link sheet-back" onClick={() => onKind(null)}>
                  ← {KINDS.find((k) => k.id === kind)?.label}
                </button>
                {!data && !loadError ? (
                  <p className="muted">Loading…</p>
                ) : kind === "spending" ? (
                  <SpendingForm
                    recent={data?.recent ?? []}
                    subcategories={data?.setup.subcategories ?? []}
                    groupSubcategories={data?.groupSubs ?? []}
                    defaultDate={spendDate}
                    onSaved={(entry) => {
                      setSpendDate(entry.date);
                      void record({ kind: "spending", entry });
                    }}
                  />
                ) : kind === "earnings" ? (
                  <EntryForm groups={data?.hustleGroups ?? []} onSaved={(entry) => void record({ kind: "earnings", entry })} />
                ) : kind === "income" ? (
                  <IncomeForm onSaved={(entry) => void record({ kind: "income", entry })} />
                ) : (
                  <section className="card">
                    <h2>No spend today</h2>
                    <p className="muted">Check in on days you spent nothing in the categories your challenges count. Essentials are fine.</p>
                    <CheckInButton
                      today={localToday()}
                      checkIns={data?.checkIns ?? []}
                      onChange={(next) => {
                        setData((d) => (d ? { ...d, checkIns: next } : d));
                        if (next.some((c) => c.date === localToday())) void record({ kind: "check-in" });
                      }}
                    />
                  </section>
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** The first step of ＋ Log: what are you logging? */
function KindChooser({ onPick }: { onPick: (k: LogKind) => void }) {
  return (
    <div className="log-kinds">
      {KINDS.map((k) => (
        <button key={k.id} type="button" className="log-kind" onClick={() => onPick(k.id)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{k.icon}</svg>
          <span className="log-kind-label">{k.label}</span>
          <span className="log-kind-hint">{k.hint}</span>
        </button>
      ))}
    </div>
  );
}

function savedTitle(saved: Saved): string {
  return saved.kind === "check-in" ? "Checked in" : `${formatCents(saved.entry.amountCents)} logged`;
}

function savedLine(saved: Saved): string {
  if (saved.kind === "check-in") return "No counted spending today";
  if (saved.kind === "spending") return spendingCategoryLabel(saved.entry.categoryId);
  if (saved.kind === "income") return "Job / other income · private";
  return categoryLabel(saved.entry.categoryId, []);
}

/** "$14.50 logged", then where you now stand on each board the log could move. */
function LoggedView({
  saved,
  before,
  after,
  myId,
  onAnother,
  onDone,
}: {
  saved: Saved;
  before: readonly LiveBoard[];
  after: readonly LiveBoard[] | null;
  myId: string;
  onAnother: () => void;
  onDone: () => void;
}) {
  const types = BOARD_TYPES[saved.kind];
  // Boards the log moved come first: they're the news.
  const checks = (after ?? [])
    .map((board) => ({ board, check: rankCheck(board, before.find((b) => b.groupId === board.groupId)?.rows ?? null, myId) }))
    .filter((c): c is { board: LiveBoard; check: NonNullable<typeof c.check> } => c.check !== null)
    .sort((a, b) => Number(b.check.counted) - Number(a.check.counted));
  const lead = checks[0];

  return (
    <div className="stack logged">
      <div className="logged-head" role="status">
        <span className="logged-tick" aria-hidden="true">✓</span>
        <p className="logged-amount mono">{savedTitle(saved)}</p>
        <p className="muted">{savedLine(saved)}</p>
      </div>
      {types.length > 0 && after === null && <p className="muted">Checking your rank…</p>}
      {checks.map(({ board, check }) => (
        <section key={board.groupId} className="card rank-check">
          <span className="eyebrow">{board.groupName}</span>
          <h3>{check.headline}</h3>
          {check.detail && <p className="muted">{check.detail}</p>}
          {check.counted && <StandingRows rows={rowsAround(board.rows, myId)} myId={myId} />}
        </section>
      ))}
      <div className="stack logged-actions">
        {lead && (
          <Link className="button block" to={`/groups/${lead.board.groupId}`} onClick={onDone}>
            See full leaderboard
          </Link>
        )}
        <div className="row">
          <button type="button" className="secondary grow" onClick={onAnother}>Log another</button>
          <button type="button" className="secondary grow" onClick={onDone}>Done</button>
        </div>
      </div>
    </div>
  );
}

/** A few board rows with your own highlighted, as on Home's pinned challenge. */
export function StandingRows({ rows, myId }: { rows: readonly Standing[]; myId: string }) {
  return (
    <ol className="standings">
      {rows.map((r) => (
        <li key={r.userId} className={r.userId === myId ? "me" : undefined}>
          <span className="standing-rank mono">{r.rank}</span>
          <span className="standing-name">{r.userId === myId ? "You" : `@${r.username}`}</span>
          <span className="standing-score mono">{r.shown}</span>
        </li>
      ))}
    </ol>
  );
}

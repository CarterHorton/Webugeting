import { describe, expect, it } from "vitest";
import {
  budgetLeaderLine, budgetLeaders, budgetSpans, buildBudgetSnapshot, dailyAllowanceCents, formatPctLeft, rankBudgetBoard,
  removeFromBudgetSnapshot, scoreMember, type DayFacts,
} from "../../shared/budget";

describe("dailyAllowanceCents", () => {
  it("spreads a weekly budget over 7 days", () => {
    // $70/week = $10.00/day
    expect(dailyAllowanceCents({ amountCents: 7000, period: "week" }, 30)).toBe(1000);
  });

  it("spreads a monthly budget over 365.25 / 12 days, rounding only the final total", () => {
    // $300/month: a 7-day week gets $300 * 12 / 365.25 * 7 = $68.9938... => $68.99
    const perDay = dailyAllowanceCents({ amountCents: 30000, period: "month" }, 30);
    const week = scoreMember({ userId: "u", username: "u", dailyAllowanceCents: perDay, joinDate: "2026-12-06", days: new Map() }, { start: "2026-12-06", end: "2026-12-12" });
    expect(week.budgetCents).toBe(6899);
  });

  it("spreads a whole-challenge budget over the challenge length without losing a cent", () => {
    // $100 over a 30-day challenge is $3.333.../day; 30 days must still total exactly $100.00, not $99.90
    const perDay = dailyAllowanceCents({ amountCents: 10000, period: "challenge" }, 30);
    const all = scoreMember({ userId: "u", username: "u", dailyAllowanceCents: perDay, joinDate: "2026-12-01", days: new Map() }, { start: "2026-12-01", end: "2026-12-30" });
    expect(all.budgetCents).toBe(10000);
  });
});

// A $10/day member in the week Sun 2026-12-06 .. Sat 2026-12-12.
const WEEK = { start: "2026-12-06", end: "2026-12-12" };
const logged = (countingCents: number): DayFacts => ({ countingCents, logged: true, checkIn: false });
const checkIn = (countingCents = 0): DayFacts => ({ countingCents, logged: false, checkIn: true });
const unlogged = (countingCents: number): DayFacts => ({ countingCents, logged: false, checkIn: false });
function member(days: Record<string, DayFacts>, joinDate = "2026-12-01", userId = "u1", username = "alice") {
  return { userId, username, dailyAllowanceCents: 1000, joinDate, days: new Map(Object.entries(days)) };
}
/** Every day of WEEK logged at `cents`, overridden by `days`. */
function fullWeek(cents: number, days: Record<string, DayFacts> = {}) {
  const base: Record<string, DayFacts> = {};
  for (let d = 6; d <= 12; d++) base[`2026-12-${String(d).padStart(2, "0")}`] = logged(cents);
  return { ...base, ...days };
}

describe("scoreMember", () => {
  it("counts logged days at their counting spending", () => {
    // 7 logged days at $5: $35 of $70 spent, 50% left
    const s = scoreMember(member(fullWeek(500)), WEEK);
    expect(s).toMatchObject({ budgetCents: 7000, spentCents: 3500, pctLeft: 50, daysLogged: 7, noSpendDays: 0 });
  });

  it("assumes the full allowance was spent before a late joiner joined", () => {
    // Joined Wednesday 12-09: Sun-Tue cost $10 each ($30), Wed-Sat logged at $0 => $30 of $70, 57.14% left
    const days = { "2026-12-09": logged(0), "2026-12-10": logged(0), "2026-12-11": logged(0), "2026-12-12": logged(0) };
    const s = scoreMember(member(days, "2026-12-09"), WEEK);
    expect(s.spentCents).toBe(3000);
    expect(s.daysLogged).toBe(4);
    expect(s.pctLeft).toBeCloseTo(57.142857, 5);
  });

  it("counts nothing for a past day with nothing entered, and leaves it out of days logged", () => {
    // 6 logged days at $0, Thursday has nothing at all => $0 of $70, 100% left
    const s = scoreMember(member(fullWeek(0, { "2026-12-10": unlogged(0) })), WEEK);
    expect(s).toMatchObject({ budgetCents: 7000, spentCents: 0, pctLeft: 100, daysLogged: 6 });
    // Missing from the map entirely is the same
    const days = fullWeek(0);
    delete days["2026-12-10"];
    expect(scoreMember(member(days), WEEK)).toMatchObject({ spentCents: 0, daysLogged: 6 });
  });

  it("counts an unlogged day at its recurring spending only, never the allowance", () => {
    // Thursday unlogged: a recurring $25 subscription counts $25, a recurring $4 one counts $4 (not $10)
    expect(scoreMember(member(fullWeek(0, { "2026-12-10": unlogged(2500) })), WEEK).spentCents).toBe(2500);
    expect(scoreMember(member(fullWeek(0, { "2026-12-10": unlogged(400) })), WEEK).spentCents).toBe(400);
  });

  it("scores a week entered all at once the same as one entered day by day", () => {
    // The live board on Saturday before anything is entered, then after the whole week is entered back-dated
    const empty = scoreMember(member({}), WEEK, "2026-12-12");
    expect(empty).toMatchObject({ budgetCents: 7000, spentCents: 0, daysLogged: 0 });
    const entered = scoreMember(member(fullWeek(500)), WEEK, "2026-12-12");
    expect(entered).toEqual(scoreMember(member(fullWeek(500)), WEEK));
  });

  it("counts today at its actual spending so far on the live board, and leaves out later days", () => {
    // Today is Tue 12-08: Sun $2, Mon $3 logged, today $1 so far, unlogged. Budget = 3 days = $30, spent $6 => 80% left
    const s = scoreMember(member({ "2026-12-06": logged(200), "2026-12-07": logged(300), "2026-12-08": unlogged(100) }), WEEK, "2026-12-08");
    expect(s).toMatchObject({ budgetCents: 3000, spentCents: 600, pctLeft: 80, daysLogged: 2 });
  });

  it("goes negative when over budget", () => {
    // $12/day all week: $84 of $70 => -20%
    const s = scoreMember(member(fullWeek(1200)), WEEK);
    expect(s.spentCents).toBe(8400);
    expect(s.pctLeft).toBe(-20);
  });

  it("counts a no-spend day only with a check-in and zero counting spending", () => {
    // Mon: check-in, nothing counted. Tue: check-in, but a recurring $4 counted. Both are logged days.
    const s = scoreMember(member(fullWeek(0, { "2026-12-07": checkIn(), "2026-12-08": checkIn(400) })), WEEK);
    expect(s.noSpendDays).toBe(1);
    expect(s.daysLogged).toBe(7);
    expect(s.spentCents).toBe(400);
  });
});

describe("rankBudgetBoard", () => {
  it("ranks by % left, then more no-spend days, then shares the rank", () => {
    const rows = rankBudgetBoard([
      member(fullWeek(500), undefined, "u1", "alice"), // 50% left, 0 no-spend days
      member(fullWeek(500, { "2026-12-06": checkIn(), "2026-12-07": logged(1000) }), undefined, "u2", "bob"), // $5x5 + $0 + $10 = $35 => 50%, 1 no-spend day
      member(fullWeek(500), undefined, "u3", "cara"), // 50%, 0 no-spend days: ties alice
      member(fullWeek(100), undefined, "u4", "dan"), // 90%
    ], WEEK);
    expect(rows.map((r) => [r.username, r.rank, r.pctLeft])).toEqual([
      ["dan", 1, 90],
      ["bob", 2, 50],
      ["alice", 3, 50],
      ["cara", 3, 50],
    ]);
    expect(rows[1]).toMatchObject({ budgetCents: 7000, spentCents: 3500, daysLogged: 7, noSpendDays: 1 });
  });

  it("has co-leaders on a full tie and no leader when everyone is at or over budget", () => {
    const tied = rankBudgetBoard([member(fullWeek(500), undefined, "u1", "alice"), member(fullWeek(500), undefined, "u2", "bob")], WEEK);
    expect(budgetLeaders(tied).map((l) => l.username)).toEqual(["alice", "bob"]);
    const over = rankBudgetBoard([member(fullWeek(1000), undefined, "u1", "alice"), member(fullWeek(1200), undefined, "u2", "bob")], WEEK);
    expect(over[0]).toMatchObject({ username: "alice", rank: 1, pctLeft: 0 });
    expect(budgetLeaders(over)).toEqual([]);
  });
});

describe("budget snapshots", () => {
  // Challenge starts Wednesday 2026-12-09 and runs 30 days.
  const window = { startDate: "2026-12-09", endDate: "2027-01-08" };
  const daily = (from: number, to: number, f: DayFacts) => {
    const out: Record<string, DayFacts> = {};
    for (let d = from; d <= to; d++) out[`2026-12-${String(d).padStart(2, "0")}`] = f;
    return out;
  };
  const alice = member(daily(9, 19, logged(0)), "2026-12-09", "u1", "alice"); // never spends
  const bob = member(daily(9, 19, logged(1200)), "2026-12-09", "u2", "bob"); // $12/day on $10
  const cara = member(daily(9, 19, logged(500)), "2026-12-09", "u3", "cara"); // $5/day

  it("splits the live board into this week and the whole challenge so far, inside the challenge", () => {
    expect(budgetSpans(window, "2026-12-06")).toEqual({ week: { start: "2026-12-09", end: "2026-12-12" }, challenge: { start: "2026-12-09", end: "2026-12-12" } });
    expect(budgetSpans(window, "2027-01-03")).toEqual({ week: { start: "2027-01-03", end: "2027-01-07" }, challenge: { start: "2026-12-09", end: "2027-01-07" } });
  });

  it("covers only the challenge's days in its first week and keeps nothing but scores in rows", () => {
    const snap = buildBudgetSnapshot("2026-12-06", [alice, bob, cara], window, 42);
    // Wed-Sat is 4 days: $40 budget. bob spent $48 => -20%.
    expect(snap.weekly.map((r) => [r.username, r.rank, r.budgetCents, r.spentCents, r.pctLeft])).toEqual([
      ["alice", 1, 4000, 0, 100],
      ["cara", 2, 4000, 2000, 50],
      ["bob", 3, 4000, 4800, -20],
    ]);
    expect(snap.leaders).toEqual([{ userId: "u1", username: "alice" }]);
    expect(Object.keys(snap.weekly[0]!).sort()).toEqual(["budgetCents", "daysLogged", "noSpendDays", "pctLeft", "rank", "spentCents", "userId", "username"]);
    expect(snap).toMatchObject({ weekId: "2026-12-06", weekStart: "2026-12-09", weekEnd: "2026-12-12", publishedAt: 42, final: false });
  });

  it("makes the whole-challenge ranking cumulative up to the end of the week", () => {
    // Second week: 12-09 .. 12-19 is 11 days, $110. cara spent $55 => 50%.
    const snap = buildBudgetSnapshot("2026-12-13", [alice, bob, cara], window, 1);
    expect(snap.cumulative.find((r) => r.username === "cara")).toMatchObject({ budgetCents: 11000, spentCents: 5500, pctLeft: 50 });
    expect(snap.weekly.find((r) => r.username === "cara")).toMatchObject({ budgetCents: 7000, spentCents: 3500 });
  });

  it("removes a person and re-ranks the rest, including the leader", () => {
    const snap = removeFromBudgetSnapshot(buildBudgetSnapshot("2026-12-06", [alice, bob, cara], window, 1), "u1");
    expect(snap.weekly.map((r) => [r.username, r.rank])).toEqual([["cara", 1], ["bob", 2]]);
    expect(snap.cumulative.map((r) => [r.username, r.rank])).toEqual([["cara", 1], ["bob", 2]]);
    expect(snap.leaders).toEqual([{ userId: "u3", username: "cara" }]);
  });

  it("names the leader and how far under budget they finished, or says there was none", () => {
    expect(budgetLeaderLine(buildBudgetSnapshot("2026-12-06", [bob, cara], window, 1))).toBe("@cara finished 50% under budget.");
    const tie = buildBudgetSnapshot("2026-12-06", [cara, member(daily(9, 12, logged(500)), "2026-12-09", "u4", "dan")], window, 1);
    expect(budgetLeaderLine(tie)).toBe("@cara and @dan finished 50% under budget.");
    expect(budgetLeaderLine(buildBudgetSnapshot("2026-12-06", [bob], window, 1))).toBe("No leader this week: everyone finished at or over budget.");
  });
});

describe("formatPctLeft", () => {
  it("uses a real minus sign and whole percents, never showing a nonzero value as 0%", () => {
    expect(formatPctLeft(-20)).toBe("\u221220%");
    expect(formatPctLeft(34.4)).toBe("34%");
    expect(formatPctLeft(-0.3)).toBe("\u22121%");
    expect(formatPctLeft(0.2)).toBe("1%");
    expect(formatPctLeft(0)).toBe("0%");
  });
});

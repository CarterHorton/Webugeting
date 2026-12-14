import { describe, expect, it } from "vitest";
import { budgetLeaders, dailyAllowanceCents, rankBudgetBoard, scoreMember, type DayFacts } from "../../shared/budget";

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

  it("counts an unlogged past day as the full allowance", () => {
    // 6 logged days at $0, Thursday unlogged => $10 of $70
    const s = scoreMember(member(fullWeek(0, { "2026-12-10": unlogged(0) })), WEEK);
    expect(s.spentCents).toBe(1000);
    expect(s.daysLogged).toBe(6);
  });

  it("counts an unlogged day at its recurring spending when that is higher than the allowance", () => {
    // Thursday unlogged but a recurring $25 subscription landed on it => $25, not $10
    const s = scoreMember(member(fullWeek(0, { "2026-12-10": unlogged(2500) })), WEEK);
    expect(s.spentCents).toBe(2500);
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

import { describe, expect, it } from "vitest";
import type { BudgetRow } from "../../shared/budget";
import type { RankedRow } from "../../shared/leaderboard";
import { budgetBars, challengeTiles, hustleBars, shortMoney, timeLeft } from "../../web/src/lib/challenge-board";

const hustle = (rows: [string, number][]): RankedRow[] =>
  rows.map(([username, totalCents], i) => ({ rank: i + 1, userId: `u-${username}`, username, totalCents }));

const budget = (rows: [string, number, number][]): BudgetRow[] =>
  rows.map(([username, spentCents, budgetCents], i) => ({
    rank: i + 1,
    userId: `u-${username}`,
    username,
    spentCents,
    budgetCents,
    pctLeft: budgetCents ? ((budgetCents - spentCents) / budgetCents) * 100 : 0,
    daysLogged: 3,
    noSpendDays: 0,
  }));

describe("hustleBars", () => {
  it("scales the leader to the full height, in rank order, higher is better", () => {
    const chart = hustleBars(hustle([["jake", 20000], ["maya", 5000], ["sam", 0]]), "u-maya");
    expect(chart.lowerIsBetter).toBe(false);
    expect(chart.cap).toBeNull();
    expect(chart.bars.map((b) => [b.username, b.height, b.label, b.mine])).toEqual([
      ["jake", 100, "$200", false],
      ["maya", 25, "$50", true],
      ["sam", 0, "$0", false],
    ]);
  });

  it("draws a loss (negative profit) as an empty bar but keeps its label", () => {
    const chart = hustleBars(hustle([["jake", 1000], ["maya", -500]]), "u-jake");
    expect(chart.bars[1]).toMatchObject({ height: 0, label: "-$5", full: "-$5.00" });
  });

  it("gives every bar zero height when nobody has scored", () => {
    expect(hustleBars(hustle([["a", 0], ["b", 0]]), "u-a").bars.map((b) => b.height)).toEqual([0, 0]);
  });
});

describe("shortMoney", () => {
  it("fits any amount above a narrow bar", () => {
    expect([11800, 11850, 123_400, 1_234_500, 9_999_999, 100_000_000, 199_999_998, -50_000].map(shortMoney)).toEqual([
      "$118", "$119", "$1.2K", "$12K", "$99K", "$1M", "$1.9M", "-$500",
    ]);
  });
});

describe("budgetBars", () => {
  it("measures % of each member's own budget used, lower is better, with the cap at 100%", () => {
    // jake used 40% of $100, maya 60% of $50: different budgets, comparable bars.
    const chart = budgetBars(budget([["jake", 4000, 10000], ["maya", 3000, 5000]]), "u-maya");
    expect(chart.lowerIsBetter).toBe(true);
    expect(chart.bars.map((b) => [b.username, b.label, b.over, b.mine])).toEqual([
      ["jake", "40%", false, false],
      ["maya", "60%", false, true],
    ]);
    // Nobody is over: the cap line is the top of the scale.
    expect(chart.cap).toEqual({ height: 100, label: "100% of budget" });
    expect(chart.bars.map((b) => b.height)).toEqual([40, 60]);
  });

  it("stretches the scale past the cap when someone goes over, and flags them", () => {
    const chart = budgetBars(budget([["jake", 5000, 10000], ["sam", 20000, 10000]]), "u-jake");
    expect(chart.bars[1]).toMatchObject({ label: "200%", over: true, height: 100 });
    expect(chart.bars[0]?.height).toBe(25);
    expect(chart.cap?.height).toBe(50);
  });
});

describe("timeLeft", () => {
  const group = { startDate: "2026-12-07", endDate: "2026-12-31", status: "active" as const };
  it("counts today as a day left", () => {
    expect(timeLeft(group, "2026-12-15")).toEqual({ value: "17d", label: "left" });
    expect(timeLeft(group, "2026-12-31")).toEqual({ value: "1d", label: "left" });
  });
  it("says when a challenge hasn't started or has ended", () => {
    expect(timeLeft(group, "2026-12-05")).toEqual({ value: "2d", label: "until it starts" });
    expect(timeLeft({ ...group, status: "archived" }, "2026-12-15")).toEqual({ value: "Ended", label: group.endDate });
    expect(timeLeft(group, "2027-01-02")).toEqual({ value: "Ended", label: group.endDate });
  });
});

describe("challengeTiles", () => {
  it("shows your rank and your lead over the next person", () => {
    const chart = hustleBars(hustle([["jake", 20000], ["maya", 5000], ["sam", 4650]]), "u-maya");
    const tiles = challengeTiles(chart, "u-maya");
    expect(tiles).toEqual([
      { value: "#2", label: "your rank of 3", accent: true },
      { value: "$3.50", label: "lead over #3" },
    ]);
  });

  it("shows how far behind the person above you are when you're last", () => {
    const chart = budgetBars(budget([["jake", 4000, 10000], ["maya", 6050, 10000]]), "u-maya");
    expect(challengeTiles(chart, "u-maya")[1]).toEqual({ value: "20.5 points", label: "behind #1" });
  });

  it("shows nothing for a viewer who isn't on the board, and no gap when you're alone", () => {
    const chart = hustleBars(hustle([["jake", 100]]), "u-jake");
    expect(challengeTiles(chart, "u-jake")).toEqual([{ value: "#1", label: "your rank of 1", accent: true }]);
    expect(challengeTiles(chart, "u-nobody")).toEqual([]);
  });
});

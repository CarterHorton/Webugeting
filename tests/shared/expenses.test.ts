import { describe, expect, it } from "vitest";
import { buildWeeklySnapshot, metricFor, scoreCents } from "../../shared/leaderboard";
import { parseDollarsToCents } from "../../shared/money";
import { validateEntryInput, validateGroupInput } from "../../shared/validation";

const now = Date.parse("2026-12-08T15:00:00Z");
const base = { categoryId: "food", date: "2026-12-08", note: "" };

describe("expense validation", () => {
  it("defaults expenses to 0 and accepts them when given", () => {
    expect(validateEntryInput({ ...base, amountCents: 1000 }, now)).toMatchObject({ ok: true, value: { expenseCents: 0 } });
    expect(validateEntryInput({ ...base, amountCents: 1000, expenseCents: 250 }, now)).toMatchObject({ ok: true, value: { expenseCents: 250 } });
  });

  it("allows a supplies-only day ($0 earned, some expense) but not an empty entry", () => {
    expect(validateEntryInput({ ...base, amountCents: 0, expenseCents: 400 }, now).ok).toBe(true);
    expect(validateEntryInput({ ...base, amountCents: 0, expenseCents: 0 }, now).ok).toBe(false);
  });

  it("rejects negative, fractional or oversized expenses", () => {
    expect(validateEntryInput({ ...base, amountCents: 100, expenseCents: -1 }, now).ok).toBe(false);
    expect(validateEntryInput({ ...base, amountCents: 100, expenseCents: 1.5 }, now).ok).toBe(false);
    expect(validateEntryInput({ ...base, amountCents: 100, expenseCents: 100_000_001 }, now).ok).toBe(false);
  });

  it("money parsing can allow zero for expense fields", () => {
    expect(parseDollarsToCents("0").ok).toBe(false);
    expect(parseDollarsToCents("0", { allowZero: true })).toEqual({ ok: true, value: 0 });
  });
});

describe("group expense setting", () => {
  it("is off unless explicitly turned on", () => {
    const g = { name: "Abc", startDate: "2026-12-08", duration: { amount: 3, unit: "weeks" } };
    expect(validateGroupInput(g, "2026-12-08")).toMatchObject({ ok: true, value: { trackExpenses: false } });
    expect(validateGroupInput({ ...g, trackExpenses: true }, "2026-12-08")).toMatchObject({ ok: true, value: { trackExpenses: true } });
    expect(validateGroupInput({ ...g, trackExpenses: "yes" }, "2026-12-08")).toMatchObject({ ok: true, value: { trackExpenses: false } });
  });
});

describe("ranking by profit", () => {
  const members = [
    { userId: "u1", username: "alice" },
    { userId: "u2", username: "bob" },
  ];
  // Alice earns more but spends a lot; Bob earns less but keeps more.
  const entries = [
    { userId: "u1", amountCents: 10_000, expenseCents: 8_000, categoryId: "reselling", date: "2026-12-07" },
    { userId: "u2", amountCents: 5_000, expenseCents: 500, categoryId: "tutoring", date: "2026-12-07" },
  ];

  it("scores entries by the group's metric", () => {
    expect(metricFor(true)).toBe("profit");
    expect(metricFor(undefined)).toBe("earned");
    expect(scoreCents(entries[0]!, "earned")).toBe(10_000);
    expect(scoreCents(entries[0]!, "profit")).toBe(2_000);
    expect(scoreCents({ amountCents: 100 }, "profit")).toBe(100);
  });

  it("earned groups rank by revenue and ignore expenses", () => {
    const snap = buildWeeklySnapshot("2026-12-06", members, entries, 1);
    expect(snap.metric).toBe("earned");
    expect(snap.leaders).toEqual([{ userId: "u1", username: "alice" }]);
  });

  it("profit groups rank by earned minus spent, including negative weeks", () => {
    const snap = buildWeeklySnapshot("2026-12-06", members, entries, 1, false, "profit");
    expect(snap.metric).toBe("profit");
    expect(snap.weekly.map((r) => [r.username, r.totalCents])).toEqual([["bob", 4_500], ["alice", 2_000]]);
    expect(snap.leaders).toEqual([{ userId: "u2", username: "bob" }]);

    const loss = buildWeeklySnapshot("2026-12-06", members, [{ userId: "u1", amountCents: 0, expenseCents: 3_000, categoryId: "reselling", date: "2026-12-07" }], 1, false, "profit");
    expect(loss.weekly.find((r) => r.username === "alice")?.totalCents).toBe(-3_000);
    expect(loss.weekly[0]?.username).toBe("bob"); // $0 beats a loss
    expect(loss.leaders).toEqual([]); // nobody made a profit
  });
});

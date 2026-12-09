import { describe, expect, it } from "vitest";
import { buildWeeklySnapshot, rankMembers, removeFromSnapshot, topCategories } from "../../shared/leaderboard";

const members = [
  { userId: "u1", username: "alice" },
  { userId: "u2", username: "bob" },
  { userId: "u3", username: "cara" },
  { userId: "u4", username: "dan" },
];

describe("rankMembers", () => {
  it("uses competition ranking for ties and includes $0 members", () => {
    const rows = rankMembers(members, new Map([["u1", 500], ["u2", 900], ["u3", 500]]));
    expect(rows.map((r) => [r.username, r.rank, r.totalCents])).toEqual([
      ["bob", 1, 900],
      ["alice", 2, 500],
      ["cara", 2, 500],
      ["dan", 4, 0],
    ]);
  });
});

describe("topCategories", () => {
  it("returns the top five, excluding zero totals, deterministic on ties", () => {
    const totals = new Map([
      ["a", 10], ["b", 50], ["c", 50], ["d", 5], ["e", 1], ["f", 7], ["z", 0],
    ]);
    expect(topCategories(totals).map((c) => c.categoryId)).toEqual(["b", "c", "a", "f", "d"]);
    expect(topCategories(new Map([["z", 0]]))).toEqual([]);
  });
});

describe("buildWeeklySnapshot", () => {
  const entries = [
    { userId: "u1", amountCents: 1000, categoryId: "freelance", date: "2026-11-30" }, // previous week
    { userId: "u1", amountCents: 2000, categoryId: "freelance", date: "2026-12-06" }, // Sunday (in week)
    { userId: "u2", amountCents: 2500, categoryId: "delivery", date: "2026-12-12" }, // Saturday (in week)
    { userId: "u3", amountCents: 9999, categoryId: "delivery", date: "2026-12-13" }, // next week
  ];

  it("ranks only the week's entries for the weekly board", () => {
    const snap = buildWeeklySnapshot("2026-12-06", members, entries, 1);
    expect(snap.weekEnd).toBe("2026-12-12");
    expect(snap.weekly[0]).toMatchObject({ username: "bob", totalCents: 2500, rank: 1 });
    expect(snap.leaders).toEqual([{ userId: "u2", username: "bob" }]);
  });

  it("cumulative includes earlier weeks but never later ones", () => {
    const snap = buildWeeklySnapshot("2026-12-06", members, entries, 1);
    expect(snap.cumulative[0]).toMatchObject({ username: "alice", totalCents: 3000 });
    expect(snap.cumulative.find((r) => r.username === "cara")?.totalCents).toBe(0);
  });

  it("reports co-leaders on a tie and no leader when nobody earned", () => {
    const tie = buildWeeklySnapshot("2026-12-06", members, [
      { userId: "u1", amountCents: 100, categoryId: "other", date: "2026-12-07" },
      { userId: "u2", amountCents: 100, categoryId: "other", date: "2026-12-08" },
    ], 1);
    expect(tie.leaders.map((l) => l.username)).toEqual(["alice", "bob"]);
    expect(buildWeeklySnapshot("2026-12-06", members, [], 1).leaders).toEqual([]);
  });

  it("breaks down the week's categories", () => {
    const snap = buildWeeklySnapshot("2026-12-06", members, entries, 1);
    expect(snap.weeklyCategories).toEqual([
      { categoryId: "delivery", totalCents: 2500 },
      { categoryId: "freelance", totalCents: 2000 },
    ]);
  });
});

describe("removeFromSnapshot", () => {
  const members = [
    { userId: "u1", username: "alice" },
    { userId: "u2", username: "bob" },
    { userId: "u3", username: "cara" },
  ];
  const entries = [
    { userId: "u1", amountCents: 900, categoryId: "delivery", date: "2026-12-07" },
    { userId: "u2", amountCents: 500, categoryId: "tutoring", date: "2026-12-07" },
    { userId: "u3", amountCents: 500, categoryId: "tutoring", date: "2026-12-08" },
  ];

  it("drops the person, re-ranks the rest and recomputes categories without their money", () => {
    const snap = buildWeeklySnapshot("2026-12-06", members, entries, 1);
    const after = removeFromSnapshot(snap, "u1", entries.filter((e) => e.userId !== "u1"));
    expect(after.weekly.map((r) => [r.username, r.rank, r.totalCents])).toEqual([["bob", 1, 500], ["cara", 1, 500]]);
    expect(after.cumulative.some((r) => r.userId === "u1")).toBe(false);
    expect(after.leaders.map((l) => l.username)).toEqual(["bob", "cara"]);
    expect(after.weeklyCategories).toEqual([{ categoryId: "tutoring", totalCents: 1000 }]);
    expect(JSON.stringify(after)).not.toContain("alice");
    expect(after.publishedAt).toBe(snap.publishedAt);
  });

  it("keeps the snapshot's scoring (profit)", () => {
    const withCosts = [{ ...entries[1]!, expenseCents: 400 }, entries[2]!];
    const snap = buildWeeklySnapshot("2026-12-06", members, [...withCosts, entries[0]!], 1, false, "profit");
    const after = removeFromSnapshot(snap, "u1", withCosts);
    expect(after.weeklyCategories).toEqual([{ categoryId: "tutoring", totalCents: 600 }]);
    expect(after.leaders.map((l) => l.username)).toEqual(["cara"]);
  });
});

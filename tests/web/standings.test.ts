import { describe, expect, it } from "vitest";
import { gapText, rankCheck, rowsAround, type LiveBoard, type Standing } from "../../web/src/lib/standings";

const row = (username: string, rank: number, score: number): Standing => ({ userId: username, username, rank, score, shown: String(score) });

const board = (rows: Standing[], type: LiveBoard["type"] = "budget"): LiveBoard => ({ groupId: "g1", groupName: "No-Takeout December", type, span: "so far", rows });

describe("rankCheck", () => {
  const before = [row("jake", 1, 60), row("me", 2, 40), row("maya", 3, 30)];

  it("says you held your place and who is closest behind", () => {
    const after = [row("jake", 1, 60), row("me", 2, 33.5), row("maya", 3, 30)];
    expect(rankCheck(board(after), before, "me")).toEqual({ headline: "Still #2 of 3", detail: "@maya is 3.5 points behind you.", counted: true });
  });

  it("says when you dropped a place", () => {
    const after = [row("jake", 1, 60), row("maya", 2, 30), row("me", 3, 20)];
    expect(rankCheck(board(after), before, "me")).toEqual({ headline: "Down to #3 of 3", detail: "@maya is 10 points ahead.", counted: true });
  });

  it("says when you climbed, in dollars on hustle boards", () => {
    const after = [row("me", 1, 7000), row("jake", 2, 6000), row("maya", 3, 30)];
    const earlier = [row("jake", 1, 6000), row("me", 2, 4000), row("maya", 3, 30)];
    expect(rankCheck(board(after, "hustle"), earlier, "me")).toEqual({ headline: "Up to #1 of 3", detail: "@jake is $10.00 behind you.", counted: true });
  });

  it("says when the log didn't touch this board", () => {
    expect(rankCheck(board(before), before, "me")).toEqual({ headline: "Doesn't change No-Takeout December", detail: "You're still #2 of 3.", counted: false });
  });

  it("names a tie", () => {
    const after = [row("jake", 1, 60), row("maya", 2, 30), row("me", 2, 30)];
    expect(rankCheck(board(after), before, "me")?.detail).toBe("You're tied with @maya.");
  });

  it("has no rival line when you're alone, and nothing when you're not on the board", () => {
    expect(rankCheck(board([row("me", 1, 10)]), null, "me")).toEqual({ headline: "Still #1 of 1", detail: "", counted: true });
    expect(rankCheck(board(before), before, "someone-else")).toBeNull();
  });
});

describe("rowsAround", () => {
  const rows = ["a", "b", "c", "d", "e"].map((n, i) => row(n, i + 1, 10 - i));

  it("centers on you, clamped to the ends of the board", () => {
    expect(rowsAround(rows, "c").map((r) => r.username)).toEqual(["b", "c", "d"]);
    expect(rowsAround(rows, "a").map((r) => r.username)).toEqual(["a", "b", "c"]);
    expect(rowsAround(rows, "e").map((r) => r.username)).toEqual(["c", "d", "e"]);
  });

  it("shows the top when you aren't on the board", () => {
    expect(rowsAround(rows, "zed").map((r) => r.username)).toEqual(["a", "b", "c"]);
  });
});

describe("gapText", () => {
  it("uses points for budget boards and dollars for hustle boards", () => {
    expect(gapText("budget", 1)).toBe("1 point");
    expect(gapText("budget", -2.25)).toBe("2.3 points");
    expect(gapText("hustle", 350)).toBe("$3.50");
  });
});

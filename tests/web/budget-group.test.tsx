// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";
import type { BudgetSnapshot } from "../../shared/budget";
import { DEFAULT_PRIVACY } from "../../shared/privacy";
import type { GroupDetail, GroupSpendingData, Me } from "../../shared/types";
import { App } from "../../web/src/App";
import { AuthProvider } from "../../web/src/auth";

const me: Me = {
  userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false,
  privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: { ...DEFAULT_APPEARANCE, reduceMotion: true }, onboarding: { status: "done", nextStep: null },
};

// $70/week is $10/day over two weeks; Bob joined on Tuesday the 8th, which is "today".
const group: GroupDetail = {
  id: "g3", type: "budget", name: "No-Takeout Fortnight", status: "active", startDate: "2026-12-06", endDate: "2026-12-20", memberCount: 2,
  trackExpenses: false, description: "", ownerId: "u1", customCategories: [], inviteCode: "invite-3",
  members: [
    { userId: "u1", username: "alice", role: "owner", joinedAt: Date.parse("2026-12-01T10:00:00Z") },
    { userId: "u2", username: "bob", role: "member", joinedAt: Date.parse("2026-12-08T18:00:00Z") },
  ],
  budgetRules: { whatCounts: "non-essentials", categoryIds: [], mode: "shared", period: "week", amountCents: 7_000 },
  budgetView: {
    budgets: { u1: 7_000, u2: 7_000 }, budgetsLocked: true, rulesLocked: true,
    subcategories: [{ id: "g-boba", label: "Boba", parentId: "coffee" }],
  },
};

const spending: GroupSpendingData = {
  days: [
    { userId: "u1", date: "2026-12-06", cents: { coffee: 300, dining: 200 }, logged: true, checkIn: false },
    { userId: "u1", date: "2026-12-07", cents: {}, logged: false, checkIn: true },
    { userId: "u2", date: "2026-12-08", cents: { "g-boba": 2_000 }, logged: true, checkIn: false },
  ],
  feed: [
    { id: "e9", userId: "u2", username: "bob", amountCents: 2_000, categoryId: "coffee", subcategoryId: "g-boba", date: "2026-12-08", note: "boba for the team", createdAt: 9 },
  ],
};

function fakeServer(snapshots: { weeks: BudgetSnapshot[]; final: BudgetSnapshot | null } = { weeks: [], final: null }, detail: GroupDetail = group, data: GroupSpendingData = spending) {
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (init?.method === "PUT") sent.push([url, JSON.parse(String(init.body))]);
      if (url === "/api/me") return reply(me);
      if (url === "/api/groups/g3") return reply(detail);
      if (url === "/api/groups/g3/spending") return reply(data);
      if (url === "/api/groups/g3/leaderboard") return reply(snapshots);
      if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] });
      if (url === "/api/me/onboarding") return reply({ error: "Not found" }, 404);
      return reply([]);
    }),
  );
  return { sent };
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((c) => c.textContent);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 8, 12));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a budget challenge's group page", () => {
  it("states the rules instead of hustle scoring", async () => {
    fakeServer();
    renderAt("/groups/g3");
    const rules = await screen.findByRole("region", { name: "Rules" });
    expect(rules.textContent).toContain("Everyone gets $70/week for non-essentials; ranked by % left.");
    expect(rules.textContent).not.toContain("anked by money earned");
    expect(rules.textContent).toContain("Days with nothing entered count as $0. You can enter earlier days of the week until it becomes official Sunday at 09:00 UTC.");
  });

  it("shows this week so far and the whole challenge, computed from the members' days", async () => {
    fakeServer();
    renderAt("/groups/g3");
    const board = await screen.findByRole("table", { name: "This week so far" });
    const [alice, bob] = within(board).getAllByRole("row").slice(1) as HTMLElement[];
    expect(within(alice as HTMLElement).getByRole("rowheader").textContent).toBe("@alice");
    expect(cells(alice as HTMLElement)).toEqual(["🏆 1", "83%", "$5.00 / $30.00", "2", "1"]);
    expect(cells(bob as HTMLElement)).toEqual(["2", "−33%over budget", "$40.00 / $30.00", "1", "0"]);

    fireEvent.click(screen.getByRole("tab", { name: "Whole challenge" }));
    expect(await screen.findByRole("table", { name: "Whole challenge so far" })).toBeTruthy();
    expect(screen.queryByText(/Earned/)).toBeNull();
  });

  it("draws the live board as bars of % of budget used, with the cap and your standing above it", async () => {
    fakeServer();
    renderAt("/groups/g3");
    const board = await screen.findByRole("region", { name: "Leaderboard" });
    const bars = within(board).getAllByRole("listitem").filter((li) => li.closest(".vbars-cols"));
    expect(bars.map((b) => b.querySelector(".sr-only")?.textContent)).toEqual([
      "#1 You: 17% used",
      "#2 @bob: 133% used, over budget",
    ]);
    expect(bars[1]?.className).toContain("over");
    expect(within(board).getByText("100% of budget")).toBeTruthy();
    expect(within(board).getByText("Lower is better")).toBeTruthy();

    const tiles = screen.getByRole("list", { name: "Your standing" });
    expect(within(tiles).getAllByRole("listitem").map((t) => t.textContent)).toEqual([
      "13dleft",
      "#1your rank of 2",
      "116.7 pointslead over #2",
      "$25.00left this week",
    ]);
  });

  it("shows shared entries and the group's counting totals per category", async () => {
    fakeServer();
    renderAt("/groups/g3?tab=activity");
    const feed = await screen.findByRole("list", { name: "Shared spending" });
    expect(feed.textContent).toContain("@bob spent $20.00 on Boba (Coffee & snacks)");
    expect(feed.textContent).toContain("boba for the team");
    const totals = screen.getByText("Only the categories this challenge counts.").closest("figure") as HTMLElement;
    expect(totals.textContent).toContain("Boba");
    expect(totals.textContent).toContain("Coffee & snacks");
    expect(totals.textContent).toContain("$20.00");
  });

  it("scores a member who keeps their split private, and shows their spending only as a total", async () => {
    const unsplit: GroupSpendingData = {
      days: [...spending.days.filter((d) => d.userId === "u1"), { userId: "u2", date: "2026-12-08", cents: { unsplit: 900 }, logged: true, checkIn: false }],
      feed: [],
    };
    fakeServer(undefined, group, unsplit);
    renderAt("/groups/g3?tab=activity");
    const totals = (await screen.findByText("Only the categories this challenge counts.")).closest("figure") as HTMLElement;
    expect(totals.textContent).toContain("Not split by category");
    expect(totals.textContent).toContain("$9.00");
    // The live board sits above the sections on every tab.
    const board = await screen.findByRole("table", { name: "This week so far" });
    const bob = within(board).getAllByRole("row").find((r) => r.textContent?.includes("@bob")) as HTMLElement;
    expect(cells(bob)[2]).toBe("$29.00 / $30.00"); // Dec 6-7 before he joined count in full ($10 each), plus $9.00
  });

  it("shows each member's budget on the members tab", async () => {
    fakeServer();
    renderAt("/groups/g3?tab=members");
    const members = await screen.findByRole("heading", { name: "Members" });
    const bob = within(members.closest("section") as HTMLElement).getByRole("link", { name: "@bob" }).closest("li") as HTMLElement;
    expect(bob.textContent).toContain("$70/week");
  });

  it("lets a member change their own budget until the start", async () => {
    const upcoming: GroupDetail = {
      ...group, status: "upcoming", startDate: "2026-12-13", endDate: "2026-12-27",
      budgetRules: { ...(group.budgetRules as NonNullable<GroupDetail["budgetRules"]>), mode: "personal", amountCents: null },
      budgetView: { ...(group.budgetView as NonNullable<GroupDetail["budgetView"]>), budgetsLocked: false, budgets: { u1: 5_000, u2: 7_000 } },
    };
    const { sent } = fakeServer(undefined, upcoming);
    renderAt("/groups/g3?tab=members");
    const field = await screen.findByLabelText("Your budget per week");
    expect((field as HTMLInputElement).value).toBe("50.00");
    fireEvent.change(field, { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    expect(await screen.findByText("Your budget is $60/week.")).toBeTruthy();
    expect(sent).toEqual([["/api/groups/g3/my-budget", { amountCents: 6_000 }]]);
  });

  it("shows the official weekly board with its leader line", async () => {
    const row = (rank: number, userId: string, username: string, spentCents: number, pctLeft: number) =>
      ({ rank, userId, username, budgetCents: 7_000, spentCents, pctLeft, daysLogged: 7, noSpendDays: 0 });
    const snap: BudgetSnapshot = {
      weekId: "2026-11-29", weekStart: "2026-12-06", weekEnd: "2026-12-05", publishedAt: 1,
      weekly: [row(1, "u1", "alice", 4_620, 34), row(2, "u2", "bob", 7_000, 0)],
      cumulative: [row(1, "u1", "alice", 4_620, 34), row(2, "u2", "bob", 7_000, 0)],
      leaders: [{ userId: "u1", username: "alice" }], final: false,
    };
    fakeServer({ weeks: [snap], final: null });
    renderAt("/groups/g3");
    expect(await screen.findByText("@alice finished 34% under budget.")).toBeTruthy();
    const board = screen.getByRole("table", { name: "That week" });
    expect(within(board).getAllByRole("row")).toHaveLength(3);
  });
});

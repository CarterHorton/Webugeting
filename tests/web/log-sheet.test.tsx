// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";
import { DEFAULT_PRIVACY } from "../../shared/privacy";
import type { GroupDetail, GroupSpendingData, GroupSummary, Me } from "../../shared/types";
import { App } from "../../web/src/App";
import { AuthProvider } from "../../web/src/auth";

const me: Me = {
  userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false,
  privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: { ...DEFAULT_APPEARANCE, reduceMotion: true }, onboarding: { status: "done", nextStep: null },
};

const group: GroupDetail = {
  id: "g3", type: "budget", name: "No-Takeout Fortnight", status: "active", startDate: "2026-12-06", endDate: "2026-12-20", memberCount: 2,
  trackExpenses: false, description: "", ownerId: "u1", customCategories: [],
  members: [
    { userId: "u1", username: "alice", role: "owner", joinedAt: Date.parse("2026-12-01T10:00:00Z") },
    { userId: "u2", username: "bob", role: "member", joinedAt: Date.parse("2026-12-01T10:00:00Z") },
  ],
  budgetRules: { whatCounts: "non-essentials", categoryIds: [], mode: "shared", period: "week", amountCents: 7_000 },
  budgetView: { budgets: { u1: 7_000, u2: 7_000 }, budgetsLocked: true, rulesLocked: true, subcategories: [] },
};

const summary: GroupSummary = { id: group.id, type: group.type, name: group.name, status: group.status, startDate: group.startDate, endDate: group.endDate, memberCount: 2, trackExpenses: false, budgetRules: group.budgetRules };

function fakeServer() {
  const data: GroupSpendingData = {
    days: [
      { userId: "u1", date: "2026-12-06", cents: { dining: 500 }, logged: true, checkIn: false },
      { userId: "u2", date: "2026-12-07", cents: { dining: 2_000 }, logged: true, checkIn: false },
    ],
    feed: [],
  };
  const posted: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/me") return reply(me);
      if (url === "/api/groups") return reply([summary]);
      if (url === "/api/groups/g3") return reply(group);
      if (url === "/api/groups/g3/spending") return reply(data);
      if (url === "/api/me/spending/setup") return reply({ subcategories: [], essentials: {}, rules: [] });
      if (url.startsWith("/api/me/spending/entries") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { amountCents: number; categoryId: string; date: string };
        posted.push(body);
        // The server adds the new spending to the group's day, as the real Worker does.
        data.days.push({ userId: "u1", date: body.date, cents: { [body.categoryId]: body.amountCents }, logged: true, checkIn: false });
        return reply({ id: "s1", createdAt: 1, note: "", shared: false, ...body });
      }
      if (url === "/api/me/check-ins" && init?.method === "POST") return reply({ date: "2026-12-08", createdAt: 1 });
      if (url.startsWith("/api/me/spending/entries")) return reply({ entries: [], checkIns: [] });
      if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] });
      if (url === "/api/me/onboarding") return reply({ error: "Not found" }, 404);
      if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
      return reply([]);
    }),
  );
  return { posted };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 8, 12));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("the Log sheet", () => {
  it("logs spending and then shows where you now stand", async () => {
    const { posted } = fakeServer();
    renderAt("/dashboard");
    fireEvent.keyDown(window, { key: "n" });
    const sheet = await screen.findByRole("dialog", { name: "Log" });
    // The sheet opens on a choice of what to log.
    expect(within(sheet).getAllByRole("button", { name: /^(Spending|Earnings|Income|No spend today)/ })).toHaveLength(4);
    fireEvent.click(within(sheet).getByRole("button", { name: /^Spending/ }));

    fireEvent.change(await within(sheet).findByLabelText("Amount"), { target: { value: "60" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Dining & takeout" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Log spending" }));

    const done = await screen.findByRole("dialog", { name: "Logged" });
    expect(within(done).getByRole("status").textContent).toContain("$60.00 logged");
    // Alice led on % left; $60 more puts her behind Bob.
    expect(await within(done).findByRole("heading", { name: "Down to #2 of 2" })).toBeTruthy();
    expect(within(done).getByText(/@bob is \d+(\.\d)? points ahead\./)).toBeTruthy();
    expect(within(done).getByRole("link", { name: "See full leaderboard" }).getAttribute("href")).toBe("/groups/g3");
    expect(posted).toHaveLength(1);

    fireEvent.click(within(done).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("enters a whole week on Saturday: back-dated days reach the challenge, and the day carries over", async () => {
    vi.setSystemTime(new Date(2026, 11, 12, 18));
    const { posted } = fakeServer();
    renderAt("/dashboard");
    fireEvent.keyDown(window, { key: "n" });
    const sheet = await screen.findByRole("dialog", { name: "Log" });
    fireEvent.click(within(sheet).getByRole("button", { name: /^Spending/ }));
    const days = within(await within(sheet).findByRole("group", { name: "Day" })).getAllByRole("button");
    expect(days.map((b) => b.textContent)).toEqual(["Sun 6", "Mon 7", "Tue 8", "Wed 9", "Thu 10", "Fri 11", "Today"]);
    fireEvent.click(within(sheet).getByRole("button", { name: "Wed 9" }));
    fireEvent.change(within(sheet).getByLabelText("Amount"), { target: { value: "30" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Dining & takeout" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Log spending" }));

    const done = await screen.findByRole("dialog", { name: "Logged" });
    // Wednesday's $30 moved the live board: Alice ($35) is now behind Bob ($20).
    expect(await within(done).findByRole("heading", { name: "Down to #2 of 2" })).toBeTruthy();
    fireEvent.click(within(done).getByRole("button", { name: "Log another" }));
    const again = await screen.findByRole("dialog", { name: "Log" });
    expect(within(await within(again).findByRole("group", { name: "Day" })).getByRole("button", { name: "Wed 9" }).getAttribute("aria-pressed")).toBe("true");
    expect(posted).toEqual([expect.objectContaining({ date: "2026-12-09", amountCents: 3_000 })]);
  });

  it("logs a no-spend day as a check-in", async () => {
    fakeServer();
    renderAt("/dashboard");
    fireEvent.keyDown(window, { key: "n" });
    const sheet = await screen.findByRole("dialog", { name: "Log" });
    fireEvent.click(within(sheet).getByRole("button", { name: /^No spend today/ }));
    fireEvent.click(await within(sheet).findByRole("button", { name: "No counted spending today" }));
    const done = await screen.findByRole("dialog", { name: "Logged" });
    expect(within(done).getByRole("status").textContent).toContain("Checked in");
  });

  it("doesn't open while you're typing, and closes on Escape", async () => {
    fakeServer();
    renderAt("/settings");
    await screen.findByRole("heading", { name: "Settings" });
    const field = document.createElement("input");
    document.body.append(field);
    fireEvent.keyDown(field, { key: "n" });
    expect(screen.queryByRole("dialog")).toBeNull();
    field.remove();

    fireEvent.keyDown(window, { key: "n" });
    expect(await screen.findByRole("dialog", { name: "Log" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes back from a form to the choices", async () => {
    fakeServer();
    renderAt("/dashboard");
    fireEvent.keyDown(window, { key: "n" });
    const sheet = await screen.findByRole("dialog", { name: "Log" });
    fireEvent.click(within(sheet).getByRole("button", { name: /^Income/ }));
    expect(await within(sheet).findByLabelText("Income amount")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "← Income" }));
    expect(within(sheet).getByRole("button", { name: /^Earnings/ })).toBeTruthy();
  });
});

describe("Home's pinned challenge", () => {
  it("shows your place in the live challenge, one tap from the full board, and updates after a log", async () => {
    fakeServer();
    renderAt("/dashboard");
    const card = await screen.findByRole("region", { name: "No-Takeout Fortnight" });
    expect(await within(card).findByText("#1 of 2")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Full leaderboard →" }).getAttribute("href")).toBe("/groups/g3");

    fireEvent.keyDown(window, { key: "n" });
    fireEvent.click(await screen.findByRole("button", { name: /^Spending/ }));
    const sheet = screen.getByRole("dialog", { name: "Log" });
    fireEvent.change(await within(sheet).findByLabelText("Amount"), { target: { value: "60" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Dining & takeout" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Log spending" }));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    expect(await within(card).findByText("#2 of 2")).toBeTruthy();
  });
});

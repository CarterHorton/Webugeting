// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";
import { DEFAULT_PRIVACY } from "../../shared/privacy";
import type { GroupDetail, Me } from "../../shared/types";
import { App } from "../../web/src/App";
import { AuthProvider } from "../../web/src/auth";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const me: Me = {
  userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false,
  privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: DEFAULT_APPEARANCE, onboarding: { status: "done", nextStep: null },
};

const winter: GroupDetail = {
  id: "g1", type: "hustle", name: "Winter Hustle", status: "active", startDate: "2026-12-01", endDate: "2026-12-29", memberCount: 1,
  trackExpenses: false, description: "", ownerId: "u1", members: [{ userId: "u1", username: "alice", role: "owner", joinedAt: 0 }],
  customCategories: [], inviteCode: "invite-1",
};

const noTakeout: GroupDetail = {
  ...winter, id: "g3", type: "budget", name: "No-Takeout Month", inviteCode: undefined,
  budgetRules: { whatCounts: "non-essentials", categoryIds: [], mode: "shared", period: "month", amountCents: 30_000 },
  budgetView: { budgets: { u1: 30_000 }, budgetsLocked: true, rulesLocked: false, subcategories: [] },
};

const ownBudgets: GroupDetail = {
  ...noTakeout, id: "g4", name: "Own Budgets", ownerId: "u2",
  budgetRules: { whatCounts: "non-essentials", categoryIds: [], mode: "personal", period: "week", amountCents: null },
};

/** A tiny stand-in for the API: one hustle group (plus `extra`), and it records what the create flow posts. */
function fakeServer(extra: GroupDetail[] = [], social: Record<string, unknown> = {}) {
  const posted: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/me") return reply(me);
      if (url === "/api/groups" && init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return reply({ ...winter, id: "g2" }, 201);
      }
      if (url === "/api/groups") return reply([winter, ...extra]);
      if (url === "/api/groups/g1" || url === "/api/groups/g2") return reply(winter);
      const other = extra.find((g) => url === `/api/groups/${g.id}`);
      if (other) return reply(other);
      if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [], ...social });
      if (url === "/api/invites/code-4") return reply({ ...ownBudgets, description: "" });
      if (url === "/api/me/group-invites/g4" && init?.method === "GET") return reply({ ...ownBudgets, description: "" });
      if (url === "/api/groups/g3/subcategories") {
        posted.push(JSON.parse(String(init?.body)));
        return reply({ id: "g-boba", label: "Boba", parentId: "coffee" }, 201);
      }
      if (url === "/api/invites/code-4/join" || url === "/api/me/group-invites/g4/accept") {
        posted.push(JSON.parse(String(init?.body)));
        return reply(ownBudgets);
      }
      if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
      if (url.endsWith("/leaderboard")) return reply({ weeks: [], final: null });
      if (url.endsWith("/spending")) return reply({ days: [], feed: [] });
      if (url === "/api/me/onboarding") return reply({ error: "Not found" }, 404);
      return reply([]);
    }),
  );
  return { posted };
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

describe("creating a challenge", () => {
  const next = () => fireEvent.click(screen.getByRole("button", { name: "Next" }));
  const back = () => fireEvent.click(screen.getByRole("button", { name: "Back" }));

  it("walks Type, Basics, Rules and Review, keeping answers, then shows the invite link", async () => {
    const { posted } = fakeServer();
    renderAt("/groups/new");

    // Type: both types can be picked.
    expect(await screen.findByRole("heading", { name: /Choose a challenge type/ })).toBeTruthy();
    expect((screen.getByRole("radio", { name: /Budget challenge/ }) as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("radio", { name: /Hustle challenge/ }));
    next();

    // Basics
    fireEvent.change(screen.getByLabelText("Challenge name"), { target: { value: "Spring Showdown" } });
    fireEvent.change(screen.getByLabelText("Lasts"), { target: { value: "6" } });
    next();

    // Rules: hustle's only rule is today's profit setting.
    fireEvent.click(screen.getByRole("checkbox", { name: /Track expenses and rank by profit/ }));
    next();

    // Review
    expect(screen.getByText(/ranked by profit \(earned − spent\)/)).toBeTruthy();
    expect(screen.getByText(/Spring Showdown/)).toBeTruthy();

    // Back keeps every answer.
    back();
    expect((screen.getByRole("checkbox", { name: /Track expenses and rank by profit/ }) as HTMLInputElement).checked).toBe(true);
    back();
    expect((screen.getByLabelText("Challenge name") as HTMLInputElement).value).toBe("Spring Showdown");
    back();
    expect((screen.getByRole("radio", { name: /Hustle challenge/ }) as HTMLInputElement).checked).toBe(true);
    next();
    next();
    next();

    fireEvent.click(screen.getByRole("button", { name: "Create challenge" }));
    expect(await screen.findByLabelText("Invite link")).toBeTruthy();
    expect(posted).toEqual([
      expect.objectContaining({ type: "hustle", name: "Spring Showdown", duration: { amount: 6, unit: "weeks" }, trackExpenses: true }),
    ]);
  });

  it("sets up a budget challenge: what counts, the budget and its period", async () => {
    const { posted } = fakeServer();
    renderAt("/groups/new");
    fireEvent.click(await screen.findByRole("radio", { name: /Budget challenge/ }));
    next();
    fireEvent.change(screen.getByLabelText("Challenge name"), { target: { value: "No-Takeout Month" } });
    next();

    // Rules: non-essentials and one shared budget are preselected.
    expect((screen.getByRole("radio", { name: /Non-essentials only/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("radio", { name: /One budget for everyone/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Only the categories I tick/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Dining & takeout" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Coffee & snacks" }));
    fireEvent.change(screen.getByLabelText("Budget amount"), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText("Per"), { target: { value: "week" } });
    expect(screen.getByText(/Days with nothing entered count as \$0/)).toBeTruthy();
    expect(screen.queryByText(/full budget spent/)).toBeNull();
    next();

    expect(screen.getByText("Everyone gets $150/week for Dining & takeout and Coffee & snacks; ranked by % left.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create challenge" }));
    expect(await screen.findByLabelText("Invite link")).toBeTruthy();
    expect(posted).toEqual([
      expect.objectContaining({
        type: "budget",
        budget: { whatCounts: "custom", categoryIds: ["dining", "coffee"], mode: "shared", period: "week", amountCents: 15_000 },
      }),
    ]);
  });

  it("asks for the owner's own budget when everyone sets their own, and needs an amount", async () => {
    fakeServer();
    renderAt("/groups/new");
    fireEvent.click(await screen.findByRole("radio", { name: /Budget challenge/ }));
    next();
    fireEvent.change(screen.getByLabelText("Challenge name"), { target: { value: "No-Takeout Month" } });
    next();
    fireEvent.click(screen.getByRole("radio", { name: /Everyone sets their own/ }));
    next();
    expect(screen.getByRole("alert").textContent).toBe("Enter an amount like 25 or 25.50");
    fireEvent.change(screen.getByLabelText("Your budget"), { target: { value: "80" } });
    next();
    expect(screen.getByText("Everyone sets their own monthly budget for non-essentials; ranked by % left.")).toBeTruthy();
  });

  it("keeps you on Basics until the name and length are valid", async () => {
    fakeServer();
    renderAt("/groups/new");
    fireEvent.click(await screen.findByRole("radio", { name: /Hustle challenge/ }));
    next();
    fireEvent.change(screen.getByLabelText("Challenge name"), { target: { value: "ab" } });
    next();
    expect(screen.getByRole("alert").textContent).toBe("Group name must be 3-60 characters");
    expect(screen.getByLabelText("Challenge name")).toBeTruthy();
  });
});

describe("challenge type labels", () => {
  it("offers only hustle challenges when logging earnings", async () => {
    fakeServer([noTakeout]);
    renderAt("/dashboard");
    fireEvent.keyDown(window, { key: "n" });
    fireEvent.click(await screen.findByRole("button", { name: /^Earnings/ }));
    const toward = (await screen.findByText("Count it toward")).closest("fieldset") as HTMLElement;
    expect(toward.textContent).toContain("Winter Hustle");
    expect(toward.textContent).not.toContain("No-Takeout Month");
  });

  it("labels groups as Hustle challenges in the Challenges tab", async () => {
    fakeServer();
    renderAt("/challenges");
    const link = await screen.findByRole("link", { name: /^Winter Hustle/ });
    expect(link.textContent).toContain("Hustle challenge");
  });

  it("labels the group page header", async () => {
    fakeServer();
    renderAt("/groups/g1");
    const heading = await screen.findByRole("heading", { level: 1, name: /Winter Hustle/ });
    expect(heading.parentElement?.textContent).toContain("Hustle challenge");
  });
});

describe("joining a budget challenge", () => {
  it("shows the challenge type and rules on the invite page and asks for your own budget", async () => {
    const { posted } = fakeServer([ownBudgets]);
    renderAt("/join/code-4");
    expect(await screen.findByText(/Budget challenge/)).toBeTruthy();
    expect(screen.getByText("Everyone sets their own weekly budget for non-essentials; ranked by % left.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Join challenge" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Enter an amount like 25 or 25.50");
    expect(posted).toEqual([]);
    fireEvent.change(screen.getByLabelText("Your budget per week"), { target: { value: "80" } });
    fireEvent.click(screen.getByRole("button", { name: "Join challenge" }));
    expect(await screen.findByRole("heading", { level: 1, name: /Own Budgets/ })).toBeTruthy();
    expect(posted).toEqual([{ budgetCents: 8_000 }]);
  });

  it("asks for your budget before joining through a friend's invite", async () => {
    const invite = { groupId: "g4", groupName: "Own Budgets", fromUserId: "u2", fromUsername: "bob", at: 0 };
    const { posted } = fakeServer([ownBudgets], { groupInvites: [invite] });
    renderAt("/dashboard");
    fireEvent.click(await screen.findByRole("button", { name: "Join" }));
    fireEvent.change(await screen.findByLabelText("Your budget per week"), { target: { value: "45.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Join with this budget" }));
    expect(await screen.findByRole("heading", { level: 1, name: /Own Budgets/ })).toBeTruthy();
    expect(posted).toEqual([{ budgetCents: 4_550 }]);
  });
});

describe("a budget challenge's members tab", () => {
  it("lets the owner add spending subcategories instead of hustle categories and scoring", async () => {
    const { posted } = fakeServer([noTakeout]);
    renderAt("/groups/g3?tab=members");
    expect(await screen.findByRole("heading", { name: "Spending subcategories" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Group categories" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /Track expenses/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("New subcategory"), { target: { value: "Boba" } });
    fireEvent.change(screen.getByLabelText("Under"), { target: { value: "coffee" } });
    fireEvent.click(screen.getByRole("button", { name: "Add subcategory" }));
    expect(await screen.findByText(/Boba/, { selector: "li" })).toBeTruthy();
    expect(posted).toEqual([{ label: "Boba", parentId: "coffee" }]);
  });
});

describe("a hustle challenge's page", () => {
  const names = ["alice", "bob", "cara", "dan", "eve", "fay"];
  const six: GroupDetail = {
    ...winter, memberCount: 6,
    members: names.map((username, i) => ({ userId: `u${i + 1}`, username, role: i === 0 ? "owner" : "member", joinedAt: 0 })),
  };
  const entry = (id: string, userId: string, username: string, amountCents: number) => ({ id, userId, username, amountCents, categoryId: "freelance", date: "2026-12-08", createdAt: 1 });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 8, 12));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (url === "/api/me") return reply(me);
        if (url === "/api/groups/g1") return reply(six);
        if (url === "/api/groups/g1/entries") return reply([entry("e1", "u2", "bob", 5_000), entry("e2", "u1", "alice", 3_000), entry("e3", "u3", "cara", 1_000)]);
        if (url.endsWith("/leaderboard")) return reply({ weeks: [], final: null });
        if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] });
        if (url === "/api/me/onboarding") return reply({ error: "Not found" }, 404);
        return reply([]);
      }),
    );
  });
  afterEach(() => vi.useRealTimers());

  it("shows your standing, this week's earnings as bars, and the people around you", async () => {
    renderAt("/groups/g1");
    const tiles = await screen.findByRole("list", { name: "Your standing" });
    expect(within(tiles).getAllByRole("listitem").map((t) => t.textContent)).toEqual(["22dleft", "#2your rank of 6", "$20.00lead over #3"]);

    const board = screen.getByRole("region", { name: "Leaderboard" });
    expect(within(board).getByText("Higher is better")).toBeTruthy();
    const bars = within(board).getAllByRole("listitem").filter((li) => li.closest(".vbars-cols"));
    expect(bars.map((b) => b.querySelector(".sr-only")?.textContent)).toEqual([
      "#1 @bob: $50.00", "#2 You: $30.00", "#3 @cara: $10.00", "#4 @dan: $0.00", "#4 @eve: $0.00", "#4 @fay: $0.00",
    ]);
    expect((bars[0]?.querySelector(".vbar") as HTMLElement).style.height).toBe("calc(85%)");
    expect((bars[1]?.querySelector(".vbar") as HTMLElement).style.height).toBe("calc(51%)");

    const around = () => within(board).getAllByRole("listitem").filter((li) => li.closest(".standings")).map((li) => li.textContent);
    expect(around()).toEqual(["1@bob$50.00", "2You$30.00", "3@cara$10.00"]);
    fireEvent.click(within(board).getByRole("button", { name: "All 6 →" }));
    expect(around()).toHaveLength(6);

    expect(screen.getByRole("region", { name: "Activity" }).textContent).toContain("@bob earned $50.00");
    expect(screen.getByRole("region", { name: "Rules" }).textContent).toContain("Ranked by money earned.");
  });
});

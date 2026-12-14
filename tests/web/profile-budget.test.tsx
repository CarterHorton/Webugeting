// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicProfile } from "../../shared/privacy";
import { App } from "../../web/src/App";
import { AuthProvider } from "../../web/src/auth";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Signed out, looking at @alice. */
function renderProfile(profile: PublicProfile) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/users/alice") return reply(profile);
      if (url === "/api/me") return reply({ error: "Please sign in" }, 401);
      return reply([]);
    }),
  );
  render(
    <MemoryRouter initialEntries={["/u/alice"]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("budget items on a profile", () => {
  it("shows the standings, streak, savings rate and spending totals the server sent", async () => {
    renderProfile({
      username: "alice",
      joinedAt: 0,
      standings: [
        { groupId: "g-b", name: "No-Takeout Fortnight", rank: 2, memberCount: 5, pctLeft: 34.2, weekEnd: "2026-12-12", final: false },
        { groupId: "g-c", name: "November Lockdown", rank: 1, memberCount: 3, pctLeft: -4.6, weekEnd: "2026-11-30", final: true },
      ],
      noSpendStreak: 3,
      savingsRate: 0.767,
      spendingTotals: [{ categoryId: "dining", totalCents: 1_200 }],
    });
    const standings = await screen.findByRole("list", { name: "Budget challenge standings" });
    const [first, second] = within(standings).getAllByRole("listitem");
    expect(first?.textContent).toBe("No-Takeout Fortnight: #2 of 5, 34% left (week ending 2026-12-12)");
    expect(second?.textContent).toBe("November Lockdown: #1 of 3, −5% left (final)");
    expect(screen.getByText("3 days").parentElement?.textContent).toContain("No-spend streak");
    expect(screen.getByText("77%").parentElement?.textContent).toContain("Saved this month");
    const totals = screen.getByRole("figure");
    expect(totals.textContent).toContain("Dining & takeout");
    expect(totals.textContent).toContain("$12.00");
    expect(screen.queryByText("This profile is private.")).toBeNull();
  });

  it("shows nothing about budgets when none of it is shared", async () => {
    renderProfile({ username: "alice", joinedAt: 0 });
    expect(await screen.findByText("This profile is private.")).toBeTruthy();
    expect(screen.queryByText(/No-spend streak/)).toBeNull();
    expect(screen.queryByText(/Saved this month/)).toBeNull();
  });
});

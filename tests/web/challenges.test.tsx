// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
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

/** A tiny stand-in for the API: one hustle group, and it records what the create flow posts. */
function fakeServer() {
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
      if (url === "/api/groups") return reply([winter]);
      if (url === "/api/groups/g1" || url === "/api/groups/g2") return reply(winter);
      if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] });
      if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
      if (url.endsWith("/leaderboard")) return reply({ weeks: [], final: null });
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

describe("challenge type labels", () => {
  it("labels groups as Hustle challenges in the dashboard list", async () => {
    fakeServer();
    renderAt("/dashboard");
    const link = await screen.findByRole("link", { name: "Winter Hustle" });
    expect(link.closest("li")?.textContent).toContain("Hustle challenge");
  });

  it("labels the group page header", async () => {
    fakeServer();
    renderAt("/groups/g1");
    const heading = await screen.findByRole("heading", { level: 1, name: /Winter Hustle/ });
    expect(heading.parentElement?.textContent).toContain("Hustle challenge");
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";
import { DEFAULT_PRIVACY } from "../../shared/privacy";
import type { Me } from "../../shared/types";
import { App } from "../../web/src/App";
import { AuthProvider } from "../../web/src/auth";
import { tabFor } from "../../web/src/components/AppNav";

const me: Me = {
  userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false,
  privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: { ...DEFAULT_APPEARANCE, reduceMotion: true }, onboarding: { status: "done", nextStep: null },
};

function renderAt(path: string, social = { friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/me") return reply(me);
      if (url === "/api/me/social") return reply(social);
      if (url === "/api/me/onboarding") return reply({ error: "Not found" }, 404);
      if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
      if (url === "/api/me/spending/setup") return reply({ subcategories: [], essentials: {}, rules: [] });
      if (url.startsWith("/api/me/spending/entries")) return reply({ entries: [], checkIns: [] });
      return reply([]);
    }),
  );
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("tabFor", () => {
  it("lights the tab a page lives under", () => {
    expect(tabFor("/dashboard", "alice")).toBe("home");
    expect(tabFor("/groups/g1", "alice")).toBe("challenges");
    expect(tabFor("/spending", "alice")).toBe("budget");
    expect(tabFor("/messages/bob", "alice")).toBe("me");
    expect(tabFor("/u/alice", "alice")).toBe("me");
    expect(tabFor("/u/bob", "alice")).toBeNull();
  });
});

describe("the signed-in navigation", () => {
  it("has Home, Challenges, Log, Budget and Me, and nothing else", async () => {
    renderAt("/dashboard");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual(["Home", "Challenges", "Budget", "Me"]);
    expect(within(nav).getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(within(nav).getByRole("button", { name: /^Log/ }));
    expect(await screen.findByRole("dialog", { name: "Log" })).toBeTruthy();
  });

  it("keeps Me lit on pages under it and counts what's waiting for you", async () => {
    const bob = { userId: "u2", username: "bob", displayName: "" };
    renderAt("/friends", { friends: [], incoming: [bob], outgoing: [], blocked: [], groupInvites: [] } as never);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const meTab = within(nav).getByRole("link", { name: /^Me/ });
    expect(meTab.getAttribute("aria-current")).toBe("page");
    expect(await within(meTab).findByText("1")).toBeTruthy();
  });

  it("puts Friends, Messages, Settings and Sign out on the Me page", async () => {
    renderAt("/me");
    for (const name of [/^Your profile/, /^Friends/, /^Messages/, /^Settings/]) expect(await screen.findByRole("link", { name })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });
});

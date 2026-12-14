// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";
import { DEFAULT_PRIVACY, EVERYONE, type PrivacySettings } from "../../shared/privacy";
import type { Me } from "../../shared/types";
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

/** Renders Settings against a fake API; returns the privacy each save sent. */
function renderSettings(privacy: PrivacySettings = DEFAULT_PRIVACY) {
  const saved: PrivacySettings[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url === "/api/me" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { privacy: PrivacySettings };
        saved.push(body.privacy);
        return reply({ ...me, privacy: body.privacy });
      }
      if (url === "/api/me") return reply({ ...me, privacy });
      return reply([]);
    }),
  );
  render(
    <MemoryRouter initialEntries={["/settings?section=privacy"]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
  return saved;
}

const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

describe("privacy settings", () => {
  it("chooses each item's audiences: group members, friends, public profile", async () => {
    const saved = renderSettings();
    await screen.findByRole("heading", { name: "Settings" });
    expect(box("Bio: friends").checked).toBe(false);
    fireEvent.click(box("Bio: friends"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.showBio).toEqual({ members: false, friends: true, public: false });
  });

  it("public includes friends and group members, so those can't be unticked on their own", async () => {
    renderSettings({ ...DEFAULT_PRIVACY, showBio: EVERYONE });
    await screen.findByRole("heading", { name: "Settings" });
    expect(box("Bio: public profile").checked).toBe(true);
    expect(box("Bio: friends").checked).toBe(true);
    expect(box("Bio: friends").disabled).toBe(true);
    expect(box("Bio: group members").disabled).toBe(true);
    fireEvent.click(box("Bio: public profile"));
    expect(box("Bio: friends").disabled).toBe(false);
  });

  it("lists the budget items, and says what members of a budget challenge always see", async () => {
    renderSettings();
    await screen.findByRole("heading", { name: "Settings" });
    const budget = screen.getByRole("table", { name: "Budget" });
    expect(budget).toBeTruthy();
    expect(box("Spending totals per category: group members").checked).toBe(true);
    expect(box("Spending totals per category: friends").checked).toBe(false);
    for (const item of ["Budget challenge standings", "No-spend streak", "Savings rate"]) {
      expect(box(`${item}: group members`).checked).toBe(false);
    }
    expect(screen.getByText(/always see your budget, % used and \$ spent/i)).toBeTruthy();
  });
});

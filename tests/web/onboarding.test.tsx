// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";
import { EMPTY_HUSTLE_PROFILE, ONBOARDING_STEPS, nextStep, suggestHustles, type OnboardingStep } from "../../shared/onboarding";
import { DEFAULT_PRIVACY } from "../../shared/privacy";
import type { Me, OnboardingView } from "../../shared/types";
import { App } from "../../web/src/App";
import { AuthProvider } from "../../web/src/auth";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A tiny stand-in for the API: enough of /me and /me/onboarding to drive the screens. */
function fakeServer(status: Me["onboarding"]["status"] = "new") {
  const progress = { completed: [] as OnboardingStep[], skipped: [] as OnboardingStep[] };
  let finished = status === "done";
  const calls: string[] = [];
  const view = (): OnboardingView => ({
    status: finished ? "done" : progress.completed.length + progress.skipped.length ? "in-progress" : status,
    nextStep: finished ? null : nextStep(progress),
    progress,
    profile: EMPTY_HUSTLE_PROFILE,
    appearance: DEFAULT_APPEARANCE,
    privacy: DEFAULT_PRIVACY,
    emailOptIn: false,
    suggestions: suggestHustles(EMPTY_HUSTLE_PROFILE),
  });
  const me = (): Me => ({
    userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false,
    privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: DEFAULT_APPEARANCE,
    onboarding: { status: view().status, nextStep: view().nextStep },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const reply = (body: unknown) => new Response(JSON.stringify(body));
      const method = init?.method ?? "GET";
      if (url.startsWith("/api/me/onboarding")) calls.push(`${method} ${url}${init?.body ? ` ${init.body}` : ""}`);
      if (url === "/api/me") return reply(me());
      if (url === "/api/me/onboarding/finish") {
        finished = true;
        return reply(view());
      }
      const m = /^\/api\/me\/onboarding\/(\w+)(\/skip)?$/.exec(url);
      if (m) {
        (m[2] ? progress.skipped : progress.completed).push(m[1] as OnboardingStep);
        return reply(view());
      }
      if (url === "/api/me/onboarding") return reply(view());
      if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] });
      if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
      return reply([]);
    }),
  );
  return { calls };
}

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );

describe("onboarding screens", () => {
  it("sends brand-new accounts from the dashboard to the first step, and saves an answer", async () => {
    const { calls } = fakeServer("new");
    renderAt("/dashboard");
    expect(await screen.findByRole("heading", { name: /what brings you/i })).toBeTruthy();
    const next = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Test a business idea"));
    fireEvent.click(next);
    expect(await screen.findByRole("heading", { name: /what are you good at/i })).toBeTruthy();
    expect(calls).toContain('PUT /api/me/onboarding/motivation {"motivation":"test-idea"}');
  });

  it("picks skills as toggle chips and lets you skip a step", async () => {
    const { calls } = fakeServer("in-progress");
    renderAt("/welcome");
    await screen.findByRole("heading", { name: /what brings you/i });
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    await screen.findByRole("heading", { name: /what are you good at/i });
    const writing = screen.getByRole("button", { name: "Writing" });
    fireEvent.click(writing);
    expect(screen.getByRole("button", { name: "✓ Writing" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("heading", { name: /what would you like to try/i });
    expect(calls).toContain("POST /api/me/onboarding/motivation/skip {}");
    expect(calls).toContain('PUT /api/me/onboarding/skills {"skills":["writing"],"customSkills":[]}');
  });

  it("'Skip setup' ends the flow and lands on the done screen", async () => {
    fakeServer("new");
    renderAt("/welcome");
    await screen.findByRole("heading", { name: /what brings you/i });
    fireEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(await screen.findByRole("heading", { name: /all set, @alice/i })).toBeTruthy();
  });

  it("starts privacy on Private, the most protective choice", async () => {
    fakeServer("in-progress");
    renderAt("/welcome");
    await screen.findByRole("heading", { name: /what brings you/i });
    for (let i = 0; i < ONBOARDING_STEPS.indexOf("privacy"); i++) {
      fireEvent.click(screen.getByRole("button", { name: "Skip" }));
      await waitFor(() => expect(screen.getByText(new RegExp(`--step ${i + 2}/6`))).toBeTruthy());
    }
    expect((screen.getByRole("radio", { name: /^Private/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("older accounts get a dismissible personalize card instead of the flow", async () => {
    fakeServer("legacy");
    renderAt("/dashboard");
    expect(await screen.findByRole("heading", { name: "Personalize WeBudgeting" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("heading", { name: "Personalize WeBudgeting" })).toBeNull();
    expect(localStorage.getItem("wb-personalize-dismissed:u1")).toBe("1");
  });
});

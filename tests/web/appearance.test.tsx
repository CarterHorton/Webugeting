// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";
import { DEFAULT_PRIVACY } from "../../shared/privacy";
import type { Me } from "../../shared/types";
import { App } from "../../web/src/App";
import { AuthProvider } from "../../web/src/auth";
import { applyAppearance, savedAppearance } from "../../web/src/lib/appearance";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("appearance", () => {
  it("puts the signed-in account's look on the page and remembers it on this device", async () => {
    const me: Me = {
      userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false,
      privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user",
      appearance: { theme: "light", accent: "purple", density: "compact", reduceMotion: true },
      onboarding: { status: "done", nextStep: null },
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url === "/api/me" ? me : { updatedAt: null, windowDays: 30, top: [] }))));
    render(<MemoryRouter><AuthProvider><App /></AuthProvider></MemoryRouter>);
    const root = document.documentElement;
    await waitFor(() => expect(root.dataset.theme).toBe("light"));
    expect([root.dataset.accent, root.dataset.density, root.dataset.motion]).toEqual(["purple", "compact", "reduce"]);
    expect(savedAppearance()).toEqual(me.appearance);
  });

  it("ignores a broken or tampered saved value", () => {
    localStorage.setItem("wb-appearance", JSON.stringify({ theme: "neon" }));
    expect(savedAppearance()).toEqual(DEFAULT_APPEARANCE);
    applyAppearance({ ...DEFAULT_APPEARANCE, reduceMotion: false }, false);
    expect(document.documentElement.dataset.motion).toBeUndefined();
  });

  it("goes back to the default look and forgets the saved one on sign-out", async () => {
    const me: Me = {
      userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false,
      privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user",
      appearance: { theme: "light", accent: "purple", density: "compact", reduceMotion: true },
      onboarding: { status: "done", nextStep: null },
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url === "/api/me" ? me : { updatedAt: null, windowDays: 30, top: [] }))));
    render(<MemoryRouter><AuthProvider><App /></AuthProvider></MemoryRouter>);
    const root = document.documentElement;
    await waitFor(() => expect(root.dataset.accent).toBe("purple"));
    // Sign out lives under the Me tab.
    fireEvent.click(await screen.findByRole("link", { name: "Me" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(root.dataset.accent).toBe(DEFAULT_APPEARANCE.accent));
    expect([root.dataset.theme, root.dataset.density, root.dataset.motion]).toEqual([DEFAULT_APPEARANCE.theme, DEFAULT_APPEARANCE.density, undefined]);
    expect(localStorage.getItem("wb-appearance")).toBeNull();
  });

  it("drops a saved look when the visit turns out to be signed out", async () => {
    applyAppearance({ theme: "light", accent: "pink", density: "compact", reduceMotion: false });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url === "/api/me" ? new Response(JSON.stringify({ error: "Not signed in" }), { status: 401 }) : new Response(JSON.stringify({ updatedAt: null, windowDays: 30, top: [] })))));
    render(<MemoryRouter><AuthProvider><App /></AuthProvider></MemoryRouter>);
    await waitFor(() => expect(document.documentElement.dataset.accent).toBe(DEFAULT_APPEARANCE.accent));
    expect(localStorage.getItem("wb-appearance")).toBeNull();
  });
});

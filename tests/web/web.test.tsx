// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { GroupDetail } from "../../shared/types";
import { EntryForm } from "../../web/src/pages/Dashboard";
import { afterEach, describe, expect, it } from "vitest";
import { CategoryBars } from "../../web/src/components/CategoryBars";
import { PasswordChecklist } from "../../web/src/components/PasswordChecklist";
import { liveWeekStandings, localToday, percentOf } from "../../web/src/lib/stats";
import { hideBlocked, relationTo } from "../../web/src/lib/social";
import { safeNext } from "../../web/src/pages/Login";
import { readResetLink } from "../../web/src/pages/ResetPassword";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import type { Me } from "../../shared/types";
import { AuthProvider } from "../../web/src/auth";
import { DeleteAccount } from "../../web/src/pages/Settings";
import { App } from "../../web/src/App";
import { DEFAULT_PRIVACY } from "../../shared/privacy";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";

afterEach(cleanup);

describe("client-side stats", () => {
  const members = [
    { userId: "u1", username: "alice", role: "owner" as const, joinedAt: 0 },
    { userId: "u2", username: "bob", role: "member" as const, joinedAt: 0 },
  ];

  it("ranks only the current week for the live board", () => {
    const entries = [
      { id: "1", userId: "u1", username: "alice", amountCents: 900, categoryId: "other", date: "2026-12-05", createdAt: 0 },
      { id: "2", userId: "u2", username: "bob", amountCents: 100, categoryId: "other", date: "2026-12-07", createdAt: 0 },
    ];
    const rows = liveWeekStandings(entries, members, "2026-12-08");
    expect(rows.map((r) => [r.username, r.totalCents])).toEqual([["bob", 100], ["alice", 0]]);
  });

  it("scores the live board by profit when the group tracks expenses", () => {
    const entries = [
      { id: "1", userId: "u1", username: "alice", amountCents: 900, expenseCents: 800, categoryId: "other", date: "2026-12-07", createdAt: 0 },
      { id: "2", userId: "u2", username: "bob", amountCents: 500, categoryId: "other", date: "2026-12-07", createdAt: 0 },
    ];
    expect(liveWeekStandings(entries, members, "2026-12-08")[0]?.username).toBe("alice");
    expect(liveWeekStandings(entries, members, "2026-12-08", "profit").map((r) => [r.username, r.totalCents])).toEqual([["bob", 500], ["alice", 100]]);
  });

  it("formats the local date and percentages", () => {
    expect(localToday(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(1, 0)).toBe(0);
  });
});

describe("safeNext", () => {
  it("only allows in-app paths", () => {
    expect(safeNext("/groups/abc")).toBe("/groups/abc");
    expect(safeNext("//evil.example")).toBe("/dashboard");
    expect(safeNext("https://evil.example")).toBe("/dashboard");
    expect(safeNext(null)).toBe("/dashboard");
  });
});

describe("CategoryBars", () => {
  it("prints every value as text, with labels and shares", () => {
    render(<CategoryBars data={[{ categoryId: "delivery", totalCents: 7500 }, { categoryId: "food", totalCents: 2500 }]} />);
    expect(screen.getByText("Delivery & Rideshare")).toBeTruthy();
    expect(screen.getByText(/\$75\.00/)).toBeTruthy();
    expect(screen.getByText("75%")).toBeTruthy();
  });

  it("can hide amounts but keep shares (privacy)", () => {
    render(<CategoryBars data={[{ categoryId: "food", totalCents: 2500 }]} showAmounts={false} />);
    expect(screen.queryByText(/\$25\.00/)).toBeNull();
    expect(screen.getByText("100%")).toBeTruthy();
  });

  it("shows an empty state", () => {
    render(<CategoryBars data={[]} />);
    expect(screen.getByText(/No earnings/)).toBeTruthy();
  });
});

describe("PasswordChecklist", () => {
  it("marks met rules", () => {
    const { container } = render(<PasswordChecklist password="abcdefghijkL" username="" email="" />);
    expect(container.querySelectorAll("li.met")).toHaveLength(3);
  });
});

describe("EntryForm expenses", () => {
  const group = (trackExpenses: boolean): GroupDetail => ({
    id: "g1", name: "G", description: "", status: "active", startDate: "2026-12-01", endDate: "2026-12-29",
    memberCount: 1, trackExpenses, ownerId: "u1", members: [], customCategories: [],
  } as unknown as GroupDetail);

  it("only asks for expenses when a selected group tracks them", () => {
    const { unmount } = render(<EntryForm groups={[group(false)]} onSaved={() => {}} />);
    expect(screen.queryByLabelText(/^Spent/)).toBeNull();
    unmount();
    render(<EntryForm groups={[group(true)]} onSaved={() => {}} />);
    expect(screen.getByLabelText(/^Spent/)).toBeTruthy();
  });

  it("lets a supplies-only day ($0 earned, some spent) pass browser validation", () => {
    render(<EntryForm groups={[group(true)]} onSaved={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^Spent/), { target: { value: "15" } });
    const form = screen.getByRole("button", { name: "Log it" }).closest("form")!;
    expect(form.checkValidity()).toBe(true);
  });
});

describe("relationTo", () => {
  const p = (username: string) => ({ userId: `id-${username}`, username, at: 0 });
  const social = { friends: [p("fran")], incoming: [p("ivy")], outgoing: [p("otto")], blocked: [p("bea"), p("fran")], groupInvites: [] };

  it("names how someone relates to you, with blocks winning", () => {
    expect(relationTo(social, "ivy")).toBe("incoming");
    expect(relationTo(social, "otto")).toBe("outgoing");
    expect(relationTo(social, "bea")).toBe("blocked");
    expect(relationTo(social, "fran")).toBe("blocked");
    expect(relationTo(social, "nobody")).toBe("none");
    expect(relationTo(null, "ivy")).toBe("none");
  });
});

describe("hideBlocked", () => {
  it("drops blocked people's messages and counts them", () => {
    const msgs = [{ userId: "a" }, { userId: "b" }, { userId: "a" }];
    expect(hideBlocked(msgs, new Set(["a"]))).toEqual({ visible: [{ userId: "b" }], hidden: 2 });
    expect(hideBlocked(msgs, new Set()).hidden).toBe(0);
  });
});

describe("readResetLink", () => {
  it("reads the user id and token from the link's fragment", () => {
    expect(readResetLink("#u=abc123&t=tok-en_1")).toEqual({ userId: "abc123", token: "tok-en_1" });
    expect(readResetLink("#u=abc123")).toBeNull();
    expect(readResetLink("")).toBeNull();
  });
});

describe("DeleteAccount", () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderFor(over: Partial<Me>) {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Please sign in" }), { status: 401 })));
    const me = { username: "alice", hasPassword: true, ...over } as Me;
    render(
      <MemoryRouter>
        <AuthProvider>
          <DeleteAccount me={me} />
        </AuthProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /delete my account/i }));
    return screen.getByRole("button", { name: /permanently delete/i });
  }

  it("stays disabled until the username is typed, and asks for the password", () => {
    const submit = renderFor({});
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/to confirm/i), { target: { value: "@Alice" } });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
  });

  it("doesn't ask Google-only accounts for a password", () => {
    renderFor({ hasPassword: false });
    expect(screen.queryByLabelText("Password")).toBeNull();
  });
});

describe("deleting the account in the app", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lands on the home page with a notice, not the sign-in page", async () => {
    const me: Me = { userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false, privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: DEFAULT_APPEARANCE, onboarding: { status: "done", nextStep: null } };
    let deleted = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (url === "/api/me" && init?.method === "DELETE") return (deleted = true), reply({ ok: true });
        if (url === "/api/me") return deleted ? reply({ error: "Please sign in" }, 401) : reply(me);
        if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
        return reply([]);
      }),
    );
    render(
      <MemoryRouter initialEntries={["/settings?section=delete"]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /delete my account/i }));
    fireEvent.change(screen.getByLabelText(/to confirm/i), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: /permanently delete/i }));
    expect(await screen.findByText("Your account has been deleted.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
  });
});

describe("a session ended elsewhere", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("signs this screen out as soon as any request gets a 401", async () => {
    const me: Me = { userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false, privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: DEFAULT_APPEARANCE, onboarding: { status: "done", nextStep: null } };
    let revoked = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (revoked) return reply({ error: "Please sign in" }, 401);
        if (url === "/api/me") return reply(me);
        if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
        return reply([]);
      }),
    );
    render(
      <MemoryRouter initialEntries={["/settings"]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Settings" });
    revoked = true; // e.g. the password was reset on another device
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
  });
});

describe("log out of all devices", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("ends every session and goes to the sign-in page", async () => {
    const me: Me = { userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false, privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: DEFAULT_APPEARANCE, onboarding: { status: "done", nextStep: null } };
    const calls: string[] = [];
    let out = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (url === "/api/auth/logout-everywhere") return (out = true), reply({ ok: true });
        if (url === "/api/me") return out ? reply({ error: "Please sign in" }, 401) : reply(me);
        return reply([]);
      }),
    );
    render(
      <MemoryRouter initialEntries={["/settings?section=devices"]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Log out of all devices" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
    expect(calls).toContain("POST /api/auth/logout-everywhere");
  });
});

describe("Admin dashboard", () => {
  afterEach(() => vi.unstubAllGlobals());

  const base: Me = { userId: "s1", username: "mod", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false, privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "moderator", appearance: DEFAULT_APPEARANCE, onboarding: { status: "done", nextStep: null } };
  const target = {
    user: { userId: "u2", username: "frank", email: null, role: "user", suspended: null, joinedAt: 0, hasPassword: true, hasGoogle: false, groupCount: 1, friendCount: 1, conversations: [{ userId: "u3", username: "grace", lastAt: 0 }] },
    can: { suspend: true, delete: false, reviewDms: true, grant: [] },
  };

  function renderAt(path: string, me: Me) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
        if (url === "/api/me") return reply(me);
        if (url.startsWith("/api/admin/users?")) return reply([{ userId: "u2", username: "frank", role: "user" }]);
        if (url === "/api/admin/users/u2") return reply(target);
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

  it("regular users get no Admin link, only the one-time owner setup", async () => {
    renderAt("/admin", { ...base, role: "user" });
    expect(await screen.findByRole("button", { name: "Become owner" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Admin" })).toBeNull();
  });

  it("the Me tab links to Admin for staff only", async () => {
    renderAt("/me", base);
    expect(await screen.findByRole("link", { name: /^Admin/ })).toBeTruthy();
    cleanup();
    renderAt("/me", { ...base, role: "user" });
    await screen.findByRole("link", { name: /^Settings/ });
    expect(screen.queryByRole("link", { name: /^Admin/ })).toBeNull();
  });

  it("moderators see only what they may do, and must give a reason to read messages", async () => {
    renderAt("/admin?tab=users&user=u2", base);
    expect(await screen.findByRole("heading", { name: /@frank/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Suspend…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete account…" })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull(); // no roles to grant
    expect(screen.queryByRole("tab", { name: "Audit log" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Review…" }));
    const open = screen.getByRole("button", { name: "Open conversation" }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/why are you reviewing/i), { target: { value: "Reported for harassment" } });
    expect(open.disabled).toBe(false);
  });
});

describe("the homepage", () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderHome(me: Me | null, top: { categoryId: string; totalCents: number }[] = []) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (url === "/api/me") return me ? reply(me) : reply({ error: "Please sign in" }, 401);
        if (url === "/api/global/top-categories") return reply({ updatedAt: top.length ? 1 : null, windowDays: 30, top });
        if (url === "/api/me/onboarding") return reply({ error: "nope" }, 404);
        if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] });
        return reply([]);
      }),
    );
    render(
      <MemoryRouter initialEntries={["/"]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
  }

  it("shows signed-out visitors the public page, with sign up and log in going to the real routes", async () => {
    renderHome(null);
    expect(await screen.findByRole("heading", { level: 1, name: "Challenge your friends to a battle of entrepreneurial spirit." })).toBeTruthy();
    const signUps = screen.getAllByRole("link", { name: "Sign up" });
    expect(signUps).toHaveLength(2);
    for (const a of signUps) expect(a.getAttribute("href")).toBe("/register");
    expect(screen.getByRole("link", { name: "Log in" }).getAttribute("href")).toBe("/login");
    expect(screen.getByRole("figure", { name: /example group/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Already in? Log in" }).getAttribute("href")).toBe("/login");
    for (const h of ["Every group gets its own board", "The name", "How it works", "What it can do", "Saving money alone is boring. Racing your friends isn't.", "Somebody's winning this week. Might as well be you."]) {
      expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    }
  });

  it("leaves out the top hustles until the Worker publishes them", async () => {
    renderHome(null);
    expect(await screen.findByRole("heading", { level: 1, name: /entrepreneurial spirit/ })).toBeTruthy();
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith("/api/global/top-categories", expect.anything()));
    expect(screen.queryByRole("heading", { name: "Top-earning hustles this month" })).toBeNull();
    expect(screen.queryByRole("link", { name: /top-earning hustles/ })).toBeNull();
  });

  it("shows the published top hustles, with the hero link pointing at them", async () => {
    renderHome(null, [{ categoryId: "delivery", totalCents: 12345 }]);
    expect(await screen.findByRole("heading", { name: "Top-earning hustles this month" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "See the top-earning hustles this month." }).getAttribute("href")).toBe("#top-hustles");
    expect(screen.getByText("$123.45", { exact: false })).toBeTruthy();
  });

  it("sends signed-in people to their dashboard", async () => {
    const me: Me = { userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false, privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: DEFAULT_APPEARANCE, onboarding: { status: "done", nextStep: null } };
    renderHome(me);
    expect(await screen.findByRole("heading", { name: "Hey @alice" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: /entrepreneurial spirit/ })).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Top hustles" }));
    expect(await screen.findByRole("heading", { name: "Top 5 most profitable side hustles" })).toBeTruthy();
  });
});

describe("signing out", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goes to the homepage from a page that needs sign-in, not to the sign-in page", async () => {
    const me: Me = { userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false, privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: DEFAULT_APPEARANCE, onboarding: { status: "done", nextStep: null } };
    let signedIn = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (url === "/api/auth/logout") {
          signedIn = false;
          return reply({ ok: true });
        }
        if (url === "/api/me") return signedIn ? reply(me) : reply({ error: "Please sign in" }, 401);
        if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
        if (url === "/api/me/onboarding") return reply({ error: "nope" }, 404);
        if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] });
        return reply([]);
      }),
    );
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
    // Sign out lives under the Me tab.
    fireEvent.click(await screen.findByRole("link", { name: "Me" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { level: 1, name: /entrepreneurial spirit/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
  });
});

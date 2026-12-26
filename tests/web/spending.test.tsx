// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpendingEntry } from "../../shared/spending";
import { CategorySettings, CheckInButton, IncomeForm, MonthlyOverview, RecurringRules, SpendingForm } from "../../web/src/pages/Spending";
import type { RecurringRule } from "../../shared/recurring";
import { monthlyOverview } from "../../shared/overview";
import { MemoryRouter } from "react-router-dom";
import type { Me } from "../../shared/types";
import { DEFAULT_PRIVACY } from "../../shared/privacy";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";
import { AuthProvider } from "../../web/src/auth";
import { App } from "../../web/src/App";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const entry = (over: Partial<SpendingEntry>): SpendingEntry => ({
  id: "e1",
  amountCents: 100,
  date: "2026-12-10",
  categoryId: "other",
  note: "",
  shared: false,
  createdAt: 0,
  ...over,
});

describe("SpendingForm", () => {
  const recent = [
    entry({ id: "a", categoryId: "coffee", amountCents: 475, date: "2026-12-12", createdAt: 3 }),
    entry({ id: "b", categoryId: "groceries", amountCents: 8_000, date: "2026-12-11", createdAt: 2 }),
    entry({ id: "c", categoryId: "coffee", amountCents: 300, date: "2026-12-10", createdAt: 1 }),
  ];

  it("puts recently used categories first", () => {
    render(<SpendingForm recent={recent} subcategories={[]} onSaved={() => {}} />);
    const chips = within(screen.getByRole("group", { name: "Category" })).getAllByRole("button");
    expect(chips.slice(0, 3).map((b) => b.textContent)).toEqual(["Coffee & snacks", "Groceries", "Housing"]);
  });

  it("fills in the same amount as last time for the chosen category", () => {
    render(<SpendingForm recent={recent} subcategories={[]} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Groceries" }));
    fireEvent.click(screen.getByRole("button", { name: /Same as last time/ }));
    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toBe("80.00");
  });

  it("logs the entry as unshared unless 'share this' is ticked", async () => {
    const saved = entry({ id: "new", categoryId: "dining", amountCents: 1250 });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(saved), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const onSaved = vi.fn();
    render(<SpendingForm recent={[]} subcategories={[]} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "12.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Dining & takeout" }));
    fireEvent.click(screen.getByRole("button", { name: "Log spending" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/me/spending/entries");
    expect(JSON.parse(String(init.body))).toMatchObject({ amountCents: 1250, categoryId: "dining", shared: false });
  });
});

describe("SpendingForm for earlier days", () => {
  // Tuesday 2026-12-08, local noon: the week is Sunday 12-06 .. Saturday 12-12.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 8, 12));
  });
  afterEach(() => vi.useRealTimers());

  it("offers this week's days so far as one-tap choices", () => {
    render(<SpendingForm recent={[]} subcategories={[]} onSaved={() => {}} />);
    const days = within(screen.getByRole("group", { name: "Day" })).getAllByRole("button");
    expect(days.map((b) => b.textContent)).toEqual(["Sun 6", "Mon 7", "Today"]);
    expect(days.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
    fireEvent.click(days[0] as HTMLElement);
    expect((screen.getByLabelText("Date") as HTMLInputElement).value).toBe("2026-12-06");
    expect(screen.getByText("Counts in your budget challenges until this week becomes official Sunday at 09:00 UTC.")).toBeTruthy();
  });

  it("says when a day's week is already final in challenges", () => {
    render(<SpendingForm recent={[]} subcategories={[]} onSaved={() => {}} />);
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-04" } });
    expect(screen.getByText("That week is already final in challenges, so this counts in your own budget only.")).toBeTruthy();
  });

  it("keeps the chosen day for the next entry and names it in the confirmation", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Partial<SpendingEntry>;
      return new Response(JSON.stringify(entry({ ...body, id: "new" })), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<SpendingForm recent={[]} subcategories={[]} defaultDate="2026-12-07" onSaved={() => {}} />);
    expect(within(screen.getByRole("group", { name: "Day" })).getByRole("button", { name: "Mon 7" }).getAttribute("aria-pressed")).toBe("true");
    for (const amount of ["12.50", "4.00"]) {
      fireEvent.change(screen.getByLabelText("Amount"), { target: { value: amount } });
      fireEvent.click(screen.getByRole("button", { name: "Dining & takeout" }));
      fireEvent.click(screen.getByRole("button", { name: "Log spending" }));
      await screen.findByText(`Logged $${amount} on Dining & takeout for Mon, Dec 7.`);
    }
    const dates = fetchMock.mock.calls.map(([, init]) => (JSON.parse(String(init?.body)) as { date: string }).date);
    expect(dates).toEqual(["2026-12-07", "2026-12-07"]);
  });
});

describe("SpendingForm with budget challenges", () => {
  const groupSubs = [{ groupId: "g-budget-0001", groupName: "No-Takeout Month", sub: { id: "g-boba", label: "Boba", parentId: "coffee" as const } }];

  it("offers a challenge's subcategories under their category and sends the base category with it", async () => {
    const saved = entry({ id: "new", categoryId: "coffee", amountCents: 650 });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(saved), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const onSaved = vi.fn();
    render(<SpendingForm recent={[]} subcategories={[]} groupSubcategories={groupSubs} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("button", { name: "Dining & takeout" }));
    expect(screen.queryByLabelText(/Subcategory/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "6.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Coffee & snacks" }));
    fireEvent.change(screen.getByLabelText(/Subcategory/), { target: { value: "g:g-budget-0001:g-boba" } });
    expect(screen.getByRole("option", { name: "Boba (No-Takeout Month)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Log spending" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ amountCents: 650, categoryId: "coffee", groupSubcategory: { groupId: "g-budget-0001", id: "g-boba" } });
    expect(body.subcategoryId).toBeUndefined();
  });
});

describe("CheckInButton", () => {
  it("checks in today with one tap", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ date: "2026-12-14", createdAt: 1 }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(<CheckInButton today="2026-12-14" checkIns={[]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "No counted spending today" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([{ date: "2026-12-14", createdAt: 1 }]));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/me/check-ins");
    expect(JSON.parse(String(init.body))).toEqual({ date: "2026-12-14" });
  });

  it("shows today's check-in and lets you undo it", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(<CheckInButton today="2026-12-14" checkIns={[{ date: "2026-12-14", createdAt: 1 }]} onChange={onChange} />);
    expect(screen.queryByRole("button", { name: "No counted spending today" })).toBeNull();
    expect(screen.getByText(/Checked in/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([]));
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe("/api/me/check-ins/2026-12-14");
  });
});

describe("monthly overview (computed in the browser)", () => {
  const month = { startDate: "2026-12-01", endDate: "2027-01-01" };
  const spending = [
    entry({ id: "rent", categoryId: "housing", amountCents: 100_000, date: "2026-12-01" }),
    entry({ id: "gym", categoryId: "healthcare", amountCents: 3_000, date: "2026-12-03" }),
    entry({ id: "latte", categoryId: "coffee", amountCents: 500, date: "2026-12-02" }),
    entry({ id: "nov", categoryId: "coffee", amountCents: 9_999, date: "2026-11-30" }),
  ];
  const earnings = [
    { id: "h1", amountCents: 20_000, expenseCents: 1_500, categoryId: "delivery", date: "2026-12-05", note: "", shareNote: false, groupIds: [], createdAt: 0 },
    { id: "h0", amountCents: 7_000, categoryId: "delivery", date: "2026-11-05", note: "", shareNote: false, groupIds: [], createdAt: 0 },
  ];

  it("totals the month, splits essentials (with the private override) and shows hustle costs as Hustle", () => {
    const o = monthlyOverview({ spending, earnings, essentials: { healthcare: false }, month });
    expect(o).toMatchObject({ spentCents: 105_000, incomeCents: 20_000, essentialCents: 100_000, nonEssentialCents: 3_500, hustleCents: 1_500 });
    expect(o.categories).toEqual([
      { categoryId: "housing", totalCents: 100_000 },
      { categoryId: "healthcare", totalCents: 3_000 },
      { categoryId: "hustle", totalCents: 1_500 },
      { categoryId: "coffee", totalCents: 500 },
    ]);
  });

  it("renders spent vs income and labeled category bars", () => {
    render(<MonthlyOverview overview={monthlyOverview({ spending, earnings, essentials: {}, month })} />);
    expect(screen.getByText("$1,050.00")).toBeTruthy();
    expect(screen.getByText("$200.00")).toBeTruthy();
    expect(screen.getByText("Hustle")).toBeTruthy();
    expect(screen.getByText("Housing")).toBeTruthy();
  });
});

describe("CategorySettings", () => {
  it("adds a private subcategory under a base category", async () => {
    const created = { id: "p-gym", label: "Gym", parentId: "healthcare" };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(created), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(<CategorySettings setup={{ subcategories: [], essentials: {}, rules: [], monthlyBudgetCents: null }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("New subcategory"), { target: { value: "Gym" } });
    fireEvent.change(screen.getByLabelText("Under"), { target: { value: "healthcare" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ subcategories: [created], essentials: {}, rules: [], monthlyBudgetCents: null }));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ label: "Gym", parentId: "healthcare" });
  });

  it("lets you count an essential category as non-essential in your own views", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ healthcare: false }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(<CategorySettings setup={{ subcategories: [], essentials: {}, rules: [], monthlyBudgetCents: null }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Healthcare" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ subcategories: [], essentials: { healthcare: false }, rules: [], monthlyBudgetCents: null }));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/me/spending/essentials");
    expect(JSON.parse(String(init.body))).toEqual({ healthcare: false });
  });
});

describe("private income and savings rate", () => {
  const month = { startDate: "2026-12-01", endDate: "2027-01-01" };
  const base = { note: "", shareNote: false, groupIds: [], createdAt: 0, date: "2026-12-05" };

  it("counts job income and hustle earnings as income, and works out the savings rate", () => {
    const o = monthlyOverview({
      spending: [entry({ categoryId: "housing", amountCents: 150_000, date: "2026-12-01" })],
      earnings: [
        { ...base, id: "j", kind: "income", amountCents: 180_000, categoryId: "job-income" },
        { ...base, id: "h", amountCents: 20_000, categoryId: "delivery" },
      ],
      essentials: {},
      month,
    });
    expect(o.incomeCents).toBe(200_000);
    expect(o.jobIncomeCents).toBe(180_000);
    expect(o.savingsRate).toBe(0.25);
    render(<MonthlyOverview overview={o} />);
    expect(screen.getByText("25%")).toBeTruthy();
  });

  it("shows no savings rate without income", () => {
    const o = monthlyOverview({ spending: [entry({ amountCents: 500, date: "2026-12-02" })], earnings: [], essentials: {}, month });
    expect(o.savingsRate).toBeNull();
    render(<MonthlyOverview overview={o} />);
    expect(screen.getByText("No income logged this month")).toBeTruthy();
  });

  it("logs job income privately, never toward a challenge", async () => {
    const saved = { ...base, id: "j", kind: "income", amountCents: 250_000, categoryId: "job-income" };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ entry: saved, errors: [] }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const onSaved = vi.fn();
    render(<IncomeForm onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Income amount"), { target: { value: "2500" } });
    fireEvent.click(screen.getByRole("button", { name: "Log income" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/me/entries");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ kind: "income", amountCents: 250_000 });
    expect(body.groupIds).toBeUndefined();
  });
});

describe("the hustle dashboard", () => {
  it("leaves private job income out of hustle totals", async () => {
    const me: Me = { userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false, privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: DEFAULT_APPEARANCE, onboarding: { status: "done", nextStep: null } };
    const base = { note: "", shareNote: false, groupIds: [], createdAt: 0, date: "2026-12-05" };
    const entries = [
      { ...base, id: "h", amountCents: 1_234, categoryId: "delivery" },
      { ...base, id: "j", kind: "income", amountCents: 250_000, categoryId: "job-income" },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (url === "/api/me") return reply(me);
        if (url === "/api/me/entries") return reply(entries);
        if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
        if (url === "/api/me/onboarding") return reply({ error: "nope" }, 404);
        if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] });
        return reply([]);
      }),
    );
    render(
      <MemoryRouter initialEntries={["/dashboard?section=entries"]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Delivery & Rideshare", { selector: "td" })).toBeTruthy();
    expect(screen.queryByText(/2,500\.00/)).toBeNull();
    expect(screen.queryByText(/2,512\.34/)).toBeNull();
  });
});

describe("RecurringRules", () => {
  const rent: RecurringRule = {
    id: "rule-rent-001", amountCents: 120_000, categoryId: "housing", note: "Rent", shared: false,
    schedule: { every: "month", day: 1 }, startDate: "2026-12-14", createdAt: 1, doneThrough: "2026-12-14",
  };

  it("lists rules in plain words and removes them", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(<RecurringRules rules={[rent]} onChange={onChange} />);
    expect(screen.getByText(/\$1,200\.00 Housing, monthly on day 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Rent" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([]));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/me/spending/rules/rule-rent-001");
    expect(init.method).toBe("DELETE");
  });

  it("adds a weekly rule", async () => {
    const created = { ...rent, id: "rule-gym-0001", amountCents: 1_500, categoryId: "hobbies", note: "", schedule: { every: "week", weekday: 5 } };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(created), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(<RecurringRules rules={[]} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Repeating amount"), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "hobbies" } });
    fireEvent.change(screen.getByLabelText("Repeats"), { target: { value: "week" } });
    fireEvent.change(screen.getByLabelText("On"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Add repeating entry" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([created]));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ amountCents: 1_500, categoryId: "hobbies", schedule: { every: "week", weekday: 5 } });
  });
});

describe("the monthly budget", () => {
  const today = new Date(2026, 11, 16, 12);
  const me: Me = {
    userId: "u1", username: "alice", displayName: "", bio: "", emailOptIn: false, hasPassword: true, hasGoogle: false,
    privacy: DEFAULT_PRIVACY, joinedAt: 0, role: "user", appearance: { ...DEFAULT_APPEARANCE, reduceMotion: true }, onboarding: { status: "done", nextStep: null },
  };

  function server(budget: number | null) {
    const puts: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (url === "/api/me") return reply(me);
        if (url === "/api/me/spending/setup") return reply({ subcategories: [], essentials: {}, rules: [], monthlyBudgetCents: budget });
        if (url.startsWith("/api/me/spending/entries")) return reply({ entries: [entry({ id: "s1", amountCents: 60_000, date: "2026-12-03" })], checkIns: [] });
        if (url === "/api/me/spending/monthly-budget") {
          const body = JSON.parse(String(init?.body)) as { amountCents: number | null };
          puts.push(body);
          return reply(body);
        }
        if (url === "/api/me/social") return reply({ friends: [], incoming: [], outgoing: [], blocked: [], groupInvites: [] });
        if (url === "/api/me/onboarding") return reply({ error: "Not found" }, 404);
        if (url === "/api/global/top-categories") return reply({ updatedAt: null, windowDays: 30, top: [] });
        return reply([]);
      }),
    );
    return { puts };
  }

  function renderAt(path: string) {
    render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
  }

  afterEach(() => vi.useRealTimers());

  it("shows what's left this month on Home", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(today);
    server(120_000);
    renderAt("/dashboard");
    const card = await screen.findByRole("region", { name: "December budget" });
    expect(await within(card).findByText("$600.00")).toBeTruthy();
    expect(card.textContent).toContain("left of $1,200.00");
    expect(card.textContent).toContain("16 days left · on pace");
  });

  it("offers to set one on Home when there's none", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(today);
    server(null);
    renderAt("/dashboard");
    const card = await screen.findByRole("region", { name: "December budget" });
    expect((await within(card).findByRole("link", { name: "Set a monthly budget →" })).getAttribute("href")).toBe("/spending");
    expect(card.textContent).toContain("$600.00 spent in December");
  });

  it("is set and removed on the Budget page", async () => {
    const { puts } = server(null);
    renderAt("/spending");
    fireEvent.change(await screen.findByLabelText("Monthly budget"), { target: { value: "1200" } });
    fireEvent.click(screen.getByRole("button", { name: "Set budget" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(puts).toEqual([{ amountCents: 120_000 }, { amountCents: null }]));
  });
});

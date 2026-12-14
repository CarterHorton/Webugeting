// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpendingEntry } from "../../shared/spending";
import { CheckInButton, SpendingForm } from "../../web/src/pages/Spending";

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

// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import type { BudgetRow } from "../../shared/budget";
import { BudgetBar, BudgetBoard, localSeenStore, type SeenStore } from "../../web/src/components/BudgetBar";

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.motion;
});

function memoryStore(initial: Record<string, number> = {}): SeenStore {
  const m = new Map(Object.entries(initial));
  return { worst: (k) => m.get(k), record: (k, v) => void m.set(k, v) };
}

const bar = (container: HTMLElement) => container.querySelector(".budget-bar")!;
const overflow = (container: HTMLElement) => container.querySelector<HTMLElement>(".budget-bar-overflow");

describe("BudgetBar", () => {
  it("reads as text when over budget, not only by color", () => {
    render(<BudgetBar pctLeft={-20} rowKey="g:w:u1" seen={memoryStore()} reduceMotion={false} />);
    expect(screen.getByText("−20%")).toBeInTheDocument();
    expect(screen.getByText("over budget")).toBeInTheDocument();
  });

  it("shows % left and no overflow when under budget", () => {
    const { container } = render(<BudgetBar pctLeft={34} rowKey="g:w:u1" seen={memoryStore()} reduceMotion={false} />);
    expect(screen.getByText("34%")).toBeInTheDocument();
    expect(screen.queryByText("over budget")).toBeNull();
    expect(overflow(container)).toBeNull();
  });

  it("grows the overflow with how far over, capped at the reserved space", () => {
    const { container, rerender } = render(<BudgetBar pctLeft={-20} rowKey="a" seen={memoryStore()} reduceMotion />);
    expect(overflow(container)!.style.getPropertyValue("--overflow")).toBe("0.2");
    rerender(<BudgetBar pctLeft={-500} rowKey="a" seen={memoryStore()} reduceMotion />);
    expect(overflow(container)!.style.getPropertyValue("--overflow")).toBe("1");
  });

  it("animates the first time a row is seen over budget, then stays still", () => {
    const seen = memoryStore();
    const first = render(<BudgetBar pctLeft={-20} rowKey="g:w:u1" seen={seen} reduceMotion={false} />);
    expect(bar(first.container)).toHaveClass("animate");
    first.unmount();
    const again = render(<BudgetBar pctLeft={-20} rowKey="g:w:u1" seen={seen} reduceMotion={false} />);
    expect(bar(again.container)).not.toHaveClass("animate");
    expect(bar(again.container)).toHaveClass("over");
  });

  it("animates again only when the row gets worse", () => {
    const seen = memoryStore({ "g:w:u1": -20 });
    const { container, rerender } = render(<BudgetBar pctLeft={-10} rowKey="g:w:u1" seen={seen} reduceMotion={false} />);
    expect(bar(container)).not.toHaveClass("animate");
    rerender(<BudgetBar pctLeft={-35} rowKey="g:w:u1" seen={seen} reduceMotion={false} />);
    expect(bar(container)).toHaveClass("animate");
    expect(seen.worst("g:w:u1")).toBe(-35);
  });

  it("skips the animation with reduce motion, showing the broken final state", () => {
    const seen = memoryStore();
    const { container } = render(<BudgetBar pctLeft={-20} rowKey="g:w:u1" seen={seen} reduceMotion />);
    expect(bar(container)).not.toHaveClass("animate");
    expect(bar(container)).toHaveClass("over");
    expect(overflow(container)).not.toBeNull();
  });

  it("follows the account's reduce-motion Appearance setting by default", () => {
    document.documentElement.dataset.motion = "reduce";
    const { container } = render(<BudgetBar pctLeft={-20} rowKey="g:w:u1" seen={memoryStore()} />);
    expect(bar(container)).not.toHaveClass("animate");
  });

  it("remembers the worst value seen on this device", () => {
    localSeenStore().record("g:w:u1", -20);
    expect(localSeenStore().worst("g:w:u1")).toBe(-20);
    expect(localSeenStore().worst("other")).toBeUndefined();
    localStorage.setItem("wb-budget-seen", "not json");
    expect(localSeenStore().worst("g:w:u1")).toBeUndefined();
  });
});

describe("BudgetBoard", () => {
  const rows: BudgetRow[] = [
    { rank: 1, userId: "u1", username: "alice", budgetCents: 7000, spentCents: 3500, pctLeft: 50, daysLogged: 7, noSpendDays: 2 },
    { rank: 2, userId: "u2", username: "bob", budgetCents: 7000, spentCents: 8400, pctLeft: -20, daysLogged: 5, noSpendDays: 0 },
  ];

  it("lists rank, name, bar, spent / budget, days logged and no-spend days", () => {
    render(<MemoryRouter><BudgetBoard rows={rows} caption="This week" rowKeyPrefix="g1:2026-12-06" seen={memoryStore()} reduceMotion /></MemoryRouter>);
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Rank", "Member", "% left", "Spent / budget", "Days logged", "No-spend days"]);
    const bob = screen.getByRole("row", { name: /bob/ });
    expect(bob).toHaveTextContent("$84.00 / $70.00");
    expect(bob).toHaveTextContent("over budget");
    expect(screen.getByRole("row", { name: /alice/ })).toHaveTextContent("50%");
  });
});

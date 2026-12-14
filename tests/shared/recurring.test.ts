import { describe, expect, it } from "vitest";
import { dueDates, validateRecurringInput } from "../../shared/recurring";

describe("recurring schedules", () => {
  it("monthly on a day, clamped to short months", () => {
    expect(dueDates({ every: "month", day: 1 }, "2026-12-14", "2027-03-01")).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"]);
    expect(dueDates({ every: "month", day: 31 }, "2027-01-01", "2027-04-30")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("weekly on a weekday (0 = Sunday)", () => {
    expect(dueDates({ every: "week", weekday: 5 }, "2026-12-14", "2026-12-31")).toEqual(["2026-12-18", "2026-12-25"]);
  });

  it("includes both ends of the range and is empty when it is backwards", () => {
    expect(dueDates({ every: "month", day: 14 }, "2026-12-14", "2026-12-14")).toEqual(["2026-12-14"]);
    expect(dueDates({ every: "month", day: 14 }, "2026-12-15", "2026-12-14")).toEqual([]);
  });
});

describe("validateRecurringInput", () => {
  const today = "2026-12-14";

  it("accepts a rule like a spending entry plus a schedule, starting today by default", () => {
    expect(validateRecurringInput({ amountCents: 120_000, categoryId: "housing", schedule: { every: "month", day: 1 }, note: "Rent" }, today, [])).toEqual({
      ok: true,
      value: { amountCents: 120_000, categoryId: "housing", note: "Rent", shared: false, schedule: { every: "month", day: 1 }, startDate: today },
    });
  });

  it("refuses bad schedules, past starts and unknown categories", () => {
    const ok = { amountCents: 100, categoryId: "subscriptions" };
    expect(validateRecurringInput({ ...ok, schedule: { every: "month", day: 32 } }, today, []).ok).toBe(false);
    expect(validateRecurringInput({ ...ok, schedule: { every: "week", weekday: 7 } }, today, []).ok).toBe(false);
    expect(validateRecurringInput({ ...ok, schedule: { every: "year" } }, today, []).ok).toBe(false);
    expect(validateRecurringInput({ ...ok, schedule: { every: "week", weekday: 1 }, startDate: "2026-12-01" }, today, []).ok).toBe(false);
    expect(validateRecurringInput({ ...ok, categoryId: "boba", schedule: { every: "week", weekday: 1 } }, today, []).ok).toBe(false);
  });
});

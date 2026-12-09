import { describe, expect, it } from "vitest";
import {
  computeGroupEndDate,
  isEntryDateLocked,
  isValidIsoDate,
  lastPublishInstant,
  latestPublishableWeek,
  publishTimeForWeek,
  validateEntryDate,
  weekIdForDate,
} from "../../shared/time";

const at = (iso: string) => Date.parse(iso);

describe("week boundaries", () => {
  // 2026-12-06 is a Sunday.
  it("maps every day of a Sun..Sat week to the Sunday", () => {
    for (const d of ["2026-12-06", "2026-12-08", "2026-12-12"]) expect(weekIdForDate(d)).toBe("2026-12-06");
    expect(weekIdForDate("2026-12-13")).toBe("2026-12-13");
  });

  it("publishes a week the following Sunday at 09:00 UTC", () => {
    expect(publishTimeForWeek("2026-12-06")).toBe(at("2026-12-13T09:00:00Z"));
  });

  it("finds the last publish instant", () => {
    expect(lastPublishInstant(at("2026-12-13T08:59:59Z"))).toBe(at("2026-12-06T09:00:00Z"));
    expect(lastPublishInstant(at("2026-12-13T09:00:00Z"))).toBe(at("2026-12-13T09:00:00Z"));
    expect(lastPublishInstant(at("2026-12-16T12:00:00Z"))).toBe(at("2026-12-13T09:00:00Z"));
  });

  it("knows which week is publishable", () => {
    expect(latestPublishableWeek(at("2026-12-13T09:00:00Z"))).toBe("2026-12-06");
    expect(latestPublishableWeek(at("2026-12-13T08:00:00Z"))).toBe("2026-11-29");
  });

  it("locks entries once their week is published", () => {
    expect(isEntryDateLocked("2026-12-12", at("2026-12-13T08:59:00Z"))).toBe(false);
    expect(isEntryDateLocked("2026-12-12", at("2026-12-13T09:00:00Z"))).toBe(true);
    expect(isEntryDateLocked("2026-12-13", at("2026-12-13T09:00:00Z"))).toBe(false);
  });
});

describe("iso dates", () => {
  it("rejects impossible dates", () => {
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    expect(isValidIsoDate("2026-2-3")).toBe(false);
    expect(isValidIsoDate("2028-02-29")).toBe(true);
  });
});

describe("computeGroupEndDate", () => {
  it("supports days, weeks and months", () => {
    expect(computeGroupEndDate("2026-12-08", { amount: 3, unit: "weeks" })).toEqual({ ok: true, value: "2026-12-29" });
    expect(computeGroupEndDate("2026-12-08", { amount: 12, unit: "months" })).toEqual({ ok: true, value: "2027-12-08" });
    expect(computeGroupEndDate("2026-12-08", { amount: 10, unit: "days" })).toEqual({ ok: true, value: "2026-12-18" });
  });

  it("clamps month math to the end of shorter months", () => {
    expect(computeGroupEndDate("2027-01-31", { amount: 1, unit: "months" })).toEqual({ ok: true, value: "2027-02-28" });
  });

  it("enforces minimum and maximum lengths", () => {
    expect(computeGroupEndDate("2026-12-08", { amount: 6, unit: "days" }).ok).toBe(false);
    expect(computeGroupEndDate("2026-12-08", { amount: 25, unit: "months" }).ok).toBe(false);
    expect(computeGroupEndDate("2026-12-08", { amount: 24, unit: "months" }).ok).toBe(true);
    expect(computeGroupEndDate("2026-12-08", { amount: 0, unit: "weeks" }).ok).toBe(false);
    expect(computeGroupEndDate("2026-12-08", { amount: 1.5, unit: "weeks" }).ok).toBe(false);
  });
});

describe("validateEntryDate", () => {
  const now = at("2026-12-08T15:00:00Z");
  const window = { startDate: "2026-12-01", endDate: "2026-12-29" };

  it("allows today and one day ahead (time zones east of UTC)", () => {
    expect(validateEntryDate("2026-12-08", now, window).ok).toBe(true);
    expect(validateEntryDate("2026-12-09", now, window).ok).toBe(true);
    expect(validateEntryDate("2026-12-10", now, window).ok).toBe(false);
  });

  it("rejects dates in an already published week", () => {
    expect(validateEntryDate("2026-12-05", now).ok).toBe(false);
    expect(validateEntryDate("2026-12-06", now).ok).toBe(true);
  });

  it("rejects dates outside the challenge window", () => {
    const early = { startDate: "2026-12-07", endDate: "2026-12-29" };
    expect(validateEntryDate("2026-12-06", now, early).ok).toBe(false);
    const ended = { startDate: "2026-11-01", endDate: "2026-12-08" };
    expect(validateEntryDate("2026-12-08", now, ended).ok).toBe(false);
  });
});

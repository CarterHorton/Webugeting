import { describe, expect, it } from "vitest";
import { globalCategoryId, validateCustomCategory } from "../../shared/categories";
import { DEFAULT_PRIVACY, sanitizePrivacy, toPublicProfile, type FullProfile } from "../../shared/privacy";
import { slidingWindow, validateChatText, validateEntryInput, validateGroupInput } from "../../shared/validation";

const now = Date.parse("2026-12-08T15:00:00Z");

describe("validateEntryInput", () => {
  const good = { amountCents: 2500, categoryId: "freelance", date: "2026-12-08", note: " mowed 3 lawns " };

  it("accepts a valid entry, trims the note, shares note by default", () => {
    expect(validateEntryInput(good, now)).toEqual({
      ok: true,
      value: { amountCents: 2500, expenseCents: 0, categoryId: "freelance", date: "2026-12-08", note: "mowed 3 lawns", shareNote: true },
    });
  });

  it("rejects unknown categories unless the group defines them", () => {
    const custom = [{ id: "c-snow-shoveling", label: "Snow shoveling", custom: true }];
    expect(validateEntryInput({ ...good, categoryId: "c-snow-shoveling" }, now).ok).toBe(false);
    expect(validateEntryInput({ ...good, categoryId: "c-snow-shoveling" }, now, { customCategories: custom }).ok).toBe(true);
  });

  it("rejects long notes and bad amounts", () => {
    expect(validateEntryInput({ ...good, note: "x".repeat(501) }, now).ok).toBe(false);
    expect(validateEntryInput({ ...good, amountCents: -1 }, now).ok).toBe(false);
    expect(validateEntryInput(null, now).ok).toBe(false);
  });
});

describe("validateGroupInput", () => {
  it("computes the end date from a duration", () => {
    const r = validateGroupInput({ name: "Winter Hustle", startDate: "2026-12-08", duration: { amount: 3, unit: "weeks" } }, "2026-12-08");
    expect(r).toEqual({ ok: true, value: { type: "hustle", name: "Winter Hustle", description: "", startDate: "2026-12-08", endDate: "2026-12-29", trackExpenses: false } });
  });

  it("makes a hustle challenge unless told otherwise, and refuses unknown types", () => {
    const base = { name: "Winter Hustle", startDate: "2026-12-08", duration: { amount: 3, unit: "weeks" } };
    expect(validateGroupInput({ ...base, type: "hustle" }, "2026-12-08")).toMatchObject({ ok: true, value: { type: "hustle" } });
    expect(validateGroupInput({ ...base, type: "poker" }, "2026-12-08")).toEqual({ ok: false, error: "Choose a challenge type" });
    expect(validateGroupInput({ ...base, type: 1 }, "2026-12-08").ok).toBe(false);
  });

  it("does not create budget challenges yet", () => {
    const base = { name: "No-Takeout Month", startDate: "2026-12-08", duration: { amount: 4, unit: "weeks" } };
    expect(validateGroupInput({ ...base, type: "budget" }, "2026-12-08")).toEqual({ ok: false, error: "Budget challenges are coming soon" });
  });

  it("accepts a start date of 'today' for users whose local date is behind UTC", () => {
    // 8pm Dec 7 in Chicago is already Dec 8 in UTC; the browser sends its local date.
    const r = validateGroupInput({ name: "Evening Group", startDate: "2026-12-07", duration: { amount: 3, unit: "weeks" } }, "2026-12-08");
    expect(r.ok).toBe(true);
    expect(validateGroupInput({ name: "Too Early", startDate: "2026-12-06", duration: { amount: 3, unit: "weeks" } }, "2026-12-08").ok).toBe(false);
  });

  it("rejects starts in the past and missing durations", () => {
    expect(validateGroupInput({ name: "abc", startDate: "2026-12-01", duration: { amount: 3, unit: "weeks" } }, "2026-12-08").ok).toBe(false);
    expect(validateGroupInput({ name: "abc" }, "2026-12-08").ok).toBe(false);
    expect(validateGroupInput({ name: "ab", duration: { amount: 3, unit: "weeks" } }, "2026-12-08").ok).toBe(false);
  });
});

describe("custom categories", () => {
  it("validates names and prevents duplicates of defaults or customs", () => {
    const r = validateCustomCategory("Snow  Shoveling", []);
    expect(r).toEqual({ ok: true, value: { id: "c-snow-shoveling", label: "Snow Shoveling", custom: true } });
    expect(validateCustomCategory("other", []).ok).toBe(false);
    expect(validateCustomCategory("snow shoveling", [{ id: "c-snow-shoveling", label: "Snow Shoveling", custom: true }]).ok).toBe(false);
    expect(validateCustomCategory("<script>", []).ok).toBe(false);
  });

  it("buckets custom categories as other in global stats", () => {
    expect(globalCategoryId("c-snow-shoveling")).toBe("other");
    expect(globalCategoryId("delivery")).toBe("delivery");
  });
});

describe("privacy", () => {
  const full: FullProfile = {
    username: "alice",
    displayName: "Alice A",
    bio: "Flipping furniture",
    totalCents: 12345,
    categories: [{ categoryId: "reselling", totalCents: 12345 }],
    groups: [{ id: "g1", name: "Winter Hustle" }],
    recentNotes: [{ date: "2026-12-08", categoryId: "reselling", note: "sold a dresser", amountCents: 12345 }],
    skills: ["Writing"],
    joinedAt: 1,
  };

  it("shares nothing but the username by default", () => {
    expect(toPublicProfile(full, DEFAULT_PRIVACY)).toEqual({ username: "alice", joinedAt: 1 });
  });

  it("hides amounts on notes unless totals are public", () => {
    const p = toPublicProfile(full, { ...DEFAULT_PRIVACY, showRecentNotes: true });
    expect(p.recentNotes).toEqual([{ date: "2026-12-08", categoryId: "reselling", note: "sold a dresser" }]);
    expect(p.totalCents).toBeUndefined();
  });

  it("shows skills only when that switch is on", () => {
    expect(toPublicProfile(full, { ...DEFAULT_PRIVACY, showBio: true }).skills).toBeUndefined();
    expect(toPublicProfile(full, { ...DEFAULT_PRIVACY, showSkills: true }).skills).toEqual(["Writing"]);
  });

  it("sanitizes untrusted settings", () => {
    expect(sanitizePrivacy({ showBio: true, showTotalEarnings: "yes", evil: true })).toEqual({ ...DEFAULT_PRIVACY, showBio: true });
  });
});

describe("chat + rate limit", () => {
  it("validates chat text", () => {
    expect(validateChatText("  hi  ")).toEqual({ ok: true, value: "hi" });
    expect(validateChatText("   ").ok).toBe(false);
    expect(validateChatText("x".repeat(2001)).ok).toBe(false);
  });

  it("allows up to the limit within the window", () => {
    let h: number[] = [];
    for (let i = 0; i < 3; i++) {
      const r = slidingWindow(h, 1000 + i, 3, 10_000);
      expect(r.allowed).toBe(true);
      h = r.history;
    }
    expect(slidingWindow(h, 1005, 3, 10_000).allowed).toBe(false);
    expect(slidingWindow(h, 11_001, 3, 10_000).allowed).toBe(true);
  });
});

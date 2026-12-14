import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRIVACY,
  EVERYONE,
  NOBODY,
  sanitizePrivacy,
  toPublicProfile,
  type FullProfile,
  type Viewer,
} from "../../shared/privacy";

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

const stranger: Viewer = { blocked: false, friend: false, member: false };
const friend: Viewer = { blocked: false, friend: true, member: false };
const member: Viewer = { blocked: false, friend: false, member: true };
const blocked: Viewer = { blocked: true, friend: false, member: true };

describe("privacy audiences", () => {
  it("shares nothing but the username by default, with anyone", () => {
    for (const v of [stranger, friend, member]) expect(toPublicProfile(full, DEFAULT_PRIVACY, v)).toEqual({ username: "alice", joinedAt: 1 });
  });

  it("reads settings saved before audiences existed: on means everyone, off means nobody", () => {
    const s = sanitizePrivacy({ showBio: true, showSkills: false, showTotalEarnings: "yes", evil: true });
    expect(s.showBio).toEqual(EVERYONE);
    expect(s.showSkills).toEqual(NOBODY);
    expect(s.showTotalEarnings).toEqual(NOBODY);
    expect(s).not.toHaveProperty("evil");
  });

  it("public includes friends and members", () => {
    expect(sanitizePrivacy({ showBio: { public: true } }).showBio).toEqual({ members: true, friends: true, public: true });
    expect(sanitizePrivacy({ showBio: { friends: true, public: "no" } }).showBio).toEqual({ members: false, friends: true, public: false });
  });

  it("shows a friends-only item to friends and nobody else", () => {
    const s = { ...DEFAULT_PRIVACY, showBio: { members: false, friends: true, public: false } };
    expect(toPublicProfile(full, s, friend).bio).toBe("Flipping furniture");
    expect(toPublicProfile(full, s, member).bio).toBeUndefined();
    expect(toPublicProfile(full, s, stranger).bio).toBeUndefined();
  });

  it("shows a members-only item to people who share a challenge", () => {
    const s = { ...DEFAULT_PRIVACY, showSkills: { members: true, friends: false, public: false } };
    expect(toPublicProfile(full, s, member).skills).toEqual(["Writing"]);
    expect(toPublicProfile(full, s, friend).skills).toBeUndefined();
  });

  it("shows nothing but the username to someone the user blocked, even public items", () => {
    const all = sanitizePrivacy(Object.fromEntries(Object.keys(DEFAULT_PRIVACY).map((k) => [k, true])));
    expect(toPublicProfile(full, all, blocked)).toEqual({ username: "alice", joinedAt: 1 });
  });

  it("hides amounts on notes from anyone who can't see total earnings", () => {
    const s = { ...DEFAULT_PRIVACY, showRecentNotes: EVERYONE, showTotalEarnings: { members: false, friends: true, public: false } };
    expect(toPublicProfile(full, s, friend).recentNotes?.[0]?.amountCents).toBe(12345);
    expect(toPublicProfile(full, s, stranger).recentNotes).toEqual([{ date: "2026-12-08", categoryId: "reselling", note: "sold a dresser" }]);
  });

  it("budget items are private by default, except spending category totals for your budget challenges", () => {
    expect(DEFAULT_PRIVACY.showBudgetStandings).toEqual(NOBODY);
    expect(DEFAULT_PRIVACY.showNoSpendStreak).toEqual(NOBODY);
    expect(DEFAULT_PRIVACY.showSavingsRate).toEqual(NOBODY);
    expect(DEFAULT_PRIVACY.showSpendingTotals).toEqual({ members: true, friends: false, public: false });
    // Settings saved before the budget items existed get the same defaults.
    expect(sanitizePrivacy({ showBio: true }).showSpendingTotals).toEqual({ members: true, friends: false, public: false });
    expect(sanitizePrivacy({ showSpendingTotals: { members: false } }).showSpendingTotals).toEqual(NOBODY);
  });
});

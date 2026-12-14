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

describe("budget items on a profile", () => {
  const withBudget: FullProfile = {
    ...full,
    standings: [{ groupId: "g-b", name: "No-Takeout Fortnight", rank: 2, memberCount: 5, pctLeft: 34.2, weekEnd: "2026-12-12", final: false }],
    spendingTotals: [{ categoryId: "dining", totalCents: 4_200 }],
    noSpendStreak: 3,
    savingsRate: 0.25,
  };
  const field = { showBudgetStandings: "standings", showNoSpendStreak: "noSpendStreak", showSavingsRate: "savingsRate", showSpendingTotals: "spendingTotals" } as const;
  const only = (a: "members" | "friends" | "public") => (a === "public" ? EVERYONE : { ...NOBODY, [a]: true });
  const viewers = { member, friend, stranger, blocked };

  const cases = Object.entries(field).flatMap(([item, key]) =>
    (["members", "friends", "public"] as const).flatMap((audience) =>
      (Object.keys(viewers) as (keyof typeof viewers)[]).map((who) => {
        // Spending totals' group-members audience is the split inside budget challenges, not the profile.
        const membersSee = audience === "members" && item !== "showSpendingTotals";
        const sees = who !== "blocked" && (audience === "public" || (who === "friend" && audience === "friends") || (who === "member" && membersSee));
        return { item, key, audience, who, sees };
      }),
    ),
  );

  it.each(cases)("$item for $audience: $who sees it: $sees", ({ item, key, audience, who, sees }) => {
    const s = { ...DEFAULT_PRIVACY, showSpendingTotals: NOBODY, [item]: only(audience) };
    const p = toPublicProfile(withBudget, s, viewers[who]);
    expect(p[key]).toEqual(sees ? withBudget[key] : undefined);
  });

  it("is private from everyone by default", () => {
    for (const v of Object.values(viewers)) expect(toPublicProfile(withBudget, DEFAULT_PRIVACY, v)).toEqual({ username: "alice", joinedAt: 1 });
  });

  it("leaves out a savings rate there is no income for", () => {
    const p = toPublicProfile({ ...withBudget, savingsRate: null }, { ...DEFAULT_PRIVACY, showSavingsRate: EVERYONE }, stranger);
    expect(p).not.toHaveProperty("savingsRate");
  });
});

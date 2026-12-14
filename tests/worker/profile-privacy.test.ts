import { beforeEach, describe, expect, it } from "vitest";
import { acceptFriendRequest, blockUser, sendFriendRequest } from "../../worker/src/services/friend-flows";
import { UserService } from "../../worker/src/services/user-service";
import { makeStore } from "./helpers";

const now = Date.parse("2026-12-14T12:00:00Z");
const alice = { userId: "u-alice", username: "alice" };
const fran = { userId: "u-fran", username: "fran" }; // Alice's friend
const mo = { userId: "u-mo", username: "mo" }; // in a challenge with Alice
const sam = { userId: "u-sam", username: "sam" }; // a stranger
const bo = { userId: "u-bo", username: "bo" }; // blocked by Alice, though in her challenge

async function newUser(p: { userId: string; username: string }) {
  const u = new UserService((await makeStore(p.userId)).store);
  await u.create({ ...p, email: `${p.username}@example.com`, passwordHash: "h", googleLinked: false, emailOptIn: false, now: 1 });
  return u;
}

describe("profiles by audience", () => {
  let a: UserService;
  /** Who's looking: their id and the challenges they are in (the Worker reads these from their own object). */
  const as = (p: { userId: string }, groupIds: string[] = []) => ({ userId: p.userId, groupIds });

  beforeEach(async () => {
    a = await newUser(alice);
    const f = await newUser(fran);
    const b = await newUser(bo);
    await a.addGroup({ id: "g-winter", name: "Winter Hustle", type: "hustle" });
    await sendFriendRequest(fran, f.social, alice, a.social, now);
    await acceptFriendRequest(alice, a.social, fran.userId, f.social, now);
    await blockUser(alice, a.social, bo, b.social, now);
    await a.updateProfile({ bio: "Flipping furniture" });
  });

  it("shows a friends-only bio to friends, not to members or strangers", async () => {
    await a.updateProfile({ privacy: { showBio: { friends: true } } });
    expect((await a.getPublicProfile(as(fran))).bio).toBe("Flipping furniture");
    expect((await a.getPublicProfile(as(mo, ["g-winter"]))).bio).toBeUndefined();
    expect((await a.getPublicProfile(as(sam, ["g-other"]))).bio).toBeUndefined();
    expect((await a.getPublicProfile()).bio).toBeUndefined(); // signed out
  });

  it("shows a members-only bio to people in one of her challenges", async () => {
    await a.updateProfile({ privacy: { showBio: { members: true } } });
    expect((await a.getPublicProfile(as(mo, ["g-other", "g-winter"]))).bio).toBe("Flipping furniture");
    expect((await a.getPublicProfile(as(fran))).bio).toBeUndefined();
  });

  it("never shows anything to someone she blocked", async () => {
    await a.updateProfile({ privacy: { showBio: true, showDisplayName: true, showGroups: true } });
    expect(await a.getPublicProfile(as(bo, ["g-winter"]))).toEqual({ username: "alice", joinedAt: 1 });
  });

  it("shows the owner her public view, as a preview", async () => {
    await a.updateProfile({ privacy: { showBio: { friends: true, members: true } } });
    expect((await a.getPublicProfile(as(alice, ["g-winter"]))).bio).toBeUndefined();
  });
});

describe("budget items on a profile", () => {
  const noon = (date: string) => Date.parse(`${date}T12:00:00Z`);
  const standings = [{ groupId: "g-b", name: "No-Takeout Fortnight", rank: 2, memberCount: 5, pctLeft: 34.2, weekEnd: "2026-12-12", final: false }];
  let a: UserService;

  beforeEach(async () => {
    a = await newUser(alice);
    let n = 0;
    const spend = (date: string, raw: Record<string, unknown>) => a.spending.addEntry({ note: "", date, ...raw }, `spend-${String(++n).padStart(4, "0")}`, noon(date));
    await a.spending.addSubcategory({ label: "Gymnastics", parentId: "hobbies" });
    await spend("2026-11-28", { amountCents: 999, categoryId: "dining" }); // last month
    await spend("2026-12-02", { amountCents: 1_200, categoryId: "dining", note: "date night" });
    await spend("2026-12-05", { amountCents: 8_000, categoryId: "groceries", note: "weekly shop" });
    await spend("2026-12-10", { amountCents: 450, categoryId: "coffee" });
    await spend("2026-12-11", { amountCents: 2_000, categoryId: "hobbies", subcategoryId: "p-gymnastics" });
    for (const d of ["2026-12-12", "2026-12-13", "2026-12-14"]) await a.spending.checkIn(d, noon(d));
    await a.addEntry({ id: "hustle-0001", amountCents: 20_000, categoryId: "delivery", date: "2026-12-03", note: "tips", shareNote: false, groupIds: [], createdAt: 1 });
    await a.addEntry({ id: "income-0001", kind: "income", amountCents: 30_000, categoryId: "job-income", date: "2026-12-01", note: "paycheck", shareNote: false, groupIds: [], createdAt: 1 });
  });

  it("computes this month's items for the audiences that may see them", async () => {
    await a.updateProfile({
      privacy: { showBudgetStandings: true, showSpendingTotals: { friends: true }, showNoSpendStreak: true, showSavingsRate: true },
    });
    const p = await a.getPublicProfile(undefined, now, standings);
    expect(p.standings).toEqual(standings);
    expect(p.noSpendStreak).toBe(3);
    // Income $200 hustle + $300 job; spent $12 + $80 + $4.50 + $20 = $116.50 => 76.7% saved.
    expect(p.savingsRate).toBeCloseTo(0.767, 3);
    expect(p.spendingTotals).toBeUndefined(); // friends only
  });

  it("shows non-essential totals per base category, and never essentials, income, notes or personal subcategory names", async () => {
    const f = await newUser(fran);
    await sendFriendRequest(fran, f.social, alice, a.social, now);
    await acceptFriendRequest(alice, a.social, fran.userId, f.social, now);
    await a.updateProfile({
      privacy: { showBudgetStandings: true, showSpendingTotals: true, showNoSpendStreak: true, showSavingsRate: true, showCategoryBreakdown: true, showTotalEarnings: true },
    });
    const p = await a.getPublicProfile({ userId: fran.userId, groupIds: [] }, now, standings);
    expect(p.spendingTotals).toEqual([
      { categoryId: "hobbies", totalCents: 2_000 },
      { categoryId: "dining", totalCents: 1_200 },
      { categoryId: "coffee", totalCents: 450 },
    ]);
    const seen = JSON.stringify(p);
    for (const word of ["groceries", "8000", "weekly shop", "date night", "Gymnastics", "p-gymnastics", "30000", "job-income", "paycheck"]) {
      expect(seen).not.toContain(word);
    }
  });
});

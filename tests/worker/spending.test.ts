import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { INCOME_CATEGORY_ID } from "../../shared/income";
import { GroupService } from "../../worker/src/services/group-service";
import { SpendingService } from "../../worker/src/services/spending-service";
import { UserService } from "../../worker/src/services/user-service";
import { makeStore, type MemoryStorage } from "./helpers";

const now = Date.parse("2026-12-14T12:00:00Z"); // Monday; the week of Dec 6-12 is published
const december = { startDate: "2026-12-01", endDate: "2027-01-01" };

async function expectAppError(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === status);
}

describe("spending ledger", () => {
  let s: SpendingService;
  let raw: MemoryStorage;
  beforeEach(async () => {
    const m = await makeStore("spend");
    raw = m.raw;
    s = new SpendingService(m.store);
  });
  const entriesIn = async (range: { startDate: string; endDate: string }) => (await s.ledger(range)).entries;

  it("logs, lists by date range and deletes entries", async () => {
    await s.addEntry({ amountCents: 450, date: "2026-12-14", categoryId: "coffee", note: "latte" }, "e-coffee-0001", now);
    await s.addEntry({ amountCents: 120_000, date: "2026-12-13", categoryId: "housing" }, "e-rent-00001", now);
    const listed = await entriesIn(december);
    expect(listed.map((e) => [e.id, e.amountCents, e.categoryId])).toEqual([
      ["e-coffee-0001", 450, "coffee"],
      ["e-rent-00001", 120_000, "housing"],
    ]);
    expect(await entriesIn({ startDate: "2026-11-01", endDate: "2026-12-01" })).toEqual([]);

    await s.deleteEntry("2026-12-14", "e-coffee-0001", now);
    expect((await entriesIn(december)).map((e) => e.id)).toEqual(["e-rent-00001"]);
    await expectAppError(s.deleteEntry("2026-12-14", "e-coffee-0001", now), 404);
  });

  it("refuses bad input and changes to a published week", async () => {
    await expectAppError(s.addEntry({ amountCents: 450, date: "2026-12-12", categoryId: "coffee" }, "e-late-00001", now), 400);
    await s.addEntry({ amountCents: 450, date: "2026-12-13", categoryId: "coffee" }, "e-sunday-001", now);
    const nextWeek = Date.parse("2026-12-20T09:00:00Z");
    await expectAppError(s.deleteEntry("2026-12-13", "e-sunday-001", nextWeek), 400);
  });

  it("keeps amounts, categories and notes out of storage key names", async () => {
    await s.addSubcategory({ label: "Gym", parentId: "healthcare" });
    await s.addEntry({ amountCents: 4321, date: "2026-12-14", categoryId: "healthcare", subcategoryId: "p-gym", note: "secret" }, "e-000000001", now);
    const keys = [...raw.data.keys()].join(" ");
    for (const word of ["4321", "healthcare", "gym", "secret"]) expect(keys.toLowerCase()).not.toContain(word);
  });

  it("manages private subcategories and the essential override", async () => {
    await s.addSubcategory({ label: "Gym", parentId: "healthcare" });
    await expectAppError(s.addSubcategory({ label: "gym", parentId: "hobbies" }), 400);
    expect((await s.setup()).subcategories).toEqual([{ id: "p-gym", label: "Gym", parentId: "healthcare" }]);
    await s.removeSubcategory("p-gym");
    expect((await s.setup()).subcategories).toEqual([]);

    await s.setEssentials({ healthcare: false });
    expect((await s.setup()).essentials).toEqual({ healthcare: false });
    await expectAppError(s.setEssentials({ boba: true }), 400);
  });

  it("takes one check-in per day, under the same date rules and lock", async () => {
    await s.checkIn("2026-12-14", now);
    await s.checkIn("2026-12-14", now + 1000);
    await s.checkIn("2026-12-13", now);
    expect((await s.ledger(december)).checkIns.map((c) => c.date)).toEqual(["2026-12-13", "2026-12-14"]);

    await expectAppError(s.checkIn("2026-12-12", now), 400); // published week
    await expectAppError(s.checkIn("2026-12-16", now), 400); // too far ahead
    await expectAppError(s.checkIn("nope", now), 400);

    await s.removeCheckIn("2026-12-14", now);
    expect((await s.ledger(december)).checkIns.map((c) => c.date)).toEqual(["2026-12-13"]);
    await expectAppError(s.removeCheckIn("2026-12-13", Date.parse("2026-12-20T09:00:00Z")), 400);
  });
});

describe("job / other income stays private", () => {
  const job = { id: "income-00001", kind: "income" as const, amountCents: 250_000, categoryId: INCOME_CATEGORY_ID, date: "2026-12-14", note: "paycheck", shareNote: false, groupIds: [], createdAt: now };

  it("never reaches the public profile", async () => {
    const u = new UserService((await makeStore("u")).store);
    await u.create({ userId: "u1", username: "alice", email: "a@example.com", passwordHash: "h", googleLinked: false, emailOptIn: false, now });
    await u.updateProfile({ privacy: { showTotalEarnings: true, showCategoryBreakdown: true, showRecentNotes: true } });
    await u.addEntry({ id: "hustle-00001", amountCents: 500, categoryId: "delivery", date: "2026-12-14", note: "tips", shareNote: true, groupIds: [], createdAt: now });
    await u.addEntry(job);
    const p = await u.getPublicProfile();
    expect(p.totalCents).toBe(500);
    expect(p.categories).toEqual([{ categoryId: "delivery", totalCents: 500 }]);
    expect(p.recentNotes?.map((n) => n.note)).toEqual(["tips"]);
  });

  it("is refused by a group even if someone tries to share it", async () => {
    const g = new GroupService((await makeStore("g")).store);
    const owner = { userId: "u1", username: "alice" };
    await g.create({ id: "g1", name: "Winter", description: "", startDate: "2026-12-13", endDate: "2027-01-10", inviteCode: "invite-code-1", owner, now });
    await expectAppError(g.addEntry(owner, job, now), 400);
  });
});

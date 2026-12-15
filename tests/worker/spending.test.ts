import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { INCOME_CATEGORY_ID } from "../../shared/income";
import { spendingByDay } from "../../shared/spending";
import { runDaily } from "../../worker/src/cron";
import { GroupService } from "../../worker/src/services/group-service";
import { RegistryService } from "../../worker/src/services/registry-service";
import { SpendingService } from "../../worker/src/services/spending-service";
import { UserService } from "../../worker/src/services/user-service";
import { makeStore, type MemoryStorage } from "./helpers";

const now = Date.parse("2026-12-14T12:00:00Z"); // Monday; the week of Dec 6-12 is published
const december = { startDate: "2026-12-01", endDate: "2027-01-01" };

async function expectAppError(p: Promise<unknown>, status: number, message?: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === status && (!message || e.message === message));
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

  it("takes and removes entries up to 90 days back, published weeks included", async () => {
    await s.addEntry({ amountCents: 450, date: "2026-12-12", categoryId: "coffee" }, "e-late-00001", now);
    await s.addEntry({ amountCents: 450, date: "2026-09-15", categoryId: "coffee" }, "e-old-000001", now);
    await expectAppError(s.addEntry({ amountCents: 450, date: "2026-09-14", categoryId: "coffee" }, "e-older-0001", now), 400);
    const nextWeek = Date.parse("2026-12-20T09:00:00Z");
    expect((await s.deleteEntry("2026-12-12", "e-late-00001", nextWeek)).id).toBe("e-late-00001");
    await expectAppError(s.deleteEntry("2026-09-15", "e-old-000001", nextWeek), 400, "Entries older than 90 days can't be changed");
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

  it("keeps a private monthly budget, encrypted, and clears it", async () => {
    expect((await s.setup()).monthlyBudgetCents).toBeNull();
    expect(await s.setMonthlyBudget({ amountCents: 120_000 })).toBe(120_000);
    expect((await s.setup()).monthlyBudgetCents).toBe(120_000);
    // Stored encrypted: the plaintext amount appears in no key and no value.
    expect(raw.data.has("monthbudget")).toBe(true);
    expect(raw.data.get("monthbudget")).not.toBe(120_000);
    expect(JSON.stringify([...raw.data.entries()])).not.toContain("120000");
    await expectAppError(s.setMonthlyBudget({ amountCents: 0 }), 400);
    expect(await s.setMonthlyBudget({ amountCents: null })).toBeNull();
    expect((await s.setup()).monthlyBudgetCents).toBeNull();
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
    await g.create({ id: "g1", name: "Winter", description: "", startDate: "2026-12-13", endDate: "2027-01-10", inviteCode: "invite-code-1", type: "hustle", owner, now });
    await expectAppError(g.addEntry(owner, job, now), 400);
  });
});

describe("recurring spending", () => {
  let s: SpendingService;
  beforeEach(async () => {
    s = new SpendingService((await makeStore("recur")).store);
  });
  const rent = { amountCents: 120_000, categoryId: "housing", note: "Rent", schedule: { every: "month", day: 1 } };
  const dec31 = Date.parse("2026-12-31T09:00:00Z");
  const jan1 = Date.parse("2027-01-01T09:00:00Z");
  const winter = { startDate: "2026-12-01", endDate: "2027-04-01" };

  it("creates due entries marked with their rule, once, catching up after missed runs", async () => {
    const rule = await s.addRule(rent, "rule-rent-001", now);
    expect(rule).toMatchObject({ id: "rule-rent-001", startDate: "2026-12-14", schedule: { every: "month", day: 1 } });
    expect(await s.runRecurring(dec31)).toEqual({ created: 0, rules: 1, dates: [] });

    // The cron missed January 1st to March 2nd entirely.
    expect(await s.runRecurring(Date.parse("2027-03-02T09:00:00Z"))).toEqual({ created: 3, rules: 1, dates: ["2027-01-01", "2027-02-01", "2027-03-01"] });
    expect(await s.runRecurring(Date.parse("2027-03-02T09:00:00Z"))).toEqual({ created: 0, rules: 1, dates: [] });
    const { entries } = await s.ledger(winter);
    expect(entries.map((e) => [e.date, e.amountCents, e.categoryId, e.recurringRuleId])).toEqual([
      ["2027-03-01", 120_000, "housing", "rule-rent-001"],
      ["2027-02-01", 120_000, "housing", "rule-rent-001"],
      ["2027-01-01", 120_000, "housing", "rule-rent-001"],
    ]);
  });

  it("creates today's entry right away when the rule is due today", async () => {
    await s.addRule({ ...rent, schedule: { every: "month", day: 14 } }, "rule-today-01", now);
    expect((await s.ledger(winter)).entries.map((e) => e.date)).toEqual(["2026-12-14"]);
  });

  it("never makes a day logged, but still counts as spending", async () => {
    await s.addRule({ amountCents: 1_599, categoryId: "subscriptions", schedule: { every: "month", day: 1 } }, "rule-subs-001", now);
    await s.runRecurring(jan1);
    const [day] = spendingByDay(await s.ledger(winter), ["subscriptions"], { startDate: "2027-01-01", endDate: "2027-01-02" });
    expect(day).toEqual({ date: "2027-01-01", countingCents: 1_599, logged: false, checkedIn: false, noSpend: false });
  });

  it("doesn't bring back an entry the user deleted, and stops when the rule is removed", async () => {
    await s.addRule(rent, "rule-rent-001", now);
    await s.runRecurring(jan1);
    await s.deleteEntry("2027-01-01", "rule-rent-001-2027-01-01", jan1);
    await s.runRecurring(jan1 + 3_600_000);
    expect((await s.ledger(winter)).entries).toEqual([]);

    await s.removeRule("rule-rent-001");
    expect((await s.setup()).rules).toEqual([]);
    expect(await s.runRecurring(Date.parse("2027-02-01T09:00:00Z"))).toEqual({ created: 0, rules: 0, dates: [] });
  });

  it("validates rules", async () => {
    await expectAppError(s.addRule({ ...rent, schedule: { every: "month", day: 0 } }, "rule-bad-0001", now), 400);
    await expectAppError(s.removeRule("rule-missing1"), 404);
  });
});

describe("the daily job's recurring index", () => {
  it("lists the users with repeating entries", async () => {
    const r = new RegistryService((await makeStore("reg")).store);
    await r.addRecurringUser("u1");
    await r.addRecurringUser("u2");
    await r.addRecurringUser("u1");
    await r.removeRecurringUser("u2");
    expect(await r.listRecurringUsers()).toEqual(["u1"]);
  });

  it("creates due entries for every listed user, drops users with no rules left, and isolates failures", async () => {
    const forgotten: string[] = [];
    const synced: [string, string[]][] = [];
    const report = await runDaily(
      {
        publishGlobal: async () => {},
        listActiveGroups: async () => [],
        tickGroup: async () => ({ name: "", published: null, budgetPublished: null, memberIds: [], done: false }),
        retireGroup: async () => {},
        getNotificationEmail: async () => null,
        sendEmail: async () => {},
        groupUrl: () => "",
        listRecurringUsers: async () => ["u1", "u2", "u3"],
        runRecurring: async (userId) => {
          if (userId === "u3") throw new Error("boom");
          return userId === "u1" ? { created: 2, rules: 1, dates: ["2026-12-13", "2026-12-14"] } : { created: 0, rules: 0, dates: [] };
        },
        forgetRecurringUser: async (userId) => void forgotten.push(userId),
        syncSpending: async (userId, dates) => void synced.push([userId, dates]),
      },
      now,
    );
    expect(report.recurringCreated).toBe(2);
    expect(forgotten).toEqual(["u2"]);
    // New entries reach the user's budget challenges before any week is published.
    expect(synced).toEqual([["u1", ["2026-12-13", "2026-12-14"]]]);
    expect(report.errors).toHaveLength(1);
  });
});

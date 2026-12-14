import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { SpendingService } from "../../worker/src/services/spending-service";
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

  it("logs, lists by date range and deletes entries", async () => {
    await s.addEntry({ amountCents: 450, date: "2026-12-14", categoryId: "coffee", note: "latte" }, "e-coffee-0001", now);
    await s.addEntry({ amountCents: 120_000, date: "2026-12-13", categoryId: "housing" }, "e-rent-00001", now);
    const listed = await s.listEntries(december);
    expect(listed.map((e) => [e.id, e.amountCents, e.categoryId])).toEqual([
      ["e-coffee-0001", 450, "coffee"],
      ["e-rent-00001", 120_000, "housing"],
    ]);
    expect(await s.listEntries({ startDate: "2026-11-01", endDate: "2026-12-01" })).toEqual([]);

    await s.deleteEntry("2026-12-14", "e-coffee-0001", now);
    expect((await s.listEntries(december)).map((e) => e.id)).toEqual(["e-rent-00001"]);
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
});

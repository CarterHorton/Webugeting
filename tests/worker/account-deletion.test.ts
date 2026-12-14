import { describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { checkDeletionConfirmation, planDeletion, runDeletionSteps, type DeletionPorts, type DeletionStep } from "../../worker/src/services/account-deletion";
import { RegistryService } from "../../worker/src/services/registry-service";
import { UserService } from "../../worker/src/services/user-service";
import { makeStore } from "./helpers";

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  amountCents: 1000,
  categoryId: "delivery",
  date: "2026-12-08",
  note: "",
  shareNote: true,
  groupIds: ["g1"],
  createdAt: 0,
  ...over,
});

describe("planDeletion", () => {
  it("covers global totals, every group, every conversation and every connected person", () => {
    const steps = planDeletion({
      entries: [
        entry("e1"),
        entry("e2", { amountCents: 500, expenseCents: 200 }), // same day+category: merged, profit only
        entry("e3", { groupIds: [] }), // private: never counted globally
        entry("e4", { date: "2026-09-01", groupIds: ["g-old"] }), // older than the retained window
        entry("e5", { amountCents: 0, expenseCents: 50, categoryId: "tutoring" }), // a loss adds no money, but was counted as an entry
      ],
      groupIds: ["g1", "g2"],
      connectedUserIds: ["u-friend", "u-blocker"],
      conversationPeerIds: ["u-friend", "u-chat"],
      today: "2026-12-09",
    });
    expect(steps).toEqual([
      { kind: "global", categoryId: "delivery", date: "2026-12-08", cents: 1300, entries: 2 },
      { kind: "global", categoryId: "tutoring", date: "2026-12-08", cents: 0, entries: 1 },
      { kind: "group", groupId: "g1" },
      { kind: "group", groupId: "g2" },
      { kind: "group", groupId: "g-old" }, // left long ago but still has their entry
      { kind: "dm", peerId: "u-friend" },
      { kind: "dm", peerId: "u-chat" },
      { kind: "person", userId: "u-friend" },
      { kind: "person", userId: "u-blocker" },
      { kind: "person", userId: "u-chat" },
    ]);
  });
});

describe("runDeletionSteps", () => {
  const steps: DeletionStep[] = [
    { kind: "group", groupId: "g1" },
    { kind: "person", userId: "u2" },
    { kind: "dm", peerId: "u2" },
    { kind: "global", categoryId: "delivery", date: "2026-12-08", cents: 5 },
  ];
  const ports = (log: string[], fail: Partial<Record<string, unknown>> = {}): DeletionPorts => {
    const run = async (name: string) => {
      if (fail[name]) throw fail[name];
      log.push(name);
    };
    return {
      purgeGroup: (id) => run(`group:${id}`),
      forgetPerson: (id) => run(`person:${id}`),
      deleteConversation: (id) => run(`dm:${id}`),
      subtractGlobal: (c, d, cents) => run(`global:${c}:${d}:${cents}`),
    };
  };

  it("runs at most a batch and returns the rest", async () => {
    const log: string[] = [];
    const r = await runDeletionSteps(steps, ports(log), 2);
    expect(log).toEqual(["group:g1", "person:u2"]);
    expect(r.remaining).toEqual(steps.slice(2));
    expect((await runDeletionSteps(r.remaining, ports(log), 50)).remaining).toEqual([]);
    expect(log).toHaveLength(4);
  });

  it("treats 'already gone' as done", async () => {
    const r = await runDeletionSteps(steps, ports([], { "person:u2": new AppError(404, "User not found") }), 50);
    expect(r).toEqual({ remaining: [] });
  });

  it("stops at a real failure and keeps that step for the retry", async () => {
    const boom = new Error("network");
    const r = await runDeletionSteps(steps, ports([], { "dm:u2": boom }), 50);
    expect(r.error).toBe(boom);
    expect(r.remaining).toEqual(steps.slice(2));
  });
});

describe("UserService deletion helpers", () => {
  async function user() {
    const u = new UserService((await makeStore()).store);
    await u.create({ userId: "u1", username: "alice", email: "alice@example.com", passwordHash: "h", googleLinked: true, googleIndex: "g-idx", emailOptIn: false, now: 0 });
    return u;
  }

  it("remembers groups the user left, and collects everything to purge", async () => {
    const u = await user();
    await u.addGroup({ id: "g1", name: "One" });
    await u.addGroup({ id: "g2", name: "Two" });
    await u.removeGroup("g2");
    await u.addEntry(entry("e1", { groupIds: ["g3"] }));
    await u.social.noteBlockedBy("u-blocker");
    await u.inbox.touch({ userId: "u-chat", username: "chat" }, 1, true);
    const data = await u.collectForDeletion();
    expect(data).toMatchObject({
      username: "alice",
      email: "alice@example.com",
      googleIndex: "g-idx",
      groupIds: ["g1", "g2"],
      connectedUserIds: ["u-blocker"],
      conversationPeerIds: ["u-chat"],
    });
    expect(data.entries.map((e) => e.id)).toEqual(["e1"]);
  });

  it("plans budget challenges like any group, and never takes spending or income out of global stats", async () => {
    const u = await user();
    const now = Date.parse("2026-12-09T12:00:00Z");
    await u.addGroup({ id: "g-budget", name: "No-Takeout December", type: "budget" });
    // Personal budgeting: nothing here was ever sent to global stats.
    await u.spending.addSubcategory({ label: "Gym", parentId: "healthcare" });
    await u.spending.setEssentials({ healthcare: false });
    await u.spending.addEntry({ amountCents: 450, date: "2026-12-08", categoryId: "coffee", note: "latte" }, "e-coffee-0001", now);
    await u.spending.checkIn("2026-12-07", now);
    await u.spending.addRule({ amountCents: 120_000, categoryId: "housing", note: "Rent", schedule: { every: "month", day: 1 } }, "rule-rent-001", now);
    await u.addEntry(entry("i1", { kind: "income", categoryId: "job-income", amountCents: 250_000, shareNote: false, groupIds: [] }));
    // The only thing global stats ever counted: a hustle entry shared with a group.
    await u.addEntry(entry("h1", { groupIds: ["g-hustle"] }));

    expect(planDeletion({ ...(await u.collectForDeletion()), today: "2026-12-09" })).toEqual([
      { kind: "global", categoryId: "delivery", date: "2026-12-08", cents: 1000, entries: 1 },
      { kind: "group", groupId: "g-budget" },
      { kind: "group", groupId: "g-hustle" },
    ]);
  });

  it("a wiped account keeps no spending, and the daily job can't bring recurring entries back", async () => {
    const { raw, store } = await makeStore();
    const u = new UserService(store);
    await u.create({ userId: "u1", username: "alice", email: "alice@example.com", passwordHash: "h", googleLinked: false, emailOptIn: false, now: 0 });
    const dec9 = Date.parse("2026-12-09T12:00:00Z");
    await u.spending.addRule({ amountCents: 120_000, categoryId: "housing", note: "Rent", schedule: { every: "month", day: 1 } }, "rule-rent-001", dec9);
    await u.spending.addEntry({ amountCents: 450, date: "2026-12-08", categoryId: "coffee" }, "e-coffee-0001", dec9);
    // UserDO.deleteAccount: erase the whole object, then keep only the purge job.
    raw.data.clear();
    await store.put("deletion", { userId: "u1", steps: [{ kind: "group", groupId: "g1" }] });

    // Mid-deletion (and after): no rules to run, so the daily job stops visiting them.
    expect(await u.spending.runRecurring(Date.parse("2027-01-02T09:00:00Z"))).toEqual({ created: 0, rules: 0, dates: [] });
    expect([...raw.data.keys()]).toEqual(["deletion"]);
  });

  it("forgetUser cleans social state and inbox, and does nothing for a missing account", async () => {
    const u = await user();
    await u.social.noteBlockedBy("u2");
    await u.inbox.touch({ userId: "u2", username: "bob" }, 1, true);
    await u.forgetUser("u2");
    expect(await u.social.connectedUserIds()).toEqual([]);
    expect(await u.inbox.list()).toEqual([]);
    const { raw, store } = await makeStore();
    await new UserService(store).forgetUser("u2");
    expect(raw.data.size).toBe(0);
  });
});

describe("releasing a deleted account in the registry", () => {
  it("frees the login and stops the daily job visiting them for recurring entries", async () => {
    const r = new RegistryService((await makeStore("reg")).store);
    const claim = { userId: "u1", username: "alice", emailIndex: "e-idx" };
    await r.claimAccount(claim);
    await r.addRecurringUser("u1");
    await r.addRecurringUser("u2");
    await r.releaseAccount(claim);
    expect(await r.isUsernameAvailable("alice")).toBe(true);
    expect(await r.listRecurringUsers()).toEqual(["u2"]);
  });
});

describe("checkDeletionConfirmation", () => {
  it("requires the exact username, and the password when the account has one", () => {
    expect(() => checkDeletionConfirmation({ confirm: "bob" }, "alice", false)).toThrow(/Type your username/);
    expect(checkDeletionConfirmation({ confirm: " @Alice " }, "alice", false)).toBeNull();
    expect(() => checkDeletionConfirmation({ confirm: "alice" }, "alice", true)).toThrow(/password/);
    expect(checkDeletionConfirmation({ confirm: "alice", password: "pw" }, "alice", true)).toBe("pw");
  });
});

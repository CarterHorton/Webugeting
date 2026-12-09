import { describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { DirectChatService } from "../../worker/src/services/direct-chat-service";
import { RegistryService } from "../../worker/src/services/registry-service";
import { UserService } from "../../worker/src/services/user-service";
import { makeStore } from "./helpers";

const t0 = 1_800_000_000_000;

async function expectAppError(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === status);
}

async function user() {
  const u = new UserService((await makeStore()).store);
  await u.create({ userId: "u1", username: "alice", email: "alice@example.com", passwordHash: "h", googleLinked: false, emailOptIn: false, now: t0 });
  return u;
}

describe("UserService staff and suspension", () => {
  it("starts as a regular user and can be given a role", async () => {
    const u = await user();
    expect((await u.getMe()).role).toBe("user");
    await u.setRole("moderator");
    expect((await u.getMe()).role).toBe("moderator");
  });

  it("suspending ends every session and blocks new ones until lifted", async () => {
    const u = await user();
    const v = await u.sessionVersion();
    await u.suspend("Harassment in DMs, report 3", "mod1", t0);
    expect(await u.isSessionValid(v)).toBe(false);
    await expectAppError(u.sessionVersion(), 403);
    expect((await u.adminSummary(true)).suspended).toMatchObject({ reason: "Harassment in DMs, report 3", byUserId: "mod1", at: t0 });
    await u.unsuspend();
    expect(await u.isSessionValid(await u.sessionVersion())).toBe(true);
  });

  it("admin summary shows counts, and the email only when allowed", async () => {
    const u = await user();
    await u.addGroup({ id: "g1", name: "One" });
    await u.inbox.touch({ userId: "u2", username: "bob" }, t0, true);
    const s = await u.adminSummary(false);
    expect(s).toMatchObject({ userId: "u1", username: "alice", role: "user", groupCount: 1, conversations: [{ userId: "u2", username: "bob" }], suspended: null });
    expect(s.email).toBeNull();
    expect((await u.adminSummary(true)).email).toBe("alice@example.com");
  });
});

describe("display names", () => {
  it("can't be made to look like staff", async () => {
    const u = await user();
    await expectAppError(u.updateProfile({ displayName: "WeBudgeting Support" }), 400);
    await expectAppError(u.updateProfile({ displayName: "Alice ✓" }), 400);
    expect((await u.updateProfile({ displayName: " Alice  A " })).displayName).toBe("Alice A");
  });
});

describe("RegistryService staff, users and audit log", () => {
  it("the owner can be claimed exactly once", async () => {
    const r = new RegistryService((await makeStore()).store);
    expect(await r.hasOwner()).toBe(false);
    await r.claimOwner("u1");
    expect(await r.hasOwner()).toBe(true);
    await expectAppError(r.claimOwner("u2"), 409);
    expect(await r.listStaff()).toEqual([{ userId: "u1", role: "owner" }]);
  });

  it("answers anyone's role from the staff index", async () => {
    const r = new RegistryService((await makeStore()).store);
    await r.claimOwner("u1");
    await r.setStaffRole("u2", "moderator");
    expect([await r.staffRole("u1"), await r.staffRole("u2"), await r.staffRole("u3")]).toEqual(["owner", "moderator", "user"]);
  });

  it("keeps a staff index in step with roles", async () => {
    const r = new RegistryService((await makeStore()).store);
    await r.setStaffRole("u2", "moderator");
    await r.setStaffRole("u3", "admin");
    await r.setStaffRole("u2", "user");
    expect(await r.listStaff()).toEqual([{ userId: "u3", role: "admin" }]);
  });

  it("lists users by username prefix, a page at a time", async () => {
    const r = new RegistryService((await makeStore()).store);
    for (const [i, name] of ["amy", "anna", "bob", "andre"].entries()) {
      await r.claimAccount({ userId: `id${i}`, username: name, emailIndex: `e${i}` });
    }
    expect(await r.listUsers("an", null, 10)).toEqual([
      { userId: "id3", username: "andre" },
      { userId: "id1", username: "anna" },
    ]);
    const first = await r.listUsers("", null, 2);
    expect(first.map((u) => u.username)).toEqual(["amy", "andre"]);
    expect((await r.listUsers("", "andre", 2)).map((u) => u.username)).toEqual(["anna", "bob"]);
  });

  it("records an audit trail, newest first", async () => {
    const r = new RegistryService((await makeStore()).store);
    await r.audit({ at: t0, actorId: "m1", actorUsername: "mod", action: "review-dms", targetId: "u1", targetUsername: "alice", detail: "with @bob", reason: "Reported for threats" });
    await r.audit({ at: t0 + 1, actorId: "a1", actorUsername: "boss", action: "suspend", targetId: "u1", targetUsername: "alice", reason: "Repeated harassment" });
    const log = await r.listAudit(50);
    expect(log.map((e) => e.action)).toEqual(["suspend", "review-dms"]);
    expect(log[1]).toMatchObject({ detail: "with @bob", reason: "Reported for threats" });
  });
});

describe("DirectChatService moderation", () => {
  it("removes a single message", async () => {
    const chat = new DirectChatService((await makeStore()).store);
    const a = { userId: "u1", username: "alice" };
    const b = { userId: "u2", username: "bob" };
    await chat.post(a, b, "hello", "m1", t0);
    const bad = await chat.post(b, a, "something abusive", "m2", t0 + 1);
    expect(await chat.removeMessage(bad.id)).toMatchObject({ userId: "u2", text: "something abusive" });
    expect((await chat.list("u1", null)).map((m) => m.id)).toEqual(["m1"]);
    await expectAppError(chat.removeMessage("nope"), 404);
  });
});

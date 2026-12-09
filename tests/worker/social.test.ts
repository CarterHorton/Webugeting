import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { acceptFriendRequest, blockUser, sendFriendRequest, severFriendship, unblockUser } from "../../worker/src/services/friend-flows";
import { SocialService } from "../../worker/src/services/social-service";
import { makeStore } from "./helpers";

const alice = { userId: "u-alice", username: "alice" };
const bob = { userId: "u-bob", username: "bob" };
const now = 1_800_000_000_000;

async function expectAppError(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === status);
}

describe("friends and blocking", () => {
  let a: SocialService;
  let b: SocialService;
  beforeEach(async () => {
    a = new SocialService((await makeStore("a")).store);
    b = new SocialService((await makeStore("b")).store);
  });

  const ids = (list: { userId: string }[]) => list.map((p) => p.userId);

  it("request then accept makes both sides friends", async () => {
    expect(await sendFriendRequest(alice, a, bob, b, now)).toBe("requested");
    expect(ids((await a.summary()).outgoing)).toEqual([bob.userId]);
    expect(ids((await b.summary()).incoming)).toEqual([alice.userId]);

    await acceptFriendRequest(bob, b, alice.userId, a, now);
    expect(await a.isFriend(bob.userId)).toBe(true);
    expect(await b.isFriend(alice.userId)).toBe(true);
    expect((await a.summary()).outgoing).toEqual([]);
    expect((await b.summary()).incoming).toEqual([]);
  });

  it("asking someone who already asked you accepts their request", async () => {
    await sendFriendRequest(alice, a, bob, b, now);
    expect(await sendFriendRequest(bob, b, alice, a, now)).toBe("friends");
    expect(await a.isFriend(bob.userId)).toBe(true);
    expect(await b.isFriend(alice.userId)).toBe(true);
  });

  it("re-sending is idempotent and friends stay friends", async () => {
    await sendFriendRequest(alice, a, bob, b, now);
    await sendFriendRequest(alice, a, bob, b, now);
    expect((await b.summary()).incoming).toHaveLength(1);
    await acceptFriendRequest(bob, b, alice.userId, a, now);
    expect(await sendFriendRequest(alice, a, bob, b, now)).toBe("friends");
  });

  it("can't befriend yourself or accept a request that doesn't exist", async () => {
    await expectAppError(sendFriendRequest(alice, a, alice, a, now), 400);
    await expectAppError(acceptFriendRequest(bob, b, alice.userId, a, now), 404);
  });

  it("a withdrawn request can't be accepted", async () => {
    await sendFriendRequest(alice, a, bob, b, now);
    await a.sever(bob.userId); // alice cancels on her side only (e.g. a race)
    await expectAppError(acceptFriendRequest(bob, b, alice.userId, a, now), 400);
    expect(await b.isFriend(alice.userId)).toBe(false);
  });

  it("declining, cancelling and unfriending clear both sides", async () => {
    await sendFriendRequest(alice, a, bob, b, now);
    await severFriendship(bob.userId, b, alice.userId, a); // bob declines
    expect((await a.summary()).outgoing).toEqual([]);
    expect((await b.summary()).incoming).toEqual([]);

    await sendFriendRequest(alice, a, bob, b, now);
    await acceptFriendRequest(bob, b, alice.userId, a, now);
    await severFriendship(alice.userId, a, bob.userId, b); // alice unfriends
    expect(await a.isFriend(bob.userId)).toBe(false);
    expect(await b.isFriend(alice.userId)).toBe(false);
  });

  it("blocking ends the friendship on both sides", async () => {
    await sendFriendRequest(alice, a, bob, b, now);
    await acceptFriendRequest(bob, b, alice.userId, a, now);
    await blockUser(alice, a, bob, b, now);
    expect(await a.isFriend(bob.userId)).toBe(false);
    expect(await b.isFriend(alice.userId)).toBe(false);
    expect(await a.isBlocking(bob.userId)).toBe(true);
    expect(await a.blockedIds()).toEqual([bob.userId]);
  });

  it("requests from a blocked user are silently dropped", async () => {
    await blockUser(bob, b, alice, a, now);
    expect(await sendFriendRequest(alice, a, bob, b, now)).toBe("requested"); // alice can't tell
    expect((await b.summary()).incoming).toEqual([]);
    expect(ids((await a.summary()).outgoing)).toEqual([bob.userId]);
  });

  it("you must unblock someone before sending them a request", async () => {
    await blockUser(alice, a, bob, b, now);
    await expectAppError(sendFriendRequest(alice, a, bob, b, now), 400);
    await a.unblock(bob.userId);
    expect(await sendFriendRequest(alice, a, bob, b, now)).toBe("requested");
  });

  describe("challenge invites", () => {
    const invite = { groupId: "g1", groupName: "Winter Hustle", fromUserId: alice.userId, fromUsername: "alice", at: now };

    it("only friends can invite, and a repeat invite replaces the old one", async () => {
      await expectAppError(b.receiveGroupInvite(invite), 403);
      await sendFriendRequest(alice, a, bob, b, now);
      await acceptFriendRequest(bob, b, alice.userId, a, now);
      await b.receiveGroupInvite(invite);
      await b.receiveGroupInvite({ ...invite, at: now + 1 });
      expect((await b.summary()).groupInvites).toEqual([{ ...invite, at: now + 1 }]);
      expect(await b.getGroupInvite("g1")).toMatchObject({ fromUsername: "alice" });
      await b.removeGroupInvite("g1");
      await expectAppError(b.getGroupInvite("g1"), 404);
    });

    it("blocking the inviter drops their pending invites", async () => {
      await sendFriendRequest(alice, a, bob, b, now);
      await acceptFriendRequest(bob, b, alice.userId, a, now);
      await b.receiveGroupInvite(invite);
      await blockUser(bob, b, alice, a, now);
      expect((await b.summary()).groupInvites).toEqual([]);
    });
  });

  describe("account deletion support", () => {
    it("the blocked person's account quietly records who blocked them, until unblocked", async () => {
      await blockUser(alice, a, bob, b, now);
      expect(await b.connectedUserIds()).toEqual([alice.userId]);
      expect(JSON.stringify(await b.summary())).not.toContain(alice.userId); // never shown
      await unblockUser(alice.userId, a, bob.userId, b);
      expect(await b.connectedUserIds()).toEqual([]);
    });

    it("forget removes every mention of a deleted user", async () => {
      await sendFriendRequest(alice, a, bob, b, now);
      await acceptFriendRequest(bob, b, alice.userId, a, now);
      await b.receiveGroupInvite({ groupId: "g1", groupName: "G", fromUserId: alice.userId, fromUsername: "alice", at: now });
      await blockUser(bob, b, alice, a, now); // also gives alice a blockedBy entry
      await b.forget(alice.userId);
      await a.forget(bob.userId);
      expect(JSON.stringify(await b.summary())).not.toContain(alice.userId);
      expect(await a.connectedUserIds()).toEqual([]);
      expect(await b.connectedUserIds()).toEqual([]);
    });

    it("never writes for an account that doesn't exist", async () => {
      const ghost = new SocialService((await makeStore("ghost")).store, async () => false);
      await expectAppError(ghost.receiveRequest(alice, now), 404);
      await expectAppError(ghost.noteBlockedBy(alice.userId), 404);
    });
  });

    it("can't block yourself", async () => {
    await expectAppError(blockUser(alice, a, alice, a, now), 400);
  });
});

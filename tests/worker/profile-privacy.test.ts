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

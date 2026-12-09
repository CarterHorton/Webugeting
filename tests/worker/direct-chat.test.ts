import { describe, expect, it } from "vitest";
import { AppError } from "../../worker/src/errors";
import { DirectChatService, InboxService, directChatName } from "../../worker/src/services/direct-chat-service";
import { makeStore } from "./helpers";

const alice = { userId: "u-alice", username: "alice" };
const bob = { userId: "u-bob", username: "bob" };
const eve = { userId: "u-eve", username: "eve" };
const t0 = 1_800_000_000_000;

async function expectAppError(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === status);
}

describe("direct messages", () => {
  it("uses one conversation per pair, whichever side asks", () => {
    expect(directChatName("u-bob", "u-alice")).toBe(directChatName("u-alice", "u-bob"));
    expect(directChatName("u-alice", "u-bob")).not.toBe(directChatName("u-alice", "u-eve"));
  });

  it("stores messages for the two participants only", async () => {
    const dm = new DirectChatService((await makeStore()).store);
    expect(await dm.list(alice.userId, null)).toEqual([]);
    await dm.post(alice, bob, "hey", "m1", t0);
    await dm.post(bob, alice, "  hi back ", "m2", t0 + 1);
    expect((await dm.list(bob.userId, null)).map((m) => [m.username, m.text])).toEqual([["alice", "hey"], ["bob", "hi back"]]);
    expect((await dm.list(alice.userId, t0 + 1)).map((m) => m.id)).toEqual(["m1"]);
    await expectAppError(dm.list(eve.userId, null), 404);
    await expectAppError(dm.post(eve, alice, "let me in", "m3", t0 + 2), 404);
  });

  it("validates text, blocks self-messages and rate limits bursts", async () => {
    const dm = new DirectChatService((await makeStore()).store);
    await expectAppError(dm.post(alice, alice, "me", "x", t0), 400);
    await expectAppError(dm.post(alice, bob, "   ", "x", t0), 400);
    for (let i = 0; i < 10; i++) await dm.post(alice, bob, `m${i}`, `id${i}`, t0 + i);
    await expectAppError(dm.post(alice, bob, "one too many", "id10", t0 + 11), 429);
  });

  it("the inbox orders conversations by latest message and counts unread", async () => {
    const inbox = new InboxService((await makeStore()).store);
    await inbox.touch(bob, t0, true);
    await inbox.touch(eve, t0 + 5, false);
    await inbox.touch(bob, t0 + 10, true);
    expect((await inbox.list()).map((c) => [c.username, c.unread])).toEqual([["bob", 2], ["eve", 0]]);
    await inbox.markRead(bob.userId);
    expect((await inbox.list())[0]?.unread).toBe(0);
  });

  it("forgets a deleted person's conversation, and won't write for a missing account", async () => {
    const inbox = new InboxService((await makeStore()).store);
    await inbox.touch(bob, t0, true);
    await inbox.touch(eve, t0, true);
    await inbox.forget(bob.userId);
    expect((await inbox.list()).map((c) => c.username)).toEqual(["eve"]);
    const ghost = new InboxService((await makeStore()).store, async () => false);
    await expectAppError(ghost.touch(bob, t0, true), 404);
  });
});

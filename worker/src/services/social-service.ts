import type { GroupInvite, PersonRef, SocialSummary } from "../../../shared/types";
import { AppError, badRequest, notFound } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";

export const MAX_FRIENDS = 500;
export const MAX_OUTGOING_REQUESTS = 100;
/** Past this many waiting requests, new ones are dropped instead of piling up (anti-spam). */
export const MAX_INCOMING_REQUESTS = 200;
export const MAX_GROUP_INVITES = 50;

export interface Person {
  userId: string;
  username: string;
}

/** What the sender should do next, decided by the sender's own state. */
export type OutgoingCheck = "ok" | "already-friends" | "they-asked";
/** What the recipient's object did with a request. "ignored" is never revealed to the sender. */
export type IncomingResult = "pending" | "ignored" | "friends";

type State = Record<"friends" | "incoming" | "outgoing" | "blocked", PersonRef[]> & {
  groupInvites: GroupInvite[];
  /**
   * Ids of people who blocked this user. Never shown to anyone; it exists only so that
   * deleting this account can remove it from their block lists too.
   */
  blockedBy: string[];
};

const has = (list: readonly PersonRef[], userId: string) => list.some((p) => p.userId === userId);
const without = (list: readonly PersonRef[], userId: string) => list.filter((p) => p.userId !== userId);

/**
 * One user's side of their friendships and blocks, stored in that user's Durable Object.
 *
 * A friendship lives on both users' objects. The Worker drives the two-sided steps
 * (request → receive, accept → confirm, block → sever). Each side validates against its
 * own state, so a user's object is the only authority on who they have blocked.
 */
export class SocialService {
  /** `exists` guards writes, so nothing is ever stored under a deleted (or unknown) user's id. */
  constructor(
    private readonly store: EncryptedStore,
    private readonly exists: () => Promise<boolean> = async () => true,
  ) {}

  private async state(): Promise<State> {
    // Fresh arrays every time: the lists are mutated in place before saving.
    const s = await this.store.get<Partial<State>>("social");
    return {
      friends: s?.friends ?? [],
      incoming: s?.incoming ?? [],
      outgoing: s?.outgoing ?? [],
      blocked: s?.blocked ?? [],
      groupInvites: s?.groupInvites ?? [],
      blockedBy: s?.blockedBy ?? [],
    };
  }

  private async save(s: State): Promise<void> {
    if (!(await this.exists())) throw notFound("User not found");
    await this.store.put("social", s);
  }

  async summary(): Promise<SocialSummary> {
    const s = await this.state();
    return { friends: s.friends, incoming: s.incoming, outgoing: s.outgoing, blocked: s.blocked, groupInvites: s.groupInvites };
  }

  async isFriend(userId: string): Promise<boolean> {
    return has((await this.state()).friends, userId);
  }

  async isBlocking(userId: string): Promise<boolean> {
    return has((await this.state()).blocked, userId);
  }

  async blockedIds(): Promise<string[]> {
    return (await this.state()).blocked.map((p) => p.userId);
  }

  // ----- friend requests -----

  /** Sender side, step 1: may `me` ask `to` to be friends? */
  async checkOutgoing(meId: string, to: Person): Promise<OutgoingCheck> {
    if (to.userId === meId) throw badRequest("You can't add yourself");
    const s = await this.state();
    if (has(s.blocked, to.userId)) throw badRequest(`Unblock @${to.username} first`);
    if (has(s.friends, to.userId)) return "already-friends";
    if (has(s.incoming, to.userId)) return "they-asked";
    if (has(s.outgoing, to.userId)) return "ok";
    if (s.friends.length >= MAX_FRIENDS) throw badRequest(`Friend lists are limited to ${MAX_FRIENDS}`);
    if (s.outgoing.length >= MAX_OUTGOING_REQUESTS) {
      throw badRequest(`You have ${MAX_OUTGOING_REQUESTS} requests waiting. Cancel some first.`);
    }
    return "ok";
  }

  /** Recipient side: record a request from `from`, unless it should be silently dropped. */
  async receiveRequest(from: Person, now: number): Promise<IncomingResult> {
    const s = await this.state();
    if (has(s.blocked, from.userId)) return "ignored";
    if (has(s.friends, from.userId)) return "friends";
    if (has(s.incoming, from.userId)) return "pending";
    if (s.incoming.length >= MAX_INCOMING_REQUESTS) return "ignored";
    s.incoming.push({ ...from, at: now });
    await this.save(s);
    return "pending";
  }

  /** Sender side, step 2. Stored even when the recipient ignored it, so a block is never revealed. */
  async recordOutgoing(to: Person, result: IncomingResult, now: number): Promise<void> {
    const s = await this.state();
    if (result === "friends") {
      s.outgoing = without(s.outgoing, to.userId);
      if (!has(s.friends, to.userId)) s.friends.push({ ...to, at: now });
    } else if (!has(s.outgoing, to.userId)) {
      s.outgoing.push({ ...to, at: now });
    }
    await this.save(s);
  }

  /** Recipient accepts. Returns the requester so the Worker can confirm on their side. */
  async acceptIncoming(fromId: string, now: number): Promise<Person> {
    const s = await this.state();
    const req = s.incoming.find((p) => p.userId === fromId);
    if (!req) throw notFound("That friend request no longer exists");
    if (s.friends.length >= MAX_FRIENDS) throw badRequest(`Friend lists are limited to ${MAX_FRIENDS}`);
    s.incoming = without(s.incoming, fromId);
    s.outgoing = without(s.outgoing, fromId);
    s.friends.push({ userId: req.userId, username: req.username, at: now });
    await this.save(s);
    return { userId: req.userId, username: req.username };
  }

  /**
   * Requester side of an accept. Returns false if the request was withdrawn or the
   * requester blocked them in the meantime; the Worker then undoes the accept.
   */
  async confirmAccepted(by: Person, now: number): Promise<boolean> {
    const s = await this.state();
    if (has(s.blocked, by.userId) || !has(s.outgoing, by.userId)) return false;
    s.outgoing = without(s.outgoing, by.userId);
    s.incoming = without(s.incoming, by.userId);
    if (!has(s.friends, by.userId)) s.friends.push({ ...by, at: now });
    await this.save(s);
    return true;
  }

  /** Removes every friendship tie with `userId` on this side (unfriend, decline, cancel, block). */
  async sever(userId: string): Promise<void> {
    const s = await this.state();
    s.friends = without(s.friends, userId);
    s.incoming = without(s.incoming, userId);
    s.outgoing = without(s.outgoing, userId);
    await this.save(s);
  }

  async removeIncoming(userId: string): Promise<void> {
    const s = await this.state();
    if (!has(s.incoming, userId)) throw notFound("That friend request no longer exists");
    s.incoming = without(s.incoming, userId);
    await this.save(s);
  }

  async removeOutgoing(userId: string): Promise<void> {
    const s = await this.state();
    s.outgoing = without(s.outgoing, userId);
    await this.save(s);
  }

  async removeFriend(userId: string): Promise<void> {
    const s = await this.state();
    if (!has(s.friends, userId)) throw notFound("You aren't friends with that user");
    s.friends = without(s.friends, userId);
    await this.save(s);
  }

  // ----- challenge invites from friends -----

  /** Recipient side. Only friends may invite; a repeat invite to the same group refreshes it. */
  async receiveGroupInvite(invite: GroupInvite): Promise<void> {
    const s = await this.state();
    if (!has(s.friends, invite.fromUserId)) throw new AppError(403, "You can only invite friends");
    const rest = s.groupInvites.filter((i) => i.groupId !== invite.groupId);
    if (rest.length >= MAX_GROUP_INVITES) throw badRequest("They have too many pending invites right now");
    s.groupInvites = [...rest, invite];
    await this.save(s);
  }

  async getGroupInvite(groupId: string): Promise<GroupInvite> {
    const invite = (await this.state()).groupInvites.find((i) => i.groupId === groupId);
    if (!invite) throw notFound("That invite no longer exists");
    return invite;
  }

  async removeGroupInvite(groupId: string): Promise<void> {
    const s = await this.state();
    s.groupInvites = s.groupInvites.filter((i) => i.groupId !== groupId);
    await this.save(s);
  }

  // ----- blocking -----

  async block(meId: string, target: Person, now: number): Promise<void> {
    if (target.userId === meId) throw badRequest("You can't block yourself");
    const s = await this.state();
    s.friends = without(s.friends, target.userId);
    s.incoming = without(s.incoming, target.userId);
    s.outgoing = without(s.outgoing, target.userId);
    s.groupInvites = s.groupInvites.filter((i) => i.fromUserId !== target.userId);
    if (!has(s.blocked, target.userId)) {
      if (s.blocked.length >= 1000) throw new AppError(400, "Block list is full");
      s.blocked.push({ ...target, at: now });
    }
    await this.save(s);
  }

  async noteBlockedBy(userId: string): Promise<void> {
    const s = await this.state();
    if (!s.blockedBy.includes(userId)) s.blockedBy.push(userId);
    await this.save(s);
  }

  async removeBlockedBy(userId: string): Promise<void> {
    const s = await this.state();
    s.blockedBy = s.blockedBy.filter((id) => id !== userId);
    await this.save(s);
  }

  // ----- account deletion -----

  /** Everyone whose own social state mentions this user, so deletion can clean it up. */
  async connectedUserIds(): Promise<string[]> {
    const s = await this.state();
    const ids = [...s.friends, ...s.incoming, ...s.outgoing, ...s.blocked].map((p) => p.userId);
    return [...new Set([...ids, ...s.blockedBy])];
  }

  /** Removes every mention of a deleted user from this user's lists. */
  async forget(userId: string): Promise<void> {
    const s = await this.state();
    s.friends = without(s.friends, userId);
    s.incoming = without(s.incoming, userId);
    s.outgoing = without(s.outgoing, userId);
    s.blocked = without(s.blocked, userId);
    s.groupInvites = s.groupInvites.filter((i) => i.fromUserId !== userId);
    s.blockedBy = s.blockedBy.filter((id) => id !== userId);
    await this.save(s);
  }

  async unblock(userId: string): Promise<void> {
    const s = await this.state();
    s.blocked = without(s.blocked, userId);
    await this.save(s);
  }
}

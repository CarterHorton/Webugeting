import type { SocialService, Person } from "./social-service";
import { badRequest } from "../errors";

/** The slice of a user's SocialService the two-sided flows need (a Durable Object stub in production). */
export type SocialPort = Pick<
  SocialService,
  | "checkOutgoing"
  | "receiveRequest"
  | "recordOutgoing"
  | "acceptIncoming"
  | "confirmAccepted"
  | "sever"
  | "removeIncoming"
  | "block"
  | "unblock"
  | "noteBlockedBy"
  | "removeBlockedBy"
>;

export type RequestStatus = "requested" | "friends";

/**
 * `me` asks `them` to be friends. If they already asked `me`, this accepts instead.
 * If `them` has blocked `me`, the request is silently dropped and `me` still sees "requested".
 */
export async function sendFriendRequest(me: Person, mine: SocialPort, them: Person, theirs: SocialPort, now: number): Promise<RequestStatus> {
  const check = await mine.checkOutgoing(me.userId, them);
  if (check === "already-friends") return "friends";
  if (check === "they-asked") {
    await acceptFriendRequest(me, mine, them.userId, theirs, now);
    return "friends";
  }
  const result = await theirs.receiveRequest(me, now);
  await mine.recordOutgoing(them, result, now);
  return result === "friends" ? "friends" : "requested";
}

/** `me` accepts the request `fromId` sent. */
export async function acceptFriendRequest(me: Person, mine: SocialPort, fromId: string, theirs: SocialPort, now: number): Promise<Person> {
  const requester = await mine.acceptIncoming(fromId, now);
  if (!(await theirs.confirmAccepted(me, now))) {
    await mine.sever(fromId);
    throw badRequest("That friend request was withdrawn");
  }
  return requester;
}

/** Decline an incoming request, cancel an outgoing one, or unfriend: clears the tie on both sides. */
export async function severFriendship(meId: string, mine: SocialPort, themId: string, theirs: SocialPort): Promise<void> {
  await mine.sever(themId);
  await theirs.sever(meId);
}

/** Block also ends any friendship or pending request, on both sides. */
export async function blockUser(me: Person, mine: SocialPort, them: Person, theirs: SocialPort, now: number): Promise<void> {
  await mine.block(me.userId, them, now);
  await theirs.sever(me.userId);
  await theirs.noteBlockedBy(me.userId);
}

export async function unblockUser(meId: string, mine: SocialPort, themId: string, theirs: SocialPort): Promise<void> {
  await mine.unblock(themId);
  await theirs.removeBlockedBy(meId);
}

import type { ChatMessage, Conversation } from "../../../shared/types";
import { slidingWindow, validateChatText } from "../../../shared/validation";
import { AppError, badRequest, notFound } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";
import { CHAT_RATE_LIMIT, CHAT_RATE_WINDOW_MS, chatKey } from "./group-service";
import type { Person } from "./social-service";

/** Durable Object name for the conversation between two users: the same whichever of them asks. */
export function directChatName(a: string, b: string): string {
  return a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`;
}

/**
 * One instance per pair of users. Only stores and serves messages; whether the two may
 * still message each other (friends, not blocked) is checked by the Worker before `post`.
 */
export class DirectChatService {
  private sendHistory = new Map<string, number[]>();

  constructor(private readonly store: EncryptedStore) {}

  private async participants(): Promise<Person[]> {
    return (await this.store.get<Person[]>("participants")) ?? [];
  }

  async isParticipant(userId: string): Promise<boolean> {
    return (await this.participants()).some((p) => p.userId === userId);
  }

  async post(from: Person, to: Person, text: unknown, id: string, now: number): Promise<ChatMessage> {
    if (from.userId === to.userId) throw badRequest("You can't message yourself");
    const existing = await this.participants();
    if (existing.length === 0) {
      await this.store.put("participants", [from, to]);
    } else if (!existing.some((p) => p.userId === from.userId) || !existing.some((p) => p.userId === to.userId)) {
      throw notFound("Conversation not found");
    }
    const v = validateChatText(text);
    if (!v.ok) throw badRequest(v.error);
    const rl = slidingWindow(this.sendHistory.get(from.userId) ?? [], now, CHAT_RATE_LIMIT, CHAT_RATE_WINDOW_MS);
    this.sendHistory.set(from.userId, rl.history);
    if (!rl.allowed) throw new AppError(429, "Slow down - you're sending messages too quickly");
    const msg: ChatMessage = { id, userId: from.userId, username: from.username, text: v.value, sentAt: now };
    await this.store.put(chatKey(now, id), msg);
    return msg;
  }

  /** One message, for someone in the conversation (reporting it). */
  async getMessage(viewerId: string, id: string): Promise<ChatMessage> {
    if (!(await this.isParticipant(viewerId))) throw notFound("Message not found");
    for (const [, m] of await this.store.list<ChatMessage>({ prefix: "msg:" })) if (m.id === id) return m;
    throw notFound("Message not found");
  }

  /** Moderation: removes one message and returns it (for the audit log). */
  async removeMessage(id: string): Promise<ChatMessage> {
    for (const [key, m] of await this.store.list<ChatMessage>({ prefix: "msg:" })) {
      if (m.id === id) {
        await this.store.delete(key);
        return m;
      }
    }
    throw notFound("Message not found");
  }

  /** Newest-last page of messages older than `before`. Empty if the two have never talked. */
  async list(userId: string, before: number | null, limit = 50): Promise<ChatMessage[]> {
    const parts = await this.participants();
    if (parts.length === 0) return [];
    if (!parts.some((p) => p.userId === userId)) throw notFound("Conversation not found");
    const rows = await this.store.list<ChatMessage>({
      prefix: "msg:",
      reverse: true,
      limit: Math.min(Math.max(limit, 1), 200),
      ...(before !== null ? { end: chatKey(before, "") } : {}),
    });
    return rows.map(([, m]) => m).reverse();
  }
}

/** A user's direct-message inbox, kept in their own encrypted Durable Object. */
export class InboxService {
  /** `exists` guards writes, so nothing is ever stored under a deleted (or unknown) user's id. */
  constructor(
    private readonly store: EncryptedStore,
    private readonly exists: () => Promise<boolean> = async () => true,
  ) {}

  private async save(rows: Conversation[]): Promise<void> {
    if (!(await this.exists())) throw notFound("User not found");
    await this.store.put("inbox", rows);
  }

  private async all(): Promise<Conversation[]> {
    return (await this.store.get<Conversation[]>("inbox")) ?? [];
  }

  async list(): Promise<Conversation[]> {
    return (await this.all()).sort((a, b) => b.lastAt - a.lastAt);
  }

  /** Records a message in the conversation with `peer`; counts it as unread if they sent it. */
  async touch(peer: Person, at: number, fromPeer: boolean): Promise<void> {
    const rows = await this.all();
    const row = rows.find((c) => c.userId === peer.userId);
    if (row) {
      row.lastAt = Math.max(row.lastAt, at);
      if (fromPeer) row.unread += 1;
    } else {
      rows.push({ userId: peer.userId, username: peer.username, lastAt: at, unread: fromPeer ? 1 : 0 });
    }
    await this.save(rows);
  }

  /** Removes the conversation row for a deleted user. */
  async forget(peerId: string): Promise<void> {
    await this.save((await this.all()).filter((c) => c.userId !== peerId));
  }

  async markRead(peerId: string): Promise<void> {
    const rows = await this.all();
    const row = rows.find((c) => c.userId === peerId);
    if (!row || row.unread === 0) return;
    row.unread = 0;
    await this.save(rows);
  }
}

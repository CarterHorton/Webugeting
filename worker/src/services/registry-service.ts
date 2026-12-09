import { AppError, conflict } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";

/**
 * The registry is a single Durable Object, so its methods run one at a time.
 * That makes "check then claim" atomic and gives us app-wide unique usernames,
 * emails and Google accounts, plus the list of groups the cron job visits.
 *
 * Email and Google ids are only stored as HMAC blind indexes, never in plaintext.
 */
export interface AccountClaim {
  userId: string;
  username: string;
  emailIndex: string;
  googleIndex?: string;
}

export class RegistryService {
  constructor(private readonly store: EncryptedStore) {}

  async claimAccount(c: AccountClaim): Promise<void> {
    if (await this.store.get(`username:${c.username}`)) throw conflict("That username is taken");
    if (await this.store.get(`email:${c.emailIndex}`)) {
      throw conflict("An account with that email already exists. Try signing in instead.");
    }
    if (c.googleIndex && (await this.store.get(`google:${c.googleIndex}`))) {
      throw conflict("That Google account is already linked to a user");
    }
    await this.store.put(`username:${c.username}`, c.userId);
    await this.store.put(`email:${c.emailIndex}`, c.userId);
    if (c.googleIndex) await this.store.put(`google:${c.googleIndex}`, c.userId);
  }

  /** Undo a claim when creating the user's Durable Object failed. Only removes entries owned by userId. */
  async releaseAccount(c: AccountClaim): Promise<void> {
    for (const key of [`username:${c.username}`, `email:${c.emailIndex}`, c.googleIndex && `google:${c.googleIndex}`]) {
      if (key && (await this.store.get<string>(key)) === c.userId) await this.store.delete(key);
    }
  }

  async isUsernameAvailable(username: string): Promise<boolean> {
    return (await this.store.get(`username:${username}`)) === undefined;
  }

  lookupUsername(username: string): Promise<string | undefined> {
    return this.store.get<string>(`username:${username}`);
  }

  lookupEmail(emailIndex: string): Promise<string | undefined> {
    return this.store.get<string>(`email:${emailIndex}`);
  }

  lookupGoogle(googleIndex: string): Promise<string | undefined> {
    return this.store.get<string>(`google:${googleIndex}`);
  }

  async linkGoogle(googleIndex: string, userId: string): Promise<void> {
    const existing = await this.store.get<string>(`google:${googleIndex}`);
    if (existing && existing !== userId) throw conflict("That Google account is already linked to another user");
    await this.store.put(`google:${googleIndex}`, userId);
  }

  // ----- groups -----

  async registerGroup(groupId: string, inviteCode: string): Promise<void> {
    await this.store.put(`group:${groupId}`, { active: true });
    await this.setInvite(inviteCode, groupId);
  }

  async listActiveGroups(): Promise<string[]> {
    const rows = await this.store.list<{ active: boolean }>({ prefix: "group:" });
    return rows.filter(([, v]) => v.active).map(([k]) => k.slice("group:".length));
  }

  async retireGroup(groupId: string): Promise<void> {
    await this.store.put(`group:${groupId}`, { active: false });
  }

  async setInvite(code: string, groupId: string): Promise<void> {
    if (await this.store.get(`invite:${code}`)) throw new AppError(500, "Invite code collision, try again");
    await this.store.put(`invite:${code}`, groupId);
  }

  lookupInvite(code: string): Promise<string | undefined> {
    return this.store.get<string>(`invite:${code}`);
  }

  /** A group deleted because its last member deleted their account. */
  async forgetGroup(groupId: string, inviteCode: string | null): Promise<void> {
    await this.store.delete(`group:${groupId}`);
    if (inviteCode && (await this.store.get<string>(`invite:${inviteCode}`)) === groupId) await this.store.delete(`invite:${inviteCode}`);
  }

  async deleteInvite(code: string): Promise<void> {
    await this.store.delete(`invite:${code}`);
  }
}

import { sumByCategory, topCategories } from "../../../shared/leaderboard";
import { DEFAULT_PRIVACY, sanitizePrivacy, toPublicProfile, type PrivacySettings, type PublicProfile } from "../../../shared/privacy";
import { isEntryDateLocked } from "../../../shared/time";
import type { Me, PrivateEntry } from "../../../shared/types";
import { BIO_MAX, DISPLAY_NAME_MAX } from "../../../shared/validation";
import { AppError, badRequest, conflict, notFound } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";
import { INITIAL_LOGIN_STATE, isLocked, nextLoginState, type LoginState } from "./lockout";
import { InboxService } from "./direct-chat-service";
import { SocialService } from "./social-service";

export interface UserRecord {
  userId: string;
  username: string;
  email: string;
  displayName: string;
  bio: string;
  emailOptIn: boolean;
  /** PBKDF2 hash computed in the Worker; null for Google-only accounts. */
  passwordHash: string | null;
  googleLinked: boolean;
  privacy: PrivacySettings;
  joinedAt: number;
}

export interface NewUser {
  userId: string;
  username: string;
  email: string;
  passwordHash: string | null;
  googleLinked: boolean;
  emailOptIn: boolean;
  now: number;
}

export interface ProfilePatch {
  displayName?: unknown;
  bio?: unknown;
  emailOptIn?: unknown;
  privacy?: unknown;
}

export interface GroupRef {
  id: string;
  name: string;
}

/** One instance per user. Holds the user's private, encrypted copy of everything they log. */
export class UserService {
  /** Friends, requests and blocks share the user's encrypted store. */
  readonly social: SocialService;
  /** Direct-message inbox (the messages themselves live in DirectChatDO). */
  readonly inbox: InboxService;

  constructor(private readonly store: EncryptedStore) {
    this.social = new SocialService(store);
    this.inbox = new InboxService(store);
  }

  private async record(): Promise<UserRecord> {
    const r = await this.store.get<UserRecord>("profile");
    if (!r) throw notFound("User not found");
    return r;
  }

  async create(u: NewUser): Promise<void> {
    if (await this.store.get("profile")) throw conflict("User already exists");
    const rec: UserRecord = {
      userId: u.userId,
      username: u.username,
      email: u.email,
      displayName: "",
      bio: "",
      emailOptIn: u.emailOptIn,
      passwordHash: u.passwordHash,
      googleLinked: u.googleLinked,
      privacy: DEFAULT_PRIVACY,
      joinedAt: u.now,
    };
    await this.store.put("profile", rec);
  }

  async getMe(): Promise<Me> {
    const r = await this.record();
    return {
      userId: r.userId,
      username: r.username,
      displayName: r.displayName,
      bio: r.bio,
      emailOptIn: r.emailOptIn,
      hasPassword: r.passwordHash !== null,
      hasGoogle: r.googleLinked,
      privacy: r.privacy,
      joinedAt: r.joinedAt,
    };
  }

  async updateProfile(patch: ProfilePatch): Promise<Me> {
    const r = await this.record();
    if (patch.displayName !== undefined) {
      if (typeof patch.displayName !== "string") throw badRequest("Invalid display name");
      const v = patch.displayName.trim();
      if (v.length > DISPLAY_NAME_MAX) throw badRequest(`Display name is limited to ${DISPLAY_NAME_MAX} characters`);
      r.displayName = v;
    }
    if (patch.bio !== undefined) {
      if (typeof patch.bio !== "string") throw badRequest("Invalid bio");
      const v = patch.bio.trim();
      if (v.length > BIO_MAX) throw badRequest(`Bio is limited to ${BIO_MAX} characters`);
      r.bio = v;
    }
    if (patch.emailOptIn !== undefined) r.emailOptIn = patch.emailOptIn === true;
    if (patch.privacy !== undefined) r.privacy = sanitizePrivacy({ ...r.privacy, ...(patch.privacy as object) });
    await this.store.put("profile", r);
    return this.getMe();
  }

  // ----- authentication support -----

  /** Returns the stored hash for the Worker to verify. Throws 429 while the account is locked. */
  async getPasswordHash(now: number): Promise<string | null> {
    const login = (await this.store.get<LoginState>("login")) ?? INITIAL_LOGIN_STATE;
    if (isLocked(login, now)) {
      const mins = Math.ceil((login.lockedUntil - now) / 60_000);
      throw new AppError(429, `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`);
    }
    return (await this.record()).passwordHash;
  }

  async recordLoginResult(success: boolean, now: number): Promise<void> {
    const login = (await this.store.get<LoginState>("login")) ?? INITIAL_LOGIN_STATE;
    await this.store.put("login", nextLoginState(login, success, now));
  }

  async setGoogleLinked(): Promise<void> {
    const r = await this.record();
    r.googleLinked = true;
    await this.store.put("profile", r);
  }

  async getUsername(): Promise<string> {
    return (await this.record()).username;
  }

  /** Email for notifications, only if the user opted in. */
  async getNotificationEmail(): Promise<{ email: string; username: string } | null> {
    const r = await this.record();
    return r.emailOptIn ? { email: r.email, username: r.username } : null;
  }

  // ----- entries -----

  async addEntry(entry: PrivateEntry): Promise<PrivateEntry> {
    await this.record();
    await this.store.put(`entry:${entry.id}`, entry);
    return entry;
  }

  async listEntries(): Promise<PrivateEntry[]> {
    const rows = await this.store.list<PrivateEntry>({ prefix: "entry:" });
    return rows.map(([, e]) => e).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  }

  async deleteEntry(id: string, now: number): Promise<PrivateEntry> {
    const e = await this.store.get<PrivateEntry>(`entry:${id}`);
    if (!e) throw notFound("Entry not found");
    if (isEntryDateLocked(e.date, now)) {
      throw badRequest("That week's leaderboard has already been published; its entries are locked");
    }
    await this.store.delete(`entry:${id}`);
    return e;
  }

  // ----- groups -----

  async listGroups(): Promise<GroupRef[]> {
    return (await this.store.get<GroupRef[]>("groups")) ?? [];
  }

  async addGroup(g: GroupRef): Promise<void> {
    const groups = await this.listGroups();
    if (!groups.some((x) => x.id === g.id)) groups.push(g);
    await this.store.put("groups", groups);
  }

  async removeGroup(id: string): Promise<void> {
    await this.store.put("groups", (await this.listGroups()).filter((g) => g.id !== id));
  }

  // ----- public profile -----

  async getPublicProfile(): Promise<PublicProfile> {
    const r = await this.record();
    const entries = await this.listEntries();
    const full = {
      username: r.username,
      displayName: r.displayName,
      bio: r.bio,
      joinedAt: r.joinedAt,
      totalCents: entries.reduce((s, e) => s + e.amountCents, 0),
      categories: topCategories(sumByCategory(entries), 50),
      groups: await this.listGroups(),
      recentNotes: entries
        .filter((e) => e.note && e.shareNote)
        .slice(0, 10)
        .map((e) => ({ date: e.date, categoryId: e.categoryId, note: e.note, amountCents: e.amountCents })),
    };
    return toPublicProfile(full, r.privacy);
  }
}

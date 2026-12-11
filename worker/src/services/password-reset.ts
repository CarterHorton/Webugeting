import { slidingWindow } from "../../../shared/validation";
import { fromBase64Url, randomId, timingSafeEqual, toBase64Url, utf8 } from "../crypto/encoding";
import { badRequest } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";

/** How long a reset link works. */
export const RESET_TTL_MS = 30 * 60_000;
/** At most this many reset emails per account per hour, so the form can't be used to spam someone. */
export const RESET_EMAILS_PER_HOUR = 3;
const HOUR_MS = 60 * 60_000;

export const INVALID_RESET_LINK = "This reset link is invalid or has expired. Request a new one.";

interface StoredReset {
  /** SHA-256 of the token: the token itself only ever exists in the email. */
  tokenHash: string;
  expiresAt: number;
}

async function sha256(token: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(token))));
}

/**
 * Single-use password reset tokens for one user, kept in that user's encrypted store.
 * Requesting a new link replaces the old one, so only the latest email works.
 */
export class PasswordResetService {
  constructor(private readonly store: EncryptedStore) {}

  /** Counts one reset email; false when this account has had too many this hour. */
  async takeEmailSlot(now: number): Promise<boolean> {
    const sent = slidingWindow((await this.store.get<number[]>("reset:sent")) ?? [], now, RESET_EMAILS_PER_HOUR, HOUR_MS);
    await this.store.put("reset:sent", sent.history);
    return sent.allowed;
  }

  /** Creates a fresh token, replacing any earlier one. */
  async issue(now: number): Promise<string> {
    const token = randomId(32);
    await this.store.put("reset", { tokenHash: await sha256(token), expiresAt: now + RESET_TTL_MS } satisfies StoredReset);
    return token;
  }

  /** Throws 400 unless `token` is the current, unexpired reset token. */
  async verify(token: unknown, now: number): Promise<void> {
    const saved = await this.store.get<StoredReset>("reset");
    if (typeof token !== "string" || token.length < 20 || token.length > 100 || !saved || saved.expiresAt <= now) {
      throw badRequest(INVALID_RESET_LINK);
    }
    if (!timingSafeEqual(fromBase64Url(await sha256(token)), fromBase64Url(saved.tokenHash))) throw badRequest(INVALID_RESET_LINK);
  }

  /** Verifies and uses up the token. */
  async consume(token: unknown, now: number): Promise<void> {
    await this.verify(token, now);
    await this.store.delete("reset");
  }
}

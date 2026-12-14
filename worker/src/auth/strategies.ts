import { decodeIdToken, generateCodeVerifier, generateState, Google } from "arctic";
import { dummyHash, verifyPassword } from "../crypto/password";

/**
 * Passport-style authentication strategies.
 *
 * Passport.js itself is built on Express/Node `http` and server-side sessions, which
 * the Cloudflare Workers runtime does not provide (see QUESTIONS.md A1). We keep the same
 * shape - named strategies with an `authenticate` step that yields success / failure.
 * The Google OAuth handshake is delegated to Arctic (https://github.com/pilcrowonpaper/arctic),
 * a widely used, runtime-agnostic OAuth 2.0 client library.
 */
export type AuthOutcome =
  | { kind: "success"; userId: string; username: string }
  | { kind: "fail"; status: number; message: string };

export interface AuthStrategy<Input> {
  readonly name: string;
  authenticate(input: Input, now: number): Promise<AuthOutcome>;
}

// --------------------------------------------------------------------------------------
// Local strategy: username-or-email + password
// --------------------------------------------------------------------------------------

export interface LocalDeps {
  /** Resolve "@username", "username" or an email address to a user id. */
  findUserId(identifier: string): Promise<string | undefined>;
  /** Null for Google-only accounts, and while this client is locked out (answered like a wrong password). */
  getPasswordHash(userId: string, now: number): Promise<string | null>;
  recordResult(userId: string, success: boolean, now: number): Promise<void>;
  getUsername(userId: string): Promise<string>;
}

const INVALID = { kind: "fail", status: 401, message: "Invalid username/email or password" } as const;

export class LocalStrategy implements AuthStrategy<{ identifier: string; password: string }> {
  readonly name = "local";
  constructor(private readonly deps: LocalDeps) {}

  async authenticate({ identifier, password }: { identifier: string; password: string }, now: number): Promise<AuthOutcome> {
    if (!identifier || !password || password.length > 1024) return INVALID;
    const userId = await this.deps.findUserId(identifier);
    if (!userId) {
      // Spend the same time as a real check so response timing doesn't reveal which accounts exist.
      await verifyPassword(password, await dummyHash());
      return INVALID;
    }
    const hash = await this.deps.getPasswordHash(userId, now);
    const ok = await verifyPassword(password, hash ?? (await dummyHash()));
    const success = ok && hash !== null;
    await this.deps.recordResult(userId, success, now);
    if (!success) return INVALID;
    return { kind: "success", userId, username: await this.deps.getUsername(userId) };
  }
}

// --------------------------------------------------------------------------------------
// Google strategy: OAuth 2.0 authorization code + PKCE via Arctic
// --------------------------------------------------------------------------------------

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
}

const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export class GoogleStrategy {
  readonly name = "google";
  private readonly client: Google;

  constructor(private readonly cfg: GoogleConfig) {
    this.client = new Google(cfg.clientId, cfg.clientSecret, cfg.redirectUri);
  }

  /** Step 1: where to send the browser, plus the values to remember (in a signed cookie) for step 2. */
  begin(): { url: string; state: string; codeVerifier: string } {
    const state = generateState();
    const codeVerifier = generateCodeVerifier();
    const url = this.client.createAuthorizationURL(state, codeVerifier, ["openid", "email"]);
    url.searchParams.set("prompt", "select_account");
    return { url: url.toString(), state, codeVerifier };
  }

  /**
   * Step 2: exchange the code Google sent back for tokens and read the user's identity.
   *
   * The ID token comes straight from Google's token endpoint over TLS, which per
   * OpenID Connect Core 3.1.3.7 lets us rely on TLS instead of verifying its signature.
   * We still check the issuer and audience so a token minted for another app is refused.
   */
  async profile(code: string, codeVerifier: string): Promise<GoogleProfile> {
    const tokens = await this.client.validateAuthorizationCode(code, codeVerifier);
    const claims = decodeIdToken(tokens.idToken()) as Record<string, unknown>;
    if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.has(claims.iss)) {
      throw new Error("Google ID token has an unexpected issuer");
    }
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(this.cfg.clientId)) throw new Error("Google ID token was issued for a different app");
    if (typeof claims.sub !== "string" || typeof claims.email !== "string") {
      throw new Error("Google ID token is missing sub or email");
    }
    return { sub: claims.sub, email: claims.email, emailVerified: claims.email_verified === true };
  }
}

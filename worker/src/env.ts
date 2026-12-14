import type { RateLimiter } from "./auth/rate-limit";
import type { DirectChatDO, GlobalStatsDO, GroupDO, RegistryDO, UserDO } from "./durable";

export interface Env {
  REGISTRY: DurableObjectNamespace<RegistryDO>;
  USERS: DurableObjectNamespace<UserDO>;
  GROUPS: DurableObjectNamespace<GroupDO>;
  GLOBAL_STATS: DurableObjectNamespace<GlobalStatsDO>;
  DIRECT_CHATS: DurableObjectNamespace<DirectChatDO>;

  /** 32 random bytes, base64. Root of all at-rest encryption keys. Secret. */
  MASTER_KEY: string;
  /** >= 32 chars. Signs session cookies. Secret. */
  SESSION_SECRET: string;
  /** Public origin of the site, e.g. https://cachedout.carterbhorton.com (no trailing slash). */
  APP_ORIGIN: string;

  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;

  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;

  ENVIRONMENT?: string;

  /** Per-address limits on /api/auth/* (worker/src/auth/rate-limit.ts). Missing = no limit. */
  AUTH_LIMITER?: RateLimiter;
  SIGNUP_LIMITER?: RateLimiter;
  /** Per-account limits on writes outside /api/auth/. Missing = no limit. */
  WRITE_LIMITER?: RateLimiter;
  MESSAGE_LIMITER?: RateLimiter;
  ENTRY_LIMITER?: RateLimiter;
  SOCIAL_LIMITER?: RateLimiter;
  GROUP_CREATE_LIMITER?: RateLimiter;

  /**
   * One-time secret for claiming the owner role (Admin → "Become owner"). Only works while the
   * app has no owner. Secret; remove it after use if you like.
   */
  ADMIN_BOOTSTRAP_TOKEN?: string;
}

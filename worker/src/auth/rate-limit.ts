import { AppError } from "../errors";
import { clientAddress } from "../http";

/** The part of Cloudflare's Workers Rate Limiting binding we use. */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface AuthLimiters {
  /** Every POST under /api/auth/ except sign-out (sign-in, sign-up, password reset). */
  AUTH_LIMITER?: RateLimiter;
  /** Creating an account (password or Google). */
  SIGNUP_LIMITER?: RateLimiter;
}

/** 127.0.0.1, or ::1 (which clientAddress reports as its /64). */
const isLoopback = (ip: string) => ip === "127.0.0.1" || ip === "0:0:0:0::/64";

const SIGNUP_PATHS = new Set(["/api/auth/register", "/api/auth/google/complete"]);

/** One answer for every limit, so a 429 says nothing about which rule or account it hit. */
export const TOO_MANY_ATTEMPTS = "Too many requests. Wait a minute and try again.";

/**
 * Per-address limits on sign-in style requests, so one script can't guess passwords across
 * many accounts or create accounts in bulk. Counted per address, never per account, so the
 * answer reveals nothing about which accounts exist. Skipped when a limiter isn't configured,
 * and for loopback or unknown addresses (local development and tests).
 */
export async function enforceAuthLimits(request: Request, pathname: string, limiters: AuthLimiters): Promise<void> {
  if (request.method !== "POST" || !pathname.startsWith("/api/auth/") || pathname.startsWith("/api/auth/logout")) return;
  const ip = clientAddress(request);
  if (!ip || isLoopback(ip)) return;
  const checks = [limiters.AUTH_LIMITER, SIGNUP_PATHS.has(pathname) ? limiters.SIGNUP_LIMITER : undefined];
  for (const limiter of checks) {
    if (limiter && !(await limiter.limit({ key: ip })).success) throw new AppError(429, TOO_MANY_ATTEMPTS);
  }
}

export interface WriteLimiters {
  /** Every write (POST, PUT, PATCH, DELETE) outside /api/auth/. */
  WRITE_LIMITER?: RateLimiter;
  /** Sending a DM or group chat message over HTTP. */
  MESSAGE_LIMITER?: RateLimiter;
  /** Adding or deleting earnings entries. */
  ENTRY_LIMITER?: RateLimiter;
  /** Friend requests, blocks, group invites and joining groups. */
  SOCIAL_LIMITER?: RateLimiter;
  /** Creating a group. */
  GROUP_CREATE_LIMITER?: RateLimiter;
}

type WriteKind = Exclude<keyof WriteLimiters, "WRITE_LIMITER">;

const ID = "[^/]+";
const WRITE_RULES: Array<[method: string, path: RegExp, limiter: WriteKind]> = [
  ["POST", new RegExp(`^/api/dms/${ID}/messages$`), "MESSAGE_LIMITER"],
  ["POST", new RegExp(`^/api/groups/${ID}/messages$`), "MESSAGE_LIMITER"],
  ["POST", /^\/api\/me\/entries$/, "ENTRY_LIMITER"],
  ["DELETE", new RegExp(`^/api/me/entries/${ID}$`), "ENTRY_LIMITER"],
  ["POST", /^\/api\/friends\/requests$/, "SOCIAL_LIMITER"],
  ["POST", new RegExp(`^/api/friends/requests/${ID}/accept$`), "SOCIAL_LIMITER"],
  ["POST", /^\/api\/blocks$/, "SOCIAL_LIMITER"],
  ["POST", new RegExp(`^/api/groups/${ID}/invite$`), "SOCIAL_LIMITER"],
  ["POST", new RegExp(`^/api/groups/${ID}/invite-friend$`), "SOCIAL_LIMITER"],
  ["POST", new RegExp(`^/api/invites/${ID}/join$`), "SOCIAL_LIMITER"],
  ["POST", new RegExp(`^/api/me/group-invites/${ID}/accept$`), "SOCIAL_LIMITER"],
  ["POST", /^\/api\/groups$/, "GROUP_CREATE_LIMITER"],
];

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Per-account limits on everything that writes outside /api/auth/ (which enforceAuthLimits
 * covers). Counted per signed-in account, or per address when there is no session cookie.
 * Each write counts toward WRITE_LIMITER, and spam-prone writes also toward their own,
 * stricter limiter. Skipped when a limiter isn't configured, and for loopback or unknown
 * addresses (local development and the smoke test).
 */
export async function enforceWriteLimits(
  request: Request,
  pathname: string,
  userId: string | null,
  limiters: WriteLimiters,
): Promise<void> {
  if (!WRITE_METHODS.has(request.method) || !pathname.startsWith("/api/") || pathname.startsWith("/api/auth/")) return;
  const ip = clientAddress(request);
  if (!ip || isLoopback(ip)) return;
  const key = userId ? `u:${userId}` : `ip:${ip}`;
  const rule = WRITE_RULES.find(([method, path]) => method === request.method && path.test(pathname));
  const checks = [limiters.WRITE_LIMITER, rule ? limiters[rule[2]] : undefined];
  for (const limiter of checks) {
    if (limiter && !(await limiter.limit({ key })).success) throw new AppError(429, TOO_MANY_ATTEMPTS);
  }
}

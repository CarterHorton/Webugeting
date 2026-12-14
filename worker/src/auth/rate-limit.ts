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

const SIGNUP_PATHS = new Set(["/api/auth/register", "/api/auth/google/complete"]);

export const TOO_MANY_ATTEMPTS = "Too many attempts from your network. Wait a minute and try again.";

/**
 * Per-address limits on sign-in style requests, so one script can't guess passwords across
 * many accounts or create accounts in bulk. Counted per address, never per account, so the
 * answer reveals nothing about which accounts exist. Skipped when a limiter isn't configured,
 * and for loopback or unknown addresses (local development and tests).
 */
export async function enforceAuthLimits(request: Request, pathname: string, limiters: AuthLimiters): Promise<void> {
  if (request.method !== "POST" || !pathname.startsWith("/api/auth/") || pathname.startsWith("/api/auth/logout")) return;
  const ip = clientAddress(request);
  if (!ip || ip === "127.0.0.1" || ip.startsWith("0:0:0:0::")) return;
  const checks = [limiters.AUTH_LIMITER, SIGNUP_PATHS.has(pathname) ? limiters.SIGNUP_LIMITER : undefined];
  for (const limiter of checks) {
    if (limiter && !(await limiter.limit({ key: ip })).success) throw new AppError(429, TOO_MANY_ATTEMPTS);
  }
}

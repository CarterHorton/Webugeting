/** Login throttling per account: after MAX_FAILURES wrong passwords, lock for LOCK_MS. */
export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60_000;

export interface LoginState {
  failures: number;
  lockedUntil: number;
}

export const INITIAL_LOGIN_STATE: LoginState = { failures: 0, lockedUntil: 0 };

export function isLocked(s: LoginState, now: number): boolean {
  return s.lockedUntil > now;
}

export function nextLoginState(s: LoginState, success: boolean, now: number): LoginState {
  if (success) return INITIAL_LOGIN_STATE;
  // A lock that has expired starts a fresh count.
  const failures = (s.lockedUntil && s.lockedUntil <= now ? 0 : s.failures) + 1;
  if (failures >= MAX_FAILURES) return { failures, lockedUntil: now + LOCK_MS };
  return { failures, lockedUntil: 0 };
}

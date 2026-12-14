/**
 * Login throttling, kept per account *and per client address*.
 *
 * After MAX_FAILURES wrong passwords from one address, that address is locked out of that
 * account for LOCK_MS. Other addresses (the real owner's phone, home Wi-Fi) are not, so a
 * stranger who knows a username can't lock its owner out. A locked attempt gets the same
 * answer as a wrong password, so throttling never reveals that an account exists.
 */
export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60_000;
/** Most addresses remembered per account; the stalest are dropped first. */
export const MAX_TRACKED_CLIENTS = 100;

export interface LoginState {
  failures: number;
  lockedUntil: number;
  /** When the last wrong password came in; a quiet LOCK_MS starts a fresh count. */
  lastFailureAt: number;
}

/** Per-client login state for one account, keyed by a keyed hash of the client's address. */
export type LoginBook = Record<string, LoginState>;

export const INITIAL_LOGIN_STATE: LoginState = { failures: 0, lockedUntil: 0, lastFailureAt: 0 };

export function isLocked(s: LoginState, now: number): boolean {
  return s.lockedUntil > now;
}

export function nextLoginState(s: LoginState, success: boolean, now: number): LoginState {
  if (success) return INITIAL_LOGIN_STATE;
  // An expired lock, or a long enough pause, starts a fresh count.
  const stale = (s.lockedUntil !== 0 && s.lockedUntil <= now) || (s.lastFailureAt !== 0 && now - s.lastFailureAt >= LOCK_MS);
  const failures = (stale ? 0 : s.failures) + 1;
  if (failures >= MAX_FAILURES) return { failures, lockedUntil: now + LOCK_MS, lastFailureAt: now };
  return { failures, lockedUntil: 0, lastFailureAt: now };
}

export function isClientLocked(book: LoginBook, client: string, now: number): boolean {
  const s = book[client];
  return s !== undefined && isLocked(s, now);
}

/** Records one attempt from `client`, forgetting entries that no longer matter. */
export function recordAttempt(book: LoginBook, client: string, success: boolean, now: number): LoginBook {
  const next: LoginBook = { ...book };
  const s = nextLoginState(next[client] ?? INITIAL_LOGIN_STATE, success, now);
  if (s.failures === 0) delete next[client];
  else next[client] = s;
  const live = Object.entries(next).filter(([, v]) => isLocked(v, now) || now - v.lastFailureAt < LOCK_MS);
  live.sort(([, a], [, b]) => b.lastFailureAt - a.lastFailureAt);
  return Object.fromEntries(live.slice(0, MAX_TRACKED_CLIENTS));
}

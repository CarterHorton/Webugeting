import { isDefaultCategory } from "../../shared/categories";
import { validateEmail } from "../../shared/email";
import { INCOME_CATEGORY_ID, validateIncomeInput } from "../../shared/income";
import { checkPassword } from "../../shared/password";
import { addDays, isValidIsoDate, toIsoDate } from "../../shared/time";
import { isOnboardingStep, type OnboardingStep } from "../../shared/onboarding";
import { canAct, canGrant, canReviewConversation, isDiscoverable, isRole, isStaff, ROLES, validateReason, type Role, type StaffAction } from "../../shared/roles";
import { cleanReportText, validateReportInput } from "../../shared/reports";
import type { AuditEntry, ChatMessage, ChatReport, PrivateEntry } from "../../shared/types";
import type { BudgetStanding } from "../../shared/privacy";
import type { GroupRef } from "./services/user-service";
import { normalizeUsername, validateNewUsername, validateUsername } from "../../shared/username";
import { validateEntryInput, validateGroupInput } from "../../shared/validation";
import { clearSessionCookie, createSessionCookie, readSession, type Session } from "./auth/session";
import { GoogleStrategy, LocalStrategy } from "./auth/strategies";
import { enforceAuthLimits, enforceWriteLimits } from "./auth/rate-limit";
import { decryptJson, encryptJson } from "./crypto/aes";
import { fromBase64Url, randomId, timingSafeEqual, toBase64Url, utf8 } from "./crypto/encoding";
import { deriveAesKey, deriveHmacKey, emailIndexKey, importMasterKey } from "./crypto/keys";
import { hashPassword, verifyPassword } from "./crypto/password";
import { blindIndex, signToken, verifyToken } from "./crypto/tokens";
import type { Env } from "./env";
import { emailSenderFor, googleOnlyResetEmail, passwordResetEmail, reportEmail } from "./email";
import { AppError, badRequest, unwrap } from "./errors";
import { assertSameOrigin, clientAddress, errorResponse, json, parseCookies, readJson, redirect, serializeCookie } from "./http";
import { Router, type Params } from "./router";
import { checkDeletionConfirmation } from "./services/account-deletion";
import { globalContributionCents } from "./services/global-stats-service";
import { RESET_TTL_MS } from "./services/password-reset";
import { acceptFriendRequest, blockUser, sendFriendRequest, severFriendship, unblockUser, type SocialPort } from "./services/friend-flows";
import { directChatName } from "./services/direct-chat-service";
import type { IncomingResult, Person } from "./services/social-service";
import { resendSpendingSplit, syncUserSpending } from "./spending-sync";

interface Ctx {
  request: Request;
  env: Env;
  url: URL;
  now: number;
  session: Session | null;
  /** Runs work after the response is sent (e.g. emails), so timing reveals nothing. */
  waitUntil: (p: Promise<unknown>) => void;
}

// ---------------------------------------------------------------------------------
// Durable Object stubs
// ---------------------------------------------------------------------------------
const registry = (env: Env) => env.REGISTRY.get(env.REGISTRY.idFromName("global"));
const globalStats = (env: Env) => env.GLOBAL_STATS.get(env.GLOBAL_STATS.idFromName("global"));
const userObj = (env: Env, userId: string) => env.USERS.get(env.USERS.idFromName(userId));
const groupObj = (env: Env, groupId: string) => env.GROUPS.get(env.GROUPS.idFromName(groupId));
const dmObj = (env: Env, a: string, b: string) => env.DIRECT_CHATS.get(env.DIRECT_CHATS.idFromName(directChatName(a, b)));

// ---------------------------------------------------------------------------------
// Derived keys (cached per isolate)
// ---------------------------------------------------------------------------------
interface Keys {
  emailIndex: CryptoKey;
  googleIndex: CryptoKey;
  pending: CryptoKey;
  oauthState: CryptoKey;
  loginClient: CryptoKey;
}
let keyCache: { master: string; keys: Promise<Keys> } | undefined;
function keys(env: Env): Promise<Keys> {
  if (!keyCache || keyCache.master !== env.MASTER_KEY) {
    keyCache = {
      master: env.MASTER_KEY,
      keys: (async () => {
        const m = await importMasterKey(env.MASTER_KEY);
        return {
          emailIndex: await emailIndexKey(m),
          googleIndex: await deriveHmacKey(m, "google-index"),
          pending: await deriveAesKey(m, "pending-signup"),
          oauthState: await deriveHmacKey(m, "oauth-state"),
          loginClient: await deriveHmacKey(m, "login-client"),
        };
      })(),
    };
  }
  return keyCache.keys;
}

const isSecure = (env: Env) => env.APP_ORIGIN.startsWith("https://");

/**
 * Who is trying a password, for the per-client login lockout: a keyed hash of the caller's
 * address (IPv6 cut to its /64), so no address is ever stored.
 */
async function loginClient(env: Env, request: Request): Promise<string> {
  return blindIndex((await keys(env)).loginClient, clientAddress(request) ?? "unknown");
}
const ID_RE = /^[A-Za-z0-9_-]{10,64}$/;

/**
 * The signed cookie proves who the user was. The account must also still exist and the
 * cookie's session version must be current, so deleting the account or resetting the
 * password ends every older session at once, on every device.
 */
async function requireSession(ctx: Ctx): Promise<Session> {
  if (!ctx.session) throw new AppError(401, "Please sign in");
  if (!(await unwrap(userObj(ctx.env, ctx.session.userId).isSessionValid(ctx.session.version)))) throw new AppError(401, "Please sign in");
  return ctx.session;
}

function requireId(params: Params, key: string): string {
  const v = params[key];
  if (!v || !ID_RE.test(v)) throw new AppError(404, "Not found");
  return v;
}

/** A new session cookie, stamped with the account's current session version. */
async function sessionCookie(env: Env, s: Omit<Session, "version">, now: number, version?: number): Promise<string> {
  const v = version ?? (await unwrap(userObj(env, s.userId).sessionVersion()));
  return createSessionCookie(env.SESSION_SECRET, { ...s, version: v }, now, isSecure(env));
}

async function startSession(ctx: Ctx, s: Omit<Session, "version">, body: unknown, status = 200, version?: number): Promise<Response> {
  const cookie = await sessionCookie(ctx.env, s, ctx.now, version);
  return json(body, { status, headers: { "Set-Cookie": cookie } });
}

// ---------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------
export const router = new Router<Ctx>();

router.on("GET", "/api/health", async () => json({ ok: true }));

// ----- auth: local -----

router.on("POST", "/api/auth/register", async (ctx) => {
  const body = await readJson(ctx.request);
  const username = validateNewUsername(String(body.username ?? ""));
  if (!username.ok) throw badRequest(username.error);
  const email = validateEmail(String(body.email ?? ""));
  if (!email.ok) throw badRequest(email.error);
  const password = String(body.password ?? "");
  const problems = checkPassword(password, { username: username.value, email: email.value });
  if (problems.length) throw badRequest("Password is not strong enough", problems);

  const k = await keys(ctx.env);
  const claim = { userId: randomId(), username: username.value, emailIndex: await blindIndex(k.emailIndex, email.value) };
  const passwordHash = await hashPassword(password);
  await unwrap(registry(ctx.env).claimAccount(claim));
  try {
    await unwrap(
      userObj(ctx.env, claim.userId).create({
        userId: claim.userId,
        username: claim.username,
        email: email.value,
        passwordHash,
        googleLinked: false,
        emailOptIn: body.emailOptIn === true,
        now: ctx.now,
      }),
    );
  } catch (e) {
    await unwrap(registry(ctx.env).releaseAccount(claim));
    throw e;
  }
  const me = await unwrap(userObj(ctx.env, claim.userId).getMe());
  return startSession(ctx, { userId: claim.userId, username: claim.username }, me, 201);
});

router.on("POST", "/api/auth/login", async (ctx) => {
  const body = await readJson(ctx.request);
  const env = ctx.env;
  const client = await loginClient(env, ctx.request);
  const strategy = new LocalStrategy({
    findUserId: async (identifier) => {
      const id = identifier.trim();
      if (id.includes("@") && !id.startsWith("@")) {
        const email = validateEmail(id);
        if (!email.ok) return undefined;
        return unwrap(registry(env).lookupEmail(await blindIndex((await keys(env)).emailIndex, email.value)));
      }
      return unwrap(registry(env).lookupUsername(normalizeUsername(id)));
    },
    getPasswordHash: (userId, now) => unwrap(userObj(env, userId).getPasswordHash(now, client)),
    recordResult: (userId, ok, now) => unwrap(userObj(env, userId).recordLoginResult(ok, now, client)),
    getUsername: async (userId) => (await unwrap(userObj(env, userId).getMe())).username,
  });
  const outcome = await strategy.authenticate(
    { identifier: String(body.identifier ?? ""), password: String(body.password ?? "") },
    ctx.now,
  );
  if (outcome.kind === "fail") throw new AppError(outcome.status, outcome.message);
  const me = await unwrap(userObj(env, outcome.userId).getMe());
  return startSession(ctx, { userId: outcome.userId, username: outcome.username }, me);
});

// ----- password reset -----

/**
 * Always answers the same way, whether or not the email has an account, and sends the
 * email after responding, so neither the reply nor its timing reveals who is registered.
 */
router.on("POST", "/api/auth/forgot-password", async (ctx) => {
  const email = validateEmail(String((await readJson(ctx.request)).email ?? ""));
  if (!email.ok) throw badRequest(email.error);
  const env = ctx.env;
  const now = ctx.now;
  ctx.waitUntil(
    (async () => {
      const userId = await unwrap(registry(env).lookupEmail(await blindIndex((await keys(env)).emailIndex, email.value)));
      if (!userId) return;
      const req = await unwrap(userObj(env, userId).requestPasswordReset(now));
      if (req.kind === "throttled") return;
      const msg =
        req.kind === "link"
          ? passwordResetEmail(req.email, req.username, resetUrl(env, userId, req.token), RESET_TTL_MS / 60_000)
          : googleOnlyResetEmail(req.email, req.username, `${env.APP_ORIGIN}/login`);
      await emailSenderFor(env).send(msg);
    })().catch((e) => console.error("password reset email failed", e instanceof Error ? e.message : "unknown")),
  );
  return json({ ok: true });
});

/** The token goes in the URL fragment, which browsers never send to servers or in Referer headers. */
function resetUrl(env: Env, userId: string, token: string): string {
  return `${env.APP_ORIGIN}/reset-password#u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token)}`;
}

function resetTarget(body: Record<string, unknown>): string {
  if (typeof body.userId !== "string" || !ID_RE.test(body.userId)) throw badRequest("This reset link is invalid or has expired. Request a new one.");
  return body.userId;
}

router.on("POST", "/api/auth/reset-password/check", async (ctx) => {
  const body = await readJson(ctx.request);
  const { username } = await unwrap(userObj(ctx.env, resetTarget(body)).checkPasswordReset(body.token, ctx.now));
  return json({ username });
});

router.on("POST", "/api/auth/reset-password", async (ctx) => {
  const body = await readJson(ctx.request);
  const userId = resetTarget(body);
  const user = userObj(ctx.env, userId);
  const { username, email } = await unwrap(user.checkPasswordReset(body.token, ctx.now));
  const password = String(body.password ?? "");
  const problems = checkPassword(password, { username, email });
  if (problems.length) throw badRequest("Password is not strong enough", problems);
  const version = await unwrap(user.completePasswordReset(body.token, await hashPassword(password), ctx.now));
  // Every older session is now rejected; also close their live chat connections so those
  // screens sign out right away instead of on their next request.
  ctx.waitUntil(disconnectEverywhere(ctx.env, userId));
  const me = await unwrap(user.getMe());
  return startSession(ctx, { userId, username }, me, 200, version);
});

async function disconnectEverywhere(env: Env, userId: string): Promise<void> {
  try {
    const { groupIds, peerIds } = await unwrap(userObj(env, userId).liveConnectionTargets());
    await Promise.all([
      ...groupIds.map((id) => unwrap(groupObj(env, id).disconnectUser(userId))),
      ...peerIds.map((peer) => unwrap(env.DIRECT_CHATS.get(env.DIRECT_CHATS.idFromName(directChatName(userId, peer))).disconnectUser(userId))),
    ]);
  } catch (e) {
    // The sessions are already revoked; this only speeds up what those screens show.
    console.error("closing live connections failed", e instanceof Error ? e.message : "unknown");
  }
}

/** "Log out of all devices": every session ends, this one included. */
router.on("POST", "/api/auth/logout-everywhere", async (ctx) => {
  const s = await requireSession(ctx);
  await unwrap(userObj(ctx.env, s.userId).revokeSessions());
  ctx.waitUntil(disconnectEverywhere(ctx.env, s.userId));
  return json({ ok: true }, { headers: { "Set-Cookie": clearSessionCookie(isSecure(ctx.env)) } });
});

router.on("POST", "/api/auth/logout", async (ctx) =>
  json({ ok: true }, { headers: { "Set-Cookie": clearSessionCookie(isSecure(ctx.env)) } }),
);

router.on("GET", "/api/auth/username-available", async (ctx) => {
  const v = validateNewUsername(ctx.url.searchParams.get("username") ?? "");
  if (!v.ok) return json({ available: false, reason: v.error });
  return json({ available: await unwrap(registry(ctx.env).isUsernameAvailable(v.value)) });
});

// ----- auth: Google -----

const OAUTH_COOKIE = "wb_oauth";
const PENDING_COOKIE = "wb_pending";

function googleStrategy(env: Env): GoogleStrategy {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new AppError(501, "Google sign-in is not configured");
  return new GoogleStrategy({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: `${env.APP_ORIGIN}/api/auth/google/callback`,
  });
}

router.on("GET", "/api/auth/google", async (ctx) => {
  const google = googleStrategy(ctx.env);
  const mode = ctx.url.searchParams.get("mode") === "link" ? "link" : "login";
  if (mode === "link") await requireSession(ctx);
  const { url, state, codeVerifier } = google.begin();
  // state + PKCE verifier ride in a short-lived signed cookie scoped to the OAuth routes.
  const token = await signToken((await keys(ctx.env)).oauthState, {
    state,
    verifier: codeVerifier,
    mode,
    uid: ctx.session?.userId ?? null,
    exp: ctx.now + 10 * 60_000,
  });
  const cookie = serializeCookie(OAUTH_COOKIE, token, { path: "/api/auth/google", maxAgeSeconds: 600, secure: isSecure(ctx.env) });
  return redirect(url, [cookie]);
});

router.on("GET", "/api/auth/google/callback", async (ctx) => {
  const env = ctx.env;
  const google = googleStrategy(env);
  const k = await keys(env);
  const clearOauth = serializeCookie(OAUTH_COOKIE, "", { path: "/api/auth/google", maxAgeSeconds: 0, secure: isSecure(env) });
  const fail = (reason: string) => redirect(`/login?error=${encodeURIComponent(reason)}`, [clearOauth]);

  const saved = await verifyToken<{ state: string; verifier: string; mode: string; uid: string | null; exp: number }>(
    k.oauthState,
    parseCookies(ctx.request.headers.get("Cookie"))[OAUTH_COOKIE],
    ctx.now,
  );
  const code = ctx.url.searchParams.get("code");
  if (!saved || !code || saved.state !== ctx.url.searchParams.get("state")) return fail("google_state");

  let profile;
  try {
    profile = await google.profile(code, saved.verifier);
  } catch (e) {
    console.error(e);
    return fail("google_failed");
  }
  const googleIndex = await blindIndex(k.googleIndex, profile.sub);

  if (saved.mode === "link") {
    const session = ctx.session && (await unwrap(userObj(env, ctx.session.userId).isSessionValid(ctx.session.version))) ? ctx.session : null;
    if (!session || session.userId !== saved.uid) return fail("google_link_session");
    await unwrap(registry(env).linkGoogle(googleIndex, session.userId));
    await unwrap(userObj(env, session.userId).setGoogleLinked(googleIndex));
    return redirect("/settings?linked=google", [clearOauth]);
  }

  const existing = await unwrap(registry(env).lookupGoogle(googleIndex));
  if (existing) {
    const me = await unwrap(userObj(env, existing).getMe());
    const cookie = await sessionCookie(env, { userId: existing, username: me.username }, ctx.now);
    return redirect("/dashboard", [clearOauth, cookie]);
  }
  if (!profile.emailVerified) return fail("google_unverified");
  const email = validateEmail(profile.email);
  if (!email.ok) return fail("google_email");
  // Never auto-link by email: the existing account's email was never verified by us,
  // so auto-linking would let someone pre-register a victim's address and take over.
  if (await unwrap(registry(env).lookupEmail(await blindIndex(k.emailIndex, email.value)))) {
    return fail("email_in_use");
  }
  const pendingPayload = { sub: profile.sub, email: email.value, exp: ctx.now + 15 * 60_000 };
  const pending = toBase64Url(await encryptJson(k.pending, pendingPayload, PENDING_COOKIE));
  const pendingCookie = serializeCookie(PENDING_COOKIE, pending, { path: "/api/auth", maxAgeSeconds: 900, secure: isSecure(env) });
  return redirect("/choose-username", [clearOauth, pendingCookie]);
});

router.on("POST", "/api/auth/google/complete", async (ctx) => {
  const env = ctx.env;
  const k = await keys(env);
  const raw = parseCookies(ctx.request.headers.get("Cookie"))[PENDING_COOKIE];
  let pending: { sub: string; email: string; exp: number } | null;
  try {
    pending = raw ? await decryptJson(k.pending, fromBase64Url(raw), PENDING_COOKIE) : null;
  } catch {
    pending = null;
  }
  if (!pending || pending.exp <= ctx.now) throw new AppError(400, "Your Google sign-in expired. Please try again.");

  const body = await readJson(ctx.request);
  const username = validateNewUsername(String(body.username ?? ""));
  if (!username.ok) throw badRequest(username.error);
  const claim = {
    userId: randomId(),
    username: username.value,
    emailIndex: await blindIndex(k.emailIndex, pending.email),
    googleIndex: await blindIndex(k.googleIndex, pending.sub),
  };
  await unwrap(registry(env).claimAccount(claim));
  try {
    await unwrap(
      userObj(env, claim.userId).create({
        userId: claim.userId,
        username: claim.username,
        email: pending.email,
        passwordHash: null,
        googleLinked: true,
        googleIndex: claim.googleIndex,
        emailOptIn: body.emailOptIn === true,
        now: ctx.now,
      }),
    );
  } catch (e) {
    await unwrap(registry(env).releaseAccount(claim));
    throw e;
  }
  const me = await unwrap(userObj(env, claim.userId).getMe());
  const headers = new Headers();
  headers.append("Set-Cookie", await sessionCookie(env, { userId: claim.userId, username: claim.username }, ctx.now));
  headers.append("Set-Cookie", serializeCookie(PENDING_COOKIE, "", { path: "/api/auth", maxAgeSeconds: 0, secure: isSecure(env) }));
  return json(me, { status: 201, headers });
});

// ----- me -----

router.on("GET", "/api/me", async (ctx) => {
  const s = await requireSession(ctx);
  return json(await unwrap(userObj(ctx.env, s.userId).getMe()));
});

router.on("PATCH", "/api/me", async (ctx) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  const user = userObj(ctx.env, s.userId);
  const before = (await unwrap(user.getMe())).privacy.showSpendingTotals.members;
  const me = await unwrap(user.updateProfile(body));
  // Budget challenges see the split by category only while this is on (shared/privacy.ts).
  if (me.privacy.showSpendingTotals.members !== before) await resendSpendingSplit(ctx.env, s.userId, ctx.now);
  return json(me);
});

/**
 * Permanently deletes the account and everything tied to it (see services/account-deletion.ts).
 * The login is freed and every session ends immediately; the rest is purged in the background.
 */
router.on("DELETE", "/api/me", async (ctx) => {
  const s = await requireSession(ctx);
  const user = userObj(ctx.env, s.userId);
  const me = await unwrap(user.getMe());
  const password = checkDeletionConfirmation(await readJson(ctx.request), me.username, me.hasPassword);
  if (password !== null) {
    const client = await loginClient(ctx.env, ctx.request);
    const hash = await unwrap(user.getPasswordHash(ctx.now, client));
    const ok = hash !== null && (await verifyPassword(password, hash));
    await unwrap(user.recordLoginResult(ok, ctx.now, client));
    // 403, not 401: the session is fine, and the browser treats 401 as "signed out".
    if (!ok) throw new AppError(403, "That password is not right");
  }
  await unwrap(user.deleteAccount(s.userId, ctx.now));
  return json({ ok: true }, { headers: { "Set-Cookie": clearSessionCookie(isSecure(ctx.env)) } });
});

// ----- onboarding (docs/ONBOARDING.md) -----

function onboardingStep(params: Params): OnboardingStep {
  const step = params.step;
  if (!isOnboardingStep(step)) throw new AppError(404, "Not found");
  return step;
}

router.on("GET", "/api/me/onboarding", async (ctx) => {
  const s = await requireSession(ctx);
  return json(await unwrap(userObj(ctx.env, s.userId).onboardingView()));
});

router.on("PUT", "/api/me/onboarding/:step", async (ctx, params) => {
  const s = await requireSession(ctx);
  const step = onboardingStep(params);
  return json(await unwrap(userObj(ctx.env, s.userId).saveOnboardingStep(step, await readJson(ctx.request))));
});

router.on("POST", "/api/me/onboarding/:step/skip", async (ctx, params) => {
  const s = await requireSession(ctx);
  return json(await unwrap(userObj(ctx.env, s.userId).skipOnboardingStep(onboardingStep(params))));
});

router.on("POST", "/api/me/onboarding/finish", async (ctx) => {
  const s = await requireSession(ctx);
  return json(await unwrap(userObj(ctx.env, s.userId).finishOnboarding(ctx.now)));
});

router.on("GET", "/api/me/entries", async (ctx) => {
  const s = await requireSession(ctx);
  return json(await unwrap(userObj(ctx.env, s.userId).listEntries()));
});

router.on("POST", "/api/me/entries", async (ctx) => {
  const s = await requireSession(ctx);
  const env = ctx.env;
  const body = await readJson(ctx.request);
  // Private "Job / other income": stored only in the user's own object. Never sent to a group or global stats.
  if (body.kind === "income") {
    const v = validateIncomeInput(body, ctx.now);
    if (!v.ok) throw badRequest(v.error);
    const entry: PrivateEntry = {
      id: randomId(),
      kind: "income",
      ...v.value,
      categoryId: INCOME_CATEGORY_ID,
      shareNote: false,
      groupIds: [],
      createdAt: ctx.now,
    };
    await unwrap(userObj(env, s.userId).addEntry(entry));
    return json({ entry, errors: [] }, { status: 201 });
  }
  const groupIds = Array.isArray(body.groupIds) ? [...new Set(body.groupIds.filter((g): g is string => typeof g === "string"))] : [];
  if (groupIds.length > 20) throw badRequest("Too many groups selected");

  // Base validation; custom (group-defined) categories are checked by each group.
  const categoryId = String(body.categoryId ?? "");
  const custom = !isDefaultCategory(categoryId) && categoryId.startsWith("c-") ? [{ id: categoryId, label: categoryId }] : [];
  if (custom.length && groupIds.length === 0) throw badRequest("Group categories can only be used when sharing with that group");
  const v = validateEntryInput(body, ctx.now, { customCategories: custom });
  if (!v.ok) throw badRequest(v.error);

  const mine = new Set((await unwrap(userObj(env, s.userId).listGroups())).map((g) => g.id));
  const id = randomId();
  const accepted: string[] = [];
  const errors: string[] = [];
  for (const gid of groupIds) {
    if (!mine.has(gid)) {
      errors.push("You are not a member of one of the selected groups");
      continue;
    }
    const r = await groupObj(env, gid).addEntry(s, { ...v.value, id, createdAt: ctx.now }, ctx.now);
    if (r.ok) accepted.push(gid);
    else errors.push(r.error);
  }
  if (groupIds.length > 0 && accepted.length === 0) throw badRequest("The entry was not accepted by any group", errors);

  const entry: PrivateEntry = { id, ...v.value, groupIds: accepted, createdAt: ctx.now };
  await unwrap(userObj(env, s.userId).addEntry(entry));
  // Private entries stay private: only entries shared with a group feed the (anonymous) global stats.
  if (accepted.length > 0) await unwrap(globalStats(env).record(entry.categoryId, globalContributionCents(entry), entry.date, 1));
  return json({ entry, errors }, { status: 201 });
});

router.on("DELETE", "/api/me/entries/:id", async (ctx, params) => {
  const s = await requireSession(ctx);
  const env = ctx.env;
  const id = requireId(params, "id");
  const entry = await unwrap(userObj(env, s.userId).deleteEntry(id, ctx.now));
  for (const gid of entry.groupIds) await unwrap(groupObj(env, gid).removeEntry(s.userId, id, ctx.now));
  if (entry.groupIds.length > 0) await unwrap(globalStats(env).record(entry.categoryId, -globalContributionCents(entry), entry.date, -1));
  return json({ ok: true });
});

// ----- personal budgeting: spending ledger (docs/BUDGET_CHALLENGE.md §2-3) -----
// Spending stays in the user's own object: it never goes to groups, profiles or global stats here.

function requireDate(params: Params, key: string): string {
  const v = params[key];
  if (!v || !isValidIsoDate(v)) throw new AppError(404, "Not found");
  return v;
}

const SUBCATEGORY_ID_RE = /^p-[a-z0-9-]{1,40}$/;

router.on("GET", "/api/me/spending/entries", async (ctx) => {
  const s = await requireSession(ctx);
  const range = { startDate: ctx.url.searchParams.get("from") ?? "", endDate: ctx.url.searchParams.get("to") ?? "" };
  return json(await unwrap(userObj(ctx.env, s.userId).spendingLedger(range)));
});

// Every change to a date is then sent to the user's budget challenges, filtered to what each
// counts (spending-sync.ts). Nothing else about spending reaches a group.

router.on("POST", "/api/me/spending/entries", async (ctx) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  const entry = await unwrap(userObj(ctx.env, s.userId).addSpending(body, randomId(), ctx.now));
  await syncUserSpending(ctx.env, s.userId, [entry.date], ctx.now);
  return json(entry, { status: 201 });
});

router.on("DELETE", "/api/me/spending/entries/:date/:id", async (ctx, params) => {
  const s = await requireSession(ctx);
  const date = requireDate(params, "date");
  await unwrap(userObj(ctx.env, s.userId).deleteSpending(date, requireId(params, "id"), ctx.now));
  await syncUserSpending(ctx.env, s.userId, [date], ctx.now);
  return json({ ok: true });
});

/** "No counted spending today": one per date, locked with the week like entries. */
router.on("POST", "/api/me/check-ins", async (ctx) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  const checkIn = await unwrap(userObj(ctx.env, s.userId).checkIn(String(body.date ?? ""), ctx.now));
  await syncUserSpending(ctx.env, s.userId, [checkIn.date], ctx.now);
  return json(checkIn, { status: 201 });
});

router.on("DELETE", "/api/me/check-ins/:date", async (ctx, params) => {
  const s = await requireSession(ctx);
  const date = requireDate(params, "date");
  await unwrap(userObj(ctx.env, s.userId).removeCheckIn(date, ctx.now));
  await syncUserSpending(ctx.env, s.userId, [date], ctx.now);
  return json({ ok: true });
});

router.on("GET", "/api/me/spending/setup", async (ctx) => {
  const s = await requireSession(ctx);
  return json(await unwrap(userObj(ctx.env, s.userId).spendingSetup()));
});

router.on("POST", "/api/me/spending/subcategories", async (ctx) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  return json(await unwrap(userObj(ctx.env, s.userId).addSpendingSubcategory({ label: body.label, parentId: body.parentId })), { status: 201 });
});

router.on("DELETE", "/api/me/spending/subcategories/:id", async (ctx, params) => {
  const s = await requireSession(ctx);
  const id = params.id ?? "";
  if (!SUBCATEGORY_ID_RE.test(id)) throw new AppError(404, "Not found");
  await unwrap(userObj(ctx.env, s.userId).removeSpendingSubcategory(id));
  return json({ ok: true });
});

router.on("PUT", "/api/me/spending/essentials", async (ctx) => {
  const s = await requireSession(ctx);
  return json(await unwrap(userObj(ctx.env, s.userId).setSpendingEssentials(await readJson(ctx.request))));
});

/** The private monthly budget (shared/monthly-budget.ts): `{ amountCents }`, null to clear it. */
router.on("PUT", "/api/me/spending/monthly-budget", async (ctx) => {
  const s = await requireSession(ctx);
  const amountCents = await unwrap(userObj(ctx.env, s.userId).setMonthlyBudget(await readJson(ctx.request)));
  return json({ amountCents });
});

/** Recurring spending: saved on the user, who is then listed for the daily job (worker/src/cron.ts). */
router.on("POST", "/api/me/spending/rules", async (ctx) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  // Listed first: if saving the rule fails, the daily job finds no rules and unlists the user.
  await unwrap(registry(ctx.env).addRecurringUser(s.userId));
  const rule = await unwrap(userObj(ctx.env, s.userId).addRecurringRule(body, randomId(), ctx.now));
  // A rule due today has already logged today's entry.
  await syncUserSpending(ctx.env, s.userId, [toIsoDate(ctx.now)], ctx.now);
  return json(rule, { status: 201 });
});

router.on("DELETE", "/api/me/spending/rules/:id", async (ctx, params) => {
  const s = await requireSession(ctx);
  await unwrap(userObj(ctx.env, s.userId).removeRecurringRule(requireId(params, "id")));
  return json({ ok: true });
});

// ----- reporting chat messages (shared/reports.ts) -----

/**
 * Reports a message from a DM or group chat. The server copies the message itself, so a
 * report can't put words in someone's mouth, and only people who could see the message
 * can report it.
 */
router.on("POST", "/api/reports", async (ctx) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  const input = validateReportInput(body);
  if (!input.ok) throw badRequest(input.error);
  const messageId = typeof body.messageId === "string" && ID_RE.test(body.messageId) ? body.messageId : null;
  if (!messageId) throw badRequest("Pick a message to report");
  let message: ChatMessage;
  let where: ChatReport["where"];
  if (body.kind === "dm") {
    const peer = await findUser(ctx.env, body.peer);
    message = await unwrap(dmObj(ctx.env, s.userId, peer.userId).getMessage(s.userId, messageId));
    where = { kind: "dm" };
  } else if (body.kind === "group") {
    const groupId = typeof body.groupId === "string" && ID_RE.test(body.groupId) ? body.groupId : null;
    if (!groupId) throw badRequest("Pick a group");
    const found = await unwrap(groupObj(ctx.env, groupId).getMessage(s.userId, messageId));
    message = found.message;
    where = { kind: "group", groupId, groupName: found.groupName };
  } else {
    throw badRequest("Say whether the message is in a direct message or a group chat");
  }
  if (message.userId === s.userId) throw badRequest("You can't report your own message");
  const report: ChatReport = {
    id: randomId(),
    createdAt: ctx.now,
    ...input.value,
    reporter: { userId: s.userId, username: s.username },
    reported: { userId: message.userId, username: message.username },
    where,
    message: { id: message.id, text: cleanReportText(message.text), sentAt: message.sentAt },
    status: "open",
  };
  await unwrap(registry(ctx.env).addReport(report, ctx.now));
  ctx.waitUntil(notifyModerators(ctx.env, report).catch((e) => console.error("report email failed", e instanceof Error ? e.message : "unknown")));
  return json({ ok: true, id: report.id }, { status: 201 });
});

/** Emails every moderator, admin and the owner, except the people in the report. */
async function notifyModerators(env: Env, report: ChatReport): Promise<void> {
  const staff = await unwrap(registry(env).listStaff());
  const sender = emailSenderFor(env);
  for (const member of staff) {
    if (member.userId === report.reported.userId || member.userId === report.reporter.userId) continue;
    const contact = await unwrap(userObj(env, member.userId).staffAlertContact()).catch(() => null);
    if (!contact || !isStaff(contact.role)) continue;
    await sender.send(reportEmail(contact.email, report, `${env.APP_ORIGIN}/admin?tab=reports`));
  }
}

// ----- public profiles -----

/** A user's rows on their budget challenges' latest boards. A group that fails is left out rather than failing the profile. */
async function budgetStandings(env: Env, groups: readonly GroupRef[], userId: string): Promise<BudgetStanding[]> {
  const rows = await Promise.all(
    groups.filter((g) => g.type === "budget").map((g) => unwrap(groupObj(env, g.id).budgetStanding(userId)).catch(() => null)),
  );
  return rows.filter((r): r is BudgetStanding => r !== null);
}

/** Resolves "@name" (or "name") to a user, or 404. */
async function findUser(env: Env, raw: unknown): Promise<Person> {
  const name = validateUsername(normalizeUsername(String(raw ?? "")));
  if (!name.ok) throw new AppError(404, "User not found");
  const userId = await unwrap(registry(env).lookupUsername(name.value));
  if (!userId) throw new AppError(404, "User not found");
  return { userId, username: name.value };
}

/**
 * Like findUser, for looking someone up to see or befriend them. Accounts that aren't
 * discoverable (the owner) answer exactly like a username that doesn't exist, except to themselves.
 */
async function discoverUser(env: Env, raw: unknown, viewerId: string | null): Promise<Person> {
  const user = await findUser(env, raw);
  if (user.userId !== viewerId && !isDiscoverable(await unwrap(registry(env).staffRole(user.userId)))) throw new AppError(404, "User not found");
  return user;
}

router.on("GET", "/api/users/:username", async (ctx, params) => {
  const viewerId = ctx.session?.userId ?? null;
  const user = await discoverUser(ctx.env, params.username, viewerId);
  // Who is looking decides what they see (friends and challenge members may see more; see shared/privacy.ts).
  const viewer = viewerId ? { userId: viewerId, groupIds: (await unwrap(userObj(ctx.env, viewerId).listGroups())).map((g) => g.id) } : undefined;
  const owner = userObj(ctx.env, user.userId);
  return json(await unwrap(owner.getPublicProfile(viewer, ctx.now, await budgetStandings(ctx.env, await unwrap(owner.listGroups()), user.userId))));
});

// ----- friends & blocking -----

/** A user's social state as seen by the two-sided flows in services/friend-flows.ts. */
function socialPort(env: Env, userId: string): SocialPort {
  const u = userObj(env, userId);
  return {
    checkOutgoing: (meId: string, to: Person) => unwrap(u.checkOutgoing(meId, to)),
    receiveRequest: (from: Person, now: number) => unwrap(u.receiveRequest(from, now)),
    recordOutgoing: (to: Person, r: IncomingResult, now: number) => unwrap(u.recordOutgoing(to, r, now)),
    acceptIncoming: (fromId: string, now: number) => unwrap(u.acceptIncoming(fromId, now)),
    confirmAccepted: (by: Person, now: number) => unwrap(u.confirmAccepted(by, now)),
    sever: (id: string) => unwrap(u.sever(id)),
    removeIncoming: (id: string) => unwrap(u.removeIncoming(id)),
    block: (meId: string, target: Person, now: number) => unwrap(u.block(meId, target, now)),
    unblock: (id: string) => unwrap(u.unblock(id)),
    noteBlockedBy: (id: string) => unwrap(u.noteBlockedBy(id)),
    removeBlockedBy: (id: string) => unwrap(u.removeBlockedBy(id)),
  };
}

const me = (s: Session): Person => ({ userId: s.userId, username: s.username });

router.on("GET", "/api/me/social", async (ctx) => {
  const s = await requireSession(ctx);
  return json(await unwrap(userObj(ctx.env, s.userId).socialSummary()));
});

router.on("POST", "/api/friends/requests", async (ctx) => {
  const s = await requireSession(ctx);
  const target = await discoverUser(ctx.env, (await readJson(ctx.request)).username, s.userId);
  const status = await sendFriendRequest(me(s), socialPort(ctx.env, s.userId), target, socialPort(ctx.env, target.userId), ctx.now);
  return json({ status, user: target }, { status: 201 });
});

router.on("POST", "/api/friends/requests/:userId/accept", async (ctx, params) => {
  const s = await requireSession(ctx);
  const fromId = requireId(params, "userId");
  const friend = await acceptFriendRequest(me(s), socialPort(ctx.env, s.userId), fromId, socialPort(ctx.env, fromId), ctx.now);
  return json({ friend });
});

/** Decline an incoming request, cancel an outgoing one, or unfriend. */
router.on("DELETE", "/api/friends/:userId", async (ctx, params) => {
  const s = await requireSession(ctx);
  const otherId = requireId(params, "userId");
  await severFriendship(s.userId, socialPort(ctx.env, s.userId), otherId, socialPort(ctx.env, otherId));
  return json({ ok: true });
});

router.on("POST", "/api/blocks", async (ctx) => {
  const s = await requireSession(ctx);
  const target = await findUser(ctx.env, (await readJson(ctx.request)).username);
  await blockUser(me(s), socialPort(ctx.env, s.userId), target, socialPort(ctx.env, target.userId), ctx.now);
  return json({ ok: true, user: target }, { status: 201 });
});

// ----- direct messages (friends only) -----

router.on("GET", "/api/dms", async (ctx) => {
  const s = await requireSession(ctx);
  return json(await unwrap(userObj(ctx.env, s.userId).listConversations()));
});

router.on("GET", "/api/dms/:username/messages", async (ctx, params) => {
  const s = await requireSession(ctx);
  const peer = await findUser(ctx.env, params.username);
  const beforeRaw = ctx.url.searchParams.get("before");
  const before = beforeRaw && /^\d{1,15}$/.test(beforeRaw) ? Number(beforeRaw) : null;
  const limit = Number(ctx.url.searchParams.get("limit") ?? "50") || 50;
  const messages = await unwrap(dmObj(ctx.env, s.userId, peer.userId).list(s.userId, before, limit));
  if (before === null) await unwrap(userObj(ctx.env, s.userId).markConversationRead(peer.userId));
  return json(messages);
});

router.on("POST", "/api/dms/:username/messages", async (ctx, params) => {
  const s = await requireSession(ctx);
  const peer = await findUser(ctx.env, params.username);
  // Both sides must still list each other as friends (blocking removes the friendship).
  const [mine, theirs] = await Promise.all([
    unwrap(userObj(ctx.env, s.userId).isFriend(peer.userId)),
    unwrap(userObj(ctx.env, peer.userId).isFriend(s.userId)),
  ]);
  if (!mine || !theirs) throw new AppError(403, `You can only message friends. Add @${peer.username} as a friend first.`);
  const body = await readJson(ctx.request);
  const msg = await unwrap(dmObj(ctx.env, s.userId, peer.userId).send(me(s), peer, String(body.text ?? ""), ctx.now));
  await Promise.all([
    unwrap(userObj(ctx.env, s.userId).touchConversation(peer, msg.sentAt, false)),
    unwrap(userObj(ctx.env, peer.userId).touchConversation(me(s), msg.sentAt, true)),
  ]);
  return json(msg, { status: 201 });
});

router.on("GET", "/api/dms/:username/socket", async (ctx, params) => {
  const s = await requireSession(ctx);
  if (ctx.request.headers.get("Upgrade") !== "websocket") throw new AppError(426, "Expected WebSocket");
  if (ctx.request.headers.get("Origin") !== ctx.env.APP_ORIGIN) throw new AppError(403, "Cross-site request blocked");
  const peer = await findUser(ctx.env, params.username);
  const headers = new Headers({ Upgrade: "websocket", "X-User-Id": s.userId });
  return dmObj(ctx.env, s.userId, peer.userId).fetch(new Request("https://dm/socket", { headers }));
});

router.on("DELETE", "/api/blocks/:userId", async (ctx, params) => {
  const s = await requireSession(ctx);
  const otherId = requireId(params, "userId");
  await unblockUser(s.userId, socialPort(ctx.env, s.userId), otherId, socialPort(ctx.env, otherId));
  return json({ ok: true });
});

// ----- groups -----

router.on("GET", "/api/groups", async (ctx) => {
  const s = await requireSession(ctx);
  const refs = await unwrap(userObj(ctx.env, s.userId).listGroups());
  const summaries = await Promise.all(refs.map((g) => unwrap(groupObj(ctx.env, g.id).summary(ctx.now))));
  return json(summaries);
});

router.on("POST", "/api/groups", async (ctx) => {
  const s = await requireSession(ctx);
  const env = ctx.env;
  const body = await readJson(ctx.request);
  const v = validateGroupInput(body, toIsoDate(ctx.now));
  if (!v.ok) throw badRequest(v.error);
  if ((await unwrap(userObj(env, s.userId).listGroups())).length >= 25) throw badRequest("You can be in at most 25 groups");
  const id = randomId();
  const inviteCode = randomId(12);
  const summary = await unwrap(groupObj(env, id).create({ id, ...v.value, inviteCode, owner: s, now: ctx.now }));
  await unwrap(registry(env).registerGroup(id, inviteCode));
  await unwrap(userObj(env, s.userId).addGroup({ id, name: summary.name, type: summary.type }));
  return json(summary, { status: 201 });
});

router.on("GET", "/api/groups/:id", async (ctx, params) => {
  const s = await requireSession(ctx);
  return json(await unwrap(groupObj(ctx.env, requireId(params, "id")).detail(s.userId, ctx.now)));
});

router.on("PATCH", "/api/groups/:id", async (ctx, params) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  if (typeof body.trackExpenses !== "boolean") throw badRequest("Nothing to update");
  return json(await unwrap(groupObj(ctx.env, requireId(params, "id")).setTrackExpenses(s.userId, body.trackExpenses, ctx.now)));
});

/** Budget challenges: the owner changes what counts (until the first spending) or the shared budget (until the start). */
router.on("PATCH", "/api/groups/:id/budget", async (ctx, params) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  return json(await unwrap(groupObj(ctx.env, requireId(params, "id")).updateBudgetRules(s.userId, body, ctx.now)));
});

/** Budget challenges: the owner adds a spending subcategory (members' entries still store the base category). */
router.on("POST", "/api/groups/:id/subcategories", async (ctx, params) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  const sub = await unwrap(
    groupObj(ctx.env, requireId(params, "id")).addBudgetSubcategory(s.userId, { label: body.label, parentId: body.parentId, counts: body.counts }, ctx.now),
  );
  return json(sub, { status: 201 });
});

/** Budget challenges with personal budgets: your own budget, until the challenge starts. */
router.on("PUT", "/api/groups/:id/my-budget", async (ctx, params) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  await unwrap(groupObj(ctx.env, requireId(params, "id")).setMyBudget(s.userId, body.amountCents, ctx.now));
  return json({ ok: true });
});

router.on("POST", "/api/groups/:id/leave", async (ctx, params) => {
  const s = await requireSession(ctx);
  const id = requireId(params, "id");
  await unwrap(groupObj(ctx.env, id).leave(s.userId));
  await unwrap(userObj(ctx.env, s.userId).removeGroup(id));
  return json({ ok: true });
});

router.on("POST", "/api/groups/:id/invite", async (ctx, params) => {
  const s = await requireSession(ctx);
  const id = requireId(params, "id");
  const newCode = randomId(12);
  await unwrap(registry(ctx.env).setInvite(newCode, id));
  try {
    const { oldCode } = await unwrap(groupObj(ctx.env, id).rotateInvite(s.userId, newCode));
    await unwrap(registry(ctx.env).deleteInvite(oldCode));
  } catch (e) {
    await unwrap(registry(ctx.env).deleteInvite(newCode));
    throw e;
  }
  return json({ inviteCode: newCode });
});

router.on("POST", "/api/groups/:id/categories", async (ctx, params) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  const cat = await unwrap(groupObj(ctx.env, requireId(params, "id")).addCategory(s.userId, String(body.label ?? ""), ctx.now));
  return json(cat, { status: 201 });
});

router.on("GET", "/api/groups/:id/entries", async (ctx, params) => {
  const s = await requireSession(ctx);
  return json(await unwrap(groupObj(ctx.env, requireId(params, "id")).listEntries(s.userId)));
});

/** Budget challenges: members' counting days and shared entries; the browser computes the live board. */
router.on("GET", "/api/groups/:id/spending", async (ctx, params) => {
  const s = await requireSession(ctx);
  return json(await unwrap(groupObj(ctx.env, requireId(params, "id")).spending(s.userId)));
});

router.on("GET", "/api/groups/:id/leaderboard", async (ctx, params) => {
  const s = await requireSession(ctx);
  return json(await unwrap(groupObj(ctx.env, requireId(params, "id")).snapshots(s.userId)));
});

router.on("GET", "/api/groups/:id/messages", async (ctx, params) => {
  const s = await requireSession(ctx);
  const beforeRaw = ctx.url.searchParams.get("before");
  const before = beforeRaw && /^\d{1,15}$/.test(beforeRaw) ? Number(beforeRaw) : null;
  const limit = Number(ctx.url.searchParams.get("limit") ?? "50") || 50;
  return json(await unwrap(groupObj(ctx.env, requireId(params, "id")).listMessages(s.userId, before, limit)));
});

router.on("POST", "/api/groups/:id/messages", async (ctx, params) => {
  const s = await requireSession(ctx);
  const body = await readJson(ctx.request);
  const msg = await unwrap(groupObj(ctx.env, requireId(params, "id")).sendMessage(s, String(body.text ?? "")));
  return json(msg, { status: 201 });
});

router.on("GET", "/api/groups/:id/chat", async (ctx, params) => {
  const s = await requireSession(ctx);
  if (ctx.request.headers.get("Upgrade") !== "websocket") throw new AppError(426, "Expected WebSocket");
  // Browsers do not apply CORS to WebSockets, so check Origin to stop cross-site socket hijacking.
  if (ctx.request.headers.get("Origin") !== ctx.env.APP_ORIGIN) throw new AppError(403, "Cross-site request blocked");
  const headers = new Headers({ Upgrade: "websocket", "X-User-Id": s.userId, "X-Username": s.username });
  return groupObj(ctx.env, requireId(params, "id")).fetch(new Request("https://group/chat", { headers }));
});

// ----- invites -----

/** A budget challenge scores a joiner from the day they join: send what they already logged for it (today, plus the time-zone day ahead). */
async function sendJoinersSpending(ctx: Ctx, userId: string, groupId: string, type: string): Promise<void> {
  if (type !== "budget") return;
  const today = toIsoDate(ctx.now);
  await syncUserSpending(ctx.env, userId, [today, addDays(today, 1)], ctx.now, [groupId]);
}

async function groupForInvite(env: Env, code: string): Promise<string> {
  if (!ID_RE.test(code)) throw new AppError(404, "Invite link is invalid or has been replaced");
  const id = await unwrap(registry(env).lookupInvite(code));
  if (!id) throw new AppError(404, "Invite link is invalid or has been replaced");
  return id;
}

router.on("GET", "/api/invites/:code", async (ctx, params) => {
  const code = params.code ?? "";
  const id = await groupForInvite(ctx.env, code);
  return json(await unwrap(groupObj(ctx.env, id).invitePreview(code, ctx.now)));
});

router.on("POST", "/api/invites/:code/join", async (ctx, params) => {
  const s = await requireSession(ctx);
  const code = params.code ?? "";
  const id = await groupForInvite(ctx.env, code);
  const body = await readJson(ctx.request);
  const summary = await unwrap(groupObj(ctx.env, id).join(s, code, ctx.now, body.budgetCents));
  await unwrap(userObj(ctx.env, s.userId).addGroup({ id, name: summary.name, type: summary.type }));
  await sendJoinersSpending(ctx, s.userId, id, summary.type);
  return json(summary);
});

// ----- inviting friends -----

router.on("POST", "/api/groups/:id/invite-friend", async (ctx, params) => {
  const s = await requireSession(ctx);
  const groupId = requireId(params, "id");
  const body = await readJson(ctx.request);
  const targetId = typeof body.userId === "string" && ID_RE.test(body.userId) ? body.userId : null;
  if (!targetId) throw badRequest("Choose a friend to invite");
  if (!(await unwrap(userObj(ctx.env, s.userId).isFriend(targetId)))) throw new AppError(403, "You can only invite friends");
  const { groupName } = await unwrap(groupObj(ctx.env, groupId).checkFriendInvite(s.userId, targetId, ctx.now));
  // The friend's own object re-checks the friendship before storing the invite.
  await unwrap(
    userObj(ctx.env, targetId).receiveGroupInvite({ groupId, groupName, fromUserId: s.userId, fromUsername: s.username, at: ctx.now }),
  );
  return json({ ok: true }, { status: 201 });
});

router.on("POST", "/api/me/group-invites/:groupId/accept", async (ctx, params) => {
  const s = await requireSession(ctx);
  const groupId = requireId(params, "groupId");
  const user = userObj(ctx.env, s.userId);
  const invite = await unwrap(user.getGroupInvite(groupId));
  const body = await readJson(ctx.request);
  const summary = await unwrap(groupObj(ctx.env, groupId).joinByFriendInvite(me(s), invite.fromUserId, ctx.now, body.budgetCents));
  await unwrap(user.addGroup({ id: groupId, name: summary.name, type: summary.type }));
  await unwrap(user.removeGroupInvite(groupId));
  await sendJoinersSpending(ctx, s.userId, groupId, summary.type);
  return json(summary);
});

/** What a friend invited you to (type, rules), so the join button can ask for your budget first. */
router.on("GET", "/api/me/group-invites/:groupId", async (ctx, params) => {
  const s = await requireSession(ctx);
  const groupId = requireId(params, "groupId");
  await unwrap(userObj(ctx.env, s.userId).getGroupInvite(groupId));
  return json(await unwrap(groupObj(ctx.env, groupId).preview(ctx.now)));
});

router.on("DELETE", "/api/me/group-invites/:groupId", async (ctx, params) => {
  const s = await requireSession(ctx);
  await unwrap(userObj(ctx.env, s.userId).removeGroupInvite(requireId(params, "groupId")));
  return json({ ok: true });
});

// ----- global -----

router.on("GET", "/api/global/top-categories", async (ctx) => {
  const stats = await unwrap(globalStats(ctx.env).get());
  return json(stats, { headers: { "Cache-Control": "public, max-age=300" } });
});

// ---------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------
// ----- admin dashboard -----
// Staff routes. Rules live in shared/roles.ts; every sensitive action needs a reason and is
// written to the audit log. Non-staff get 404 so the dashboard's existence isn't advertised.

interface Staff {
  s: Session;
  role: Role;
}

async function requireStaff(ctx: Ctx): Promise<Staff> {
  const s = await requireSession(ctx);
  const role = await unwrap(userObj(ctx.env, s.userId).role());
  if (!isStaff(role)) throw new AppError(404, "Not found");
  return { s, role };
}

/** Loads the target account and checks the staff member may do `action` to it. */
async function staffTarget(ctx: Ctx, params: Params, action: StaffAction) {
  const staff = await requireStaff(ctx);
  const userId = requireId(params, "userId");
  const target = await unwrap(userObj(ctx.env, userId).getMe());
  if (!canAct(staff.role, action, target.role, userId === staff.s.userId)) throw new AppError(403, "You can't do that to this account");
  return { staff, target };
}

/** For DM review: the other person in the conversation must also rank below the reviewer. */
async function requireConversationAccess(ctx: Ctx, staff: { s: Session; role: Role }, targetRole: Role, peerId: string): Promise<void> {
  const peerRole = await unwrap(registry(ctx.env).staffRole(peerId));
  if (!canReviewConversation(staff.role, targetRole, peerRole, peerId === staff.s.userId)) throw new AppError(403, "You can't do that to this account");
}

function reasonFrom(body: Record<string, unknown>): string {
  const r = validateReason(body.reason);
  if (!r.ok) throw badRequest(r.error);
  return r.value;
}

async function audit(ctx: Ctx, staff: Staff, action: AuditEntry["action"], target: { userId: string; username: string }, extra: { detail?: string; reason?: string } = {}) {
  await unwrap(
    registry(ctx.env).audit({ at: ctx.now, actorId: staff.s.userId, actorUsername: staff.s.username, action, targetId: target.userId, targetUsername: target.username, ...extra }),
  );
}

/** One-time: whoever presents ADMIN_BOOTSTRAP_TOKEN while there's no owner becomes the owner. */
router.on("POST", "/api/admin/bootstrap", async (ctx) => {
  const s = await requireSession(ctx);
  const expected = ctx.env.ADMIN_BOOTSTRAP_TOKEN ?? "";
  const given = String((await readJson(ctx.request)).token ?? "");
  // Compare digests, so the comparison takes the same time whatever the input's length.
  const digest = async (v: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(v.slice(0, 512))));
  const ok = expected.length >= 16 && timingSafeEqual(await digest(given), await digest(expected));
  if (!ok) throw new AppError(403, "That bootstrap token is not right");
  await unwrap(registry(ctx.env).claimOwner(s.userId));
  await unwrap(userObj(ctx.env, s.userId).setRole("owner"));
  await audit(ctx, { s, role: "owner" }, "bootstrap-owner", s);
  return json(await unwrap(userObj(ctx.env, s.userId).getMe()));
});

router.on("GET", "/api/admin/users", async (ctx) => {
  await requireStaff(ctx);
  const q = normalizeUsername(ctx.url.searchParams.get("q") ?? "").replace(/[^a-z0-9_]/g, "");
  const after = ctx.url.searchParams.get("after");
  const [users, staff] = await Promise.all([
    unwrap(registry(ctx.env).listUsers(q, after ? normalizeUsername(after) : null, 50)),
    unwrap(registry(ctx.env).listStaff()),
  ]);
  const roles = new Map(staff.map((x) => [x.userId, x.role]));
  return json(users.map((u) => ({ ...u, role: roles.get(u.userId) ?? "user" })));
});

router.on("GET", "/api/admin/staff", async (ctx) => {
  await requireStaff(ctx);
  const staff = await unwrap(registry(ctx.env).listStaff());
  const rows = await Promise.all(staff.map(async (x) => ({ ...x, username: (await unwrap(userObj(ctx.env, x.userId).getMe())).username })));
  return json(rows);
});

router.on("GET", "/api/admin/users/:userId", async (ctx, params) => {
  const { staff, target } = await staffTarget(ctx, params, "view");
  const self = target.userId === staff.s.userId;
  const summary = await unwrap(userObj(ctx.env, target.userId).adminSummary(canAct(staff.role, "view-email", target.role, self)));
  return json({
    user: summary,
    can: {
      suspend: canAct(staff.role, "suspend", target.role, self),
      delete: canAct(staff.role, "delete", target.role, self),
      reviewDms: canAct(staff.role, "review-dms", target.role, self),
      grant: self ? [] : ROLES.filter((r) => canGrant(staff.role, target.role, r)),
    },
  });
});

router.on("POST", "/api/admin/users/:userId/role", async (ctx, params) => {
  const staff = await requireStaff(ctx);
  const userId = requireId(params, "userId");
  if (userId === staff.s.userId) throw new AppError(403, "You can't change your own role");
  const target = await unwrap(userObj(ctx.env, userId).getMe());
  const role = (await readJson(ctx.request)).role;
  if (!isRole(role) || !canGrant(staff.role, target.role, role)) throw new AppError(403, "You can't give that role");
  await unwrap(userObj(ctx.env, userId).setRole(role));
  await unwrap(registry(ctx.env).setStaffRole(userId, role));
  await audit(ctx, staff, "set-role", target, { detail: `${target.role} → ${role}` });
  return json({ ok: true });
});

router.on("POST", "/api/admin/users/:userId/suspend", async (ctx, params) => {
  const { staff, target } = await staffTarget(ctx, params, "suspend");
  const reason = reasonFrom(await readJson(ctx.request));
  await unwrap(userObj(ctx.env, target.userId).suspend(reason, staff.s.userId, ctx.now));
  ctx.waitUntil(disconnectEverywhere(ctx.env, target.userId));
  await audit(ctx, staff, "suspend", target, { reason });
  return json({ ok: true });
});

router.on("DELETE", "/api/admin/users/:userId/suspend", async (ctx, params) => {
  const { staff, target } = await staffTarget(ctx, params, "suspend");
  const reason = reasonFrom(await readJson(ctx.request));
  await unwrap(userObj(ctx.env, target.userId).unsuspend());
  await audit(ctx, staff, "unsuspend", target, { reason });
  return json({ ok: true });
});

router.on("DELETE", "/api/admin/users/:userId", async (ctx, params) => {
  const { staff, target } = await staffTarget(ctx, params, "delete");
  const reason = reasonFrom(await readJson(ctx.request));
  // Logged first: afterwards the account (and its username) no longer exists.
  await audit(ctx, staff, "delete-user", target, { reason });
  await unwrap(userObj(ctx.env, target.userId).deleteAccount(target.userId, ctx.now));
  return json({ ok: true });
});

/** Opening a conversation is logged every time, with the reason. POST so the reason isn't in a URL. */
router.on("POST", "/api/admin/users/:userId/dms/:peerId", async (ctx, params) => {
  const { staff, target } = await staffTarget(ctx, params, "review-dms");
  const peerId = requireId(params, "peerId");
  await requireConversationAccess(ctx, staff, target.role, peerId);
  const body = await readJson(ctx.request);
  const reason = reasonFrom(body);
  const before = typeof body.before === "number" ? body.before : null;
  const messages = await unwrap(dmObj(ctx.env, target.userId, peerId).list(target.userId, before, 100));
  const peer = messages.find((m) => m.userId === peerId)?.username ?? (await unwrap(userObj(ctx.env, peerId).getMe()).catch(() => null))?.username ?? "deleted user";
  await audit(ctx, staff, "review-dms", target, { detail: `conversation with @${peer}${before ? " (older messages)" : ""}`, reason });
  return json({ peer: { userId: peerId, username: peer }, messages });
});

router.on("DELETE", "/api/admin/users/:userId/dms/:peerId/messages/:messageId", async (ctx, params) => {
  const { staff, target } = await staffTarget(ctx, params, "review-dms");
  const peerId = requireId(params, "peerId");
  await requireConversationAccess(ctx, staff, target.role, peerId);
  const reason = reasonFrom(await readJson(ctx.request));
  const removed = await unwrap(dmObj(ctx.env, target.userId, peerId).removeMessage(requireId(params, "messageId")));
  await audit(ctx, staff, "remove-dm", { userId: removed.userId, username: removed.username }, { detail: `message: "${removed.text.slice(0, 200)}"`, reason });
  return json({ ok: true });
});

/**
 * Reports for staff, newest first. Reports about yourself aren't shown to you, and `canClose`
 * says whether you outrank the reported person (otherwise someone above you handles it).
 */
router.on("GET", "/api/admin/reports", async (ctx) => {
  const staff = await requireStaff(ctx);
  const which = ctx.url.searchParams.get("status") === "closed" ? "closed" : "open";
  const [reports, staffList] = await Promise.all([unwrap(registry(ctx.env).listReports(which, 100)), unwrap(registry(ctx.env).listStaff())]);
  const roles = new Map(staffList.map((x) => [x.userId, x.role]));
  return json(
    reports
      .filter((r) => r.reported.userId !== staff.s.userId)
      .map((r) => ({ ...r, reportedRole: roles.get(r.reported.userId) ?? "user", canClose: r.status === "open" && canAct(staff.role, "suspend", roles.get(r.reported.userId) ?? "user", false) })),
  );
});

router.on("POST", "/api/admin/reports/:reportId/close", async (ctx, params) => {
  const staff = await requireStaff(ctx);
  const id = requireId(params, "reportId");
  const body = await readJson(ctx.request);
  const status = body.status === "resolved" || body.status === "dismissed" ? body.status : null;
  if (!status) throw badRequest("Choose resolved or dismissed");
  const note = reasonFrom({ reason: body.note });
  const report = await unwrap(registry(ctx.env).getReport(id));
  const reportedRole = await unwrap(registry(ctx.env).staffRole(report.reported.userId));
  if (!canAct(staff.role, "suspend", reportedRole, report.reported.userId === staff.s.userId)) throw new AppError(403, "Someone who outranks this person has to handle it");
  await unwrap(registry(ctx.env).resolveReport(id, status, { userId: staff.s.userId, username: staff.s.username }, note, ctx.now));
  await audit(ctx, staff, "close-report", report.reported, { detail: `${status} a report from @${report.reporter.username}`, reason: note });
  return json({ ok: true });
});

router.on("GET", "/api/admin/audit", async (ctx) => {
  const staff = await requireStaff(ctx);
  if (staff.role !== "admin" && staff.role !== "owner") throw new AppError(403, "Only admins can see the audit log");
  const before = Number(ctx.url.searchParams.get("before"));
  return json(await unwrap(registry(ctx.env).listAudit(100, Number.isFinite(before) && before > 0 ? before : null)));
});

export async function handleRequest(
  request: Request,
  env: Env,
  waitUntil: (p: Promise<unknown>) => void = (p) => void p,
): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (!url.pathname.startsWith("/api/")) return json({ error: "Not found" }, { status: 404 });
    assertSameOrigin(request, env.APP_ORIGIN);
    await enforceAuthLimits(request, url.pathname, env);
    const match = router.match(request.method, url.pathname);
    if (match === null) return json({ error: "Not found" }, { status: 404 });
    if (match === "method-not-allowed") return json({ error: "Method not allowed" }, { status: 405 });
    const now = Date.now();
    const session = await readSession(request, env.SESSION_SECRET, now);
    await enforceWriteLimits(request, url.pathname, session?.userId ?? null, env);
    return await match.handler({ request, env, url, now, session, waitUntil }, match.params);
  } catch (e) {
    return errorResponse(e);
  }
}

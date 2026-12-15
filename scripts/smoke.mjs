// End-to-end smoke test against a running API worker (`npm run dev:worker`).
// Exercises the real Workers runtime + Durable Objects: auth, CSRF, groups, invites,
// entries, privacy, chat (REST + WebSocket), cron, lockout and logout.
//
// Usage:  SMOKE_BASE=http://localhost:8787 SMOKE_ORIGIN=http://localhost:5173 node scripts/smoke.mjs
// SMOKE_ORIGIN must equal the worker's APP_ORIGIN (worker/.dev.vars); it defaults to SMOKE_BASE.
import { ensureOwner } from "./dev-accounts.mjs";
const BASE = process.env.SMOKE_BASE ?? "http://localhost:8787";
const ORIGIN = process.env.SMOKE_ORIGIN ?? BASE;
const results = [];
const check = (name, cond, extra = "") => results.push(`${cond ? "PASS" : "FAIL"} ${name}${!cond && extra ? " :: " + extra : ""}`);

async function waitReady() {
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`API not reachable at ${BASE}`);
}

function client(initialCookie = "") {
  let cookie = initialCookie;
  const call = async (path, { method, body, origin = ORIGIN } = {}) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (origin) headers.Origin = origin;
    const r = await fetch(`${BASE}/api${path}`, {
      method: method ?? (body !== undefined ? "POST" : "GET"),
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: "manual",
    });
    const set = r.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    let data;
    try {
      data = await r.json();
    } catch {
      data = null;
    }
    return { status: r.status, data };
  };
  call.cookie = () => cookie;
  return call;
}

await waitReady();
const s = Math.random().toString(36).slice(2, 7);
const pw = "Tr4il-Mix-Sunrise!";
const a = client();
const b = client();
const anon = client();
let r;

r = await a("/auth/register", { body: { username: `alice${s}`, email: `alice${s}@example.com`, password: "weak" } });
check("weak password rejected", r.status === 400 && r.data.details?.length > 0, JSON.stringify(r.data));
r = await a("/auth/register", { body: { username: `alice${s}`, email: `alice${s}@example.com`, password: pw, emailOptIn: true } });
check("register alice", r.status === 201 && r.data.username === `alice${s}`, JSON.stringify(r.data));
r = await b("/auth/register", { body: { username: `ALICE${s}`, email: `other${s}@example.com`, password: pw } });
check("username unique (case-insensitive)", r.status === 409);
r = await b("/auth/register", { body: { username: `bob${s}`, email: `ALICE${s}@example.com`, password: pw } });
check("email unique", r.status === 409);
r = await b("/auth/register", { body: { username: `bob${s}`, email: `bob${s}@example.com`, password: pw } });
check("register bob", r.status === 201);

r = await a("/me", { method: "PATCH", body: { displayName: "x" }, origin: "https://evil.example" });
check("cross-site request blocked", r.status === 403);
r = await anon("/auth/login", { body: { identifier: `alice${s}@example.com`, password: pw } });
check("login by email", r.status === 200);
r = await anon("/auth/login", { body: { identifier: `@alice${s}`, password: "nope" } });
check("wrong password 401", r.status === 401);

const today = new Date().toISOString().slice(0, 10);
r = await a("/groups", { body: { name: "Smoke Test Hustle", startDate: today, duration: { amount: 3, unit: "weeks" } } });
check("create group", r.status === 201, JSON.stringify(r.data));
const gid = r.data?.id;
r = await a(`/groups/${gid}`);
const code = r.data?.inviteCode;
check("owner sees invite code", !!code);
r = await b(`/groups/${gid}`);
check("non-member gets 404", r.status === 404);
r = await anon(`/invites/${code}`);
check("invite preview", r.status === 200);
r = await b(`/invites/${code}/join`, { body: {} });
check("bob joins", r.status === 200 && r.data.memberCount === 2);
r = await b(`/groups/${gid}`);
check("member cannot see invite code", r.status === 200 && r.data.inviteCode === undefined);
r = await a(`/groups/${gid}/categories`, { body: { label: "Snow Shoveling" } });
check("custom category", r.status === 201);

r = await a("/me/entries", { body: { amountCents: 4200, categoryId: "c-snow-shoveling", date: today, note: "3 driveways", groupIds: [gid] } });
check("alice entry", r.status === 201 && r.data.entry.groupIds[0] === gid, JSON.stringify(r.data));
const aliceEntry = r.data?.entry?.id;
r = await b("/me/entries", { body: { amountCents: 9900, categoryId: "delivery", date: today, note: "secret", shareNote: false, groupIds: [gid] } });
check("bob entry", r.status === 201);
r = await b("/me/entries", { body: { amountCents: 100, categoryId: "delivery", date: today, groupIds: ["notmygroup1234"] } });
check("entry to a group you're not in is rejected", r.status === 400);
r = await a(`/groups/${gid}/entries`);
check("group feed", r.status === 200 && r.data.length === 2);
check("private note hidden from group", !r.data.some((e) => e.note === "secret"));

r = await a(`/groups/${gid}/messages`, { body: { text: "Let's go team!" } });
check("chat post", r.status === 201);
r = await b(`/groups/${gid}/messages`);
check("chat history", r.data?.[0]?.text === "Let's go team!");
const wsResult = await new Promise((resolve) => {
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/groups/${gid}/chat`, { headers: { Cookie: b.cookie(), Origin: ORIGIN } });
  const t = setTimeout(() => resolve("timeout"), 5000);
  ws.onopen = () => ws.send(JSON.stringify({ type: "send", text: "via websocket" }));
  ws.onmessage = (ev) => {
    clearTimeout(t);
    ws.close();
    resolve(String(ev.data));
  };
  ws.onerror = () => {
    clearTimeout(t);
    resolve("error");
  };
});
check("websocket chat round trip", wsResult.includes("via websocket"), wsResult);

r = await anon(`/users/alice${s}`);
check("profile private by default", Object.keys(r.data ?? {}).sort().join() === "joinedAt,username", JSON.stringify(r.data));
await a("/me", { method: "PATCH", body: { privacy: { showTotalEarnings: true, showRecentNotes: true } } });
r = await anon(`/users/alice${s}`);
check("profile shows opted-in fields", r.data?.totalCents === 4200 && r.data.recentNotes?.[0]?.note === "3 driveways");

r = await a(`/me/entries/${aliceEntry}`, { method: "DELETE" });
check("delete entry", r.status === 200);
r = await b(`/groups/${gid}/entries`);
check("delete propagates to group", r.data?.length === 1);

r = await a("/groups", { body: { name: "Profit Push", startDate: today, duration: { amount: 2, unit: "weeks" }, trackExpenses: true } });
check("create profit-ranked group", r.status === 201 && r.data.trackExpenses === true, JSON.stringify(r.data));
const pgid = r.data?.id;
r = await a(`/groups/${pgid}`, { method: "PATCH", body: { trackExpenses: false } });
check("owner can change scoring before entries", r.status === 200 && r.data.trackExpenses === false);
await a(`/groups/${pgid}`, { method: "PATCH", body: { trackExpenses: true } });
r = await a("/me/entries", { body: { amountCents: 5000, expenseCents: 1200, categoryId: "reselling", date: today, groupIds: [pgid, gid] } });
check("expense entry saved privately", r.status === 201 && r.data.entry.expenseCents === 1200, JSON.stringify(r.data));
r = await a(`/groups/${pgid}/entries`);
check("profit group sees expenses", r.data?.[0]?.expenseCents === 1200, JSON.stringify(r.data));
r = await a(`/groups/${gid}/entries`);
check("normal group never sees expenses", r.data?.every((e) => e.expenseCents === undefined), JSON.stringify(r.data));
r = await a(`/groups/${pgid}`, { method: "PATCH", body: { trackExpenses: false } });
check("scoring locked after first entry", r.status === 400);

r = await a("/me/entries", { body: { amountCents: 77700, categoryId: "tutoring", date: today, groupIds: [] } });
check("private-only entry", r.status === 201);

// ----- friends & blocking -----
const c = client();
r = await c("/auth/register", { body: { username: `carol${s}`, email: `carol${s}@example.com`, password: pw } });
check("register carol", r.status === 201);
r = await a("/friends/requests", { body: { username: `@bob${s}` } });
check("friend request sent", r.status === 201 && r.data.status === "requested", JSON.stringify(r.data));
const aliceId = (await b("/me/social")).data?.incoming?.[0]?.userId;
check("bob sees the request", !!aliceId);
r = await b(`/friends/requests/${aliceId}/accept`, { body: {} });
check("bob accepts", r.status === 200);
r = await a("/me/social");
check("alice and bob are friends", r.data?.friends?.[0]?.username === `bob${s}`, JSON.stringify(r.data));
r = await c("/blocks", { body: { username: `alice${s}` } });
check("carol blocks alice", r.status === 201);
r = await a("/friends/requests", { body: { username: `carol${s}` } });
check("request to a blocker looks normal", r.status === 201 && r.data.status === "requested");
r = await c("/me/social");
check("blocked request is dropped", r.data?.incoming?.length === 0 && r.data?.blocked?.length === 1, JSON.stringify(r.data));
r = await a("/friends/requests", { body: { username: `nobody${s}` } });
check("unknown username 404", r.status === 404);

// ----- inviting friends to a challenge -----
const bobId = (await a("/me/social")).data?.friends?.[0]?.userId;
r = await a(`/groups/${gid}/invite-friend`, { body: { userId: bobId } });
check("can't invite someone already in the group", r.status === 409);
r = await a(`/groups/${pgid}/invite-friend`, { body: { userId: bobId } });
check("invite a friend to a challenge", r.status === 201, JSON.stringify(r.data));
r = await b("/me/social");
check("friend sees the invite", r.data?.groupInvites?.[0]?.groupId === pgid, JSON.stringify(r.data?.groupInvites));
r = await b(`/me/group-invites/${pgid}/accept`, { body: {} });
check("accepting the invite joins the group", r.status === 200 && r.data.memberCount === 2, JSON.stringify(r.data));
r = await b("/me/social");
check("accepted invite is cleared", r.data?.groupInvites?.length === 0);
r = await c(`/groups/${pgid}/invite-friend`, { body: { userId: bobId } });
check("only friends can be invited", r.status === 403, String(r.status));

// ----- direct messages -----
r = await a(`/dms/bob${s}/messages`, { body: { text: "hey friend" } });
check("friends can DM", r.status === 201 && r.data.text === "hey friend", JSON.stringify(r.data));
r = await b("/dms");
check("DM shows as unread", r.data?.[0]?.username === `alice${s}` && r.data[0].unread === 1, JSON.stringify(r.data));
r = await b(`/dms/alice${s}/messages`);
check("DM history", r.data?.[0]?.text === "hey friend");
r = await b("/dms");
check("opening a DM marks it read", r.data?.[0]?.unread === 0);
r = await c(`/dms/alice${s}/messages`, { body: { text: "hi" } });
check("non-friends can't DM", r.status === 403);
const dmLive = await new Promise((resolve) => {
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/dms/alice${s}/socket`, { headers: { Cookie: b.cookie(), Origin: ORIGIN } });
  const t = setTimeout(() => resolve("timeout"), 5000);
  ws.onopen = () => a(`/dms/bob${s}/messages`, { body: { text: "live dm" } });
  ws.onmessage = (ev) => {
    clearTimeout(t);
    ws.close();
    resolve(String(ev.data));
  };
  ws.onerror = () => {
    clearTimeout(t);
    resolve("error");
  };
});
check("DM arrives live over websocket", dmLive.includes("live dm"), dmLive);

// ----- budget challenge -----
r = await a("/groups", {
  body: { type: "budget", name: "Smoke Budget", startDate: today, duration: { amount: 2, unit: "weeks" }, budget: { whatCounts: "non-essentials", mode: "personal", period: "week", amountCents: 7000 } },
});
check("create budget challenge", r.status === 201 && r.data?.type === "budget", JSON.stringify(r.data));
const bgid = r.data?.id;
const bcode = (await a(`/groups/${bgid}`)).data?.inviteCode;
r = await anon(`/invites/${bcode}`);
check("budget invite preview shows the rules", r.data?.type === "budget" && r.data?.budgetRules?.mode === "personal", JSON.stringify(r.data));
r = await b(`/invites/${bcode}/join`, { body: {} });
check("joining needs your own budget", r.status === 400);
r = await b(`/invites/${bcode}/join`, { body: { budgetCents: 5000 } });
check("bob joins with his budget", r.status === 200);
r = await b("/me/spending/entries", { body: { amountCents: 650, categoryId: "coffee", date: today, note: "boba run", shared: true } });
check("log counting spending", r.status === 201, JSON.stringify(r.data));
await b("/me/spending/entries", { body: { amountCents: 4321, categoryId: "groceries", date: today, note: "secret groceries", shared: true } });
r = await a(`/groups/${bgid}/spending`);
const bobDay = r.data?.days?.find((x) => x.userId === bobId);
check("counting spending reaches the budget challenge", bobDay?.cents?.coffee === 650 && bobDay.logged === true, JSON.stringify(r.data));
check("essentials and their notes never reach it", !JSON.stringify(r.data).includes("groceries") && !JSON.stringify(r.data).includes("4321"));
check("shared entry in the feed", r.data?.feed?.[0]?.note === "boba run", JSON.stringify(r.data?.feed));
r = await a(`/groups/${bgid}`);
check("budgets visible to the group", r.data?.budgetView?.budgets?.[bobId] === 5000 && r.data?.budgetView?.rulesLocked === true, JSON.stringify(r.data?.budgetView));
r = await a(`/groups/${bgid}/budget`, { method: "PATCH", body: { whatCounts: "everything" } });
check("what counts locks at the first spending", r.status === 400);
r = await a(`/groups/${bgid}/subcategories`, { body: { label: "Boba", parentId: "coffee" } });
check("owner adds a group subcategory", r.status === 201 && r.data?.id === "g-boba");
r = await b(`/groups/${bgid}/subcategories`, { body: { label: "Tea", parentId: "coffee" } });
check("members can't add group subcategories", r.status === 403);
r = await a("/me/entries", { body: { amountCents: 100, categoryId: "delivery", date: today, groupIds: [bgid] } });
check("budget challenge refuses earnings entries", r.status === 400);
r = await b("/me/spending/monthly-budget", { method: "PUT", body: { amountCents: 120000 } });
check("set a private monthly budget", r.status === 200 && r.data?.amountCents === 120000, JSON.stringify(r.data));
r = await b("/me/spending/setup");
check("monthly budget comes back with the spending setup", r.data?.monthlyBudgetCents === 120000);
r = await b("/me/spending/monthly-budget", { method: "PUT", body: { amountCents: -1 } });
check("monthly budget must be a positive amount", r.status === 400);

const cron = await fetch(`${BASE}/__scheduled?cron=0+9+*+*+*`);
check("cron trigger (needs --test-scheduled)", cron.ok);
r = await anon("/global/top-categories");
// A handful of smoke entries is far below the privacy floor (MIN_GLOBAL_ENTRIES), so the run
// publishes but must not reveal any category totals yet.
check("global top categories published", Boolean(r.data?.updatedAt), JSON.stringify(r.data));
check("global top categories held back below the privacy floor", Array.isArray(r.data?.top) && r.data.top.length === 0, JSON.stringify(r.data));

// ----- account deletion -----
const d = client();
const d2 = client();
r = await d("/auth/register", { body: { username: `dave${s}`, email: `dave${s}@example.com`, password: pw } });
check("register dave", r.status === 201);
await d2("/auth/login", { body: { identifier: `dave${s}`, password: pw } });
await d(`/invites/${code}/join`, { body: {} });
await d("/me/entries", { body: { amountCents: 777, categoryId: "delivery", date: today, note: "dave's money", groupIds: [gid] } });
await d(`/groups/${gid}/messages`, { body: { text: "dave was here" } });
r = await d("/groups", { body: { name: "Dave Solo", startDate: today, duration: { amount: 2, unit: "weeks" } } });
const soloCode = (await d(`/groups/${r.data?.id}`)).data?.inviteCode;
await a("/friends/requests", { body: { username: `dave${s}` } });
await d(`/friends/requests/${aliceId}/accept`, { body: {} });
r = await d(`/dms/alice${s}/messages`, { body: { text: "dave dm" } });
check("dave is set up (friend, DM, group)", r.status === 201 && !!soloCode, JSON.stringify(r.data));

r = await d("/me", { method: "DELETE", body: { confirm: "someone-else", password: pw } });
check("delete needs the username typed", r.status === 400);
r = await d("/me", { method: "DELETE", body: { confirm: `dave${s}`, password: "wrong" } });
check("delete needs the right password (without signing out)", r.status === 403 && (await d("/me")).status === 200);
r = await d("/me", { method: "DELETE", body: { confirm: `dave${s}`, password: pw } });
check("delete account", r.status === 200, JSON.stringify(r.data));
r = await d2("/me");
check("deleting signs out other sessions", r.status === 401);
r = await anon("/auth/login", { body: { identifier: `dave${s}`, password: pw } });
check("deleted account can't sign in", r.status === 401);

// The rest is purged in the background; give the alarm a moment.
let purged = false;
for (let i = 0; i < 20 && !purged; i++) {
  const [entries, msgs, social, dms] = await Promise.all([a(`/groups/${gid}/entries`), a(`/groups/${gid}/messages`), a("/me/social"), a("/dms")]);
  const blob = JSON.stringify([entries.data, msgs.data, social.data, dms.data]);
  purged = entries.status === 200 && !blob.includes(`dave${s}`) && !blob.includes("dave was here") && !blob.includes("777");
  if (!purged) await new Promise((res) => setTimeout(res, 500));
}
check("deleted user's entries, chat, friendship and DMs are gone", purged);
r = await anon(`/invites/${soloCode}`);
check("their solo group is deleted with its invite", !!soloCode && r.status === 404, String(r.status));
r = await anon(`/auth/username-available?username=dave${s}`);
check("username is free again", r.data?.available === true);
r = await anon("/auth/register", { body: { username: `dave${s}`, email: `dave${s}@example.com`, password: pw } });
check("email and username can be reused", r.status === 201, JSON.stringify(r.data));

// ----- log out of all devices -----
const e1 = client();
const e2 = client();
await e1("/auth/register", { body: { username: `erin${s}`, email: `erin${s}@example.com`, password: pw } });
await e2("/auth/login", { body: { identifier: `erin${s}`, password: pw } });
r = await e2("/auth/logout-everywhere", { body: {} });
check("log out of all devices", r.status === 200);
check("…ends the other device's session", (await e1("/me")).status === 401);
check("…and this one", (await e2("/me")).status === 401);
r = await client()("/auth/login", { body: { identifier: `erin${s}`, password: pw } });
check("signing in again still works", r.status === 200);

// ----- onboarding -----
const o = client();
await o("/auth/register", { body: { username: `olive${s}`, email: `olive${s}@example.com`, password: pw } });
r = await o("/me");
check("new accounts start onboarding", r.data?.onboarding?.status === "new" && r.data.onboarding.nextStep === "motivation" && r.data.appearance?.theme === "system", JSON.stringify(r.data?.onboarding));
r = await o("/me/onboarding/motivation", { method: "PUT", body: { motivation: "test-idea" } });
check("save a step", r.status === 200 && r.data.nextStep === "skills" && r.data.status === "in-progress", JSON.stringify(r.data));
r = await o("/me/onboarding/skills", { method: "PUT", body: { skills: ["baking", "not-a-skill"] } });
check("invalid answers rejected", r.status === 400);
r = await o("/me/onboarding/skills", { method: "PUT", body: { skills: ["baking", "marketing"], customSkills: ["Cake decorating"] } });
check("skills saved", r.status === 200 && r.data.profile.customSkills[0] === "Cake decorating");
r = await o("/me/onboarding/interests", { method: "PUT", body: { interests: ["food"], hoursPerWeek: "5-10", weeklyGoalCents: 20000 } });
check("suggestions follow the answers", r.status === 200 && r.data.suggestions[0]?.categoryId === "food", JSON.stringify(r.data?.suggestions));
r = await o("/me/onboarding/flying/skip", { body: {} });
check("unknown step 404", r.status === 404);
r = await o("/me/onboarding/appearance", { method: "PUT", body: { theme: "dark", accent: "teal", density: "compact", reduceMotion: false }, origin: "https://evil.example" });
check("cross-site onboarding write blocked", r.status === 403);
r = await o("/me/onboarding/appearance", { method: "PUT", body: { theme: "dark", accent: "teal", density: "compact", reduceMotion: false } });
check("appearance saved to the account", r.status === 200 && (await o("/me")).data?.appearance?.accent === "teal");
r = await o("/me/onboarding/privacy", { method: "PUT", body: { preset: "show-hustle" } });
check("privacy preset saved", r.status === 200 && r.data.privacy.showSkills?.public === true);
r = await anon(`/users/olive${s}`);
check("privacy preset applies to the public profile", r.data?.skills?.includes("Cake decorating") && r.data.totalCents === undefined, JSON.stringify(r.data));
r = await o("/me/onboarding/finish", { body: {} });
check("finish onboarding", r.status === 200 && r.data.status === "done" && r.data.progress.skipped.includes("suggestions"));

// ----- names that impersonate staff -----
r = await anon("/auth/register", { body: { username: `adm1n${s}`, email: `adm1n${s}@example.com`, password: pw } });
check("usernames that look like staff are refused", r.status === 400 && /staff/.test(r.data?.error ?? ""), JSON.stringify(r.data));
r = await anon(`/auth/username-available?username=support_${s}`);
check("availability check refuses staff lookalikes too", r.data?.available === false);
r = await o("/me", { method: "PATCH", body: { displayName: "CachedOut Support" } });
check("display names that look like staff are refused", r.status === 400, JSON.stringify(r.data));

// ----- admin dashboard -----
const owner = client(await ensureOwner(BASE, ORIGIN));
const f = client();
const gr = client();
await f("/auth/register", { body: { username: `frank${s}`, email: `frank${s}@example.com`, password: pw } });
await gr("/auth/register", { body: { username: `grace${s}`, email: `grace${s}@example.com`, password: pw } });
const frankId = (await f("/me")).data?.userId;
const graceId = (await gr("/me")).data?.userId;
await f("/friends/requests", { body: { username: `grace${s}` } });
await gr(`/friends/requests/${frankId}/accept`, { body: {} });
r = await f(`/dms/grace${s}/messages`, { body: { text: "nobody likes you, quit the app" } });
const badMsgId = r.data?.id;
await gr(`/dms/frank${s}/messages`, { body: { text: "please stop" } });

r = await gr("/admin/users");
check("non-staff can't see the admin API", r.status === 404);
r = await owner(`/admin/users?q=frank${s}`);
check("owner finds users by username", r.status === 200 && r.data?.[0]?.userId === frankId, JSON.stringify(r.data));
r = await owner(`/admin/users/${graceId}/role`, { body: { role: "moderator" } });
check("owner makes grace a moderator", r.status === 200);
r = await gr(`/admin/users/${frankId}`);
check("moderator sees a user's summary without their email", r.status === 200 && r.data.user.email === null && r.data.user.conversations.length === 1, JSON.stringify(r.data));
r = await gr(`/admin/users/${frankId}/role`, { body: { role: "moderator" } });
check("moderators can't hand out roles", r.status === 403);
r = await gr(`/admin/users/${frankId}/dms/${graceId}`, { body: { reason: "x" } });
check("reviewing DMs needs a real reason", r.status === 400);
r = await gr(`/admin/users/${frankId}/dms/${graceId}`, { body: { reason: "Reported by grace for harassment" } });
check("moderator reads the reported conversation", r.status === 200 && r.data.messages.some((m) => m.id === badMsgId), JSON.stringify(r.data));
r = await gr(`/admin/users/${frankId}/dms/${graceId}/messages/${badMsgId}`, { method: "DELETE", body: { reason: "Harassment, removed per report" } });
check("moderator removes the abusive message", r.status === 200);
{
  // A moderator outranks frank but not the owner, so frank's conversation with the owner stays closed.
  const ownerUser = (await owner("/me")).data;
  await owner("/friends/requests", { body: { username: `frank${s}` } });
  await f(`/friends/requests/${ownerUser.userId}/accept`, { body: {} });
  const sent = await owner(`/dms/frank${s}/messages`, { body: { text: "hi frank, owner here" } });
  r = await gr(`/admin/users/${frankId}/dms/${ownerUser.userId}`, { body: { reason: "Checking frank's other conversations" } });
  check("moderators can't read a conversation with someone who outranks them", r.status === 403, `${r.status} ${JSON.stringify(r.data)?.slice(0, 120)}`);
  r = await gr(`/admin/users/${frankId}/dms/${ownerUser.userId}/messages/${sent.data?.id}`, { method: "DELETE", body: { reason: "Trying to remove the owner's message" } });
  check("moderators can't remove messages from someone who outranks them", r.status === 403, `${r.status}`);
}
r = await f(`/dms/grace${s}/messages`);
check("removed message is gone for both people", r.status === 200 && !r.data.some((m) => m.id === badMsgId) && r.data.length === 1);
r = await gr(`/admin/users/${frankId}/suspend`, { body: { reason: "Harassment after a warning" } });
check("moderator suspends frank", r.status === 200);
check("suspension ends frank's session", (await f("/me")).status === 401);
r = await client()("/auth/login", { body: { identifier: `frank${s}`, password: pw } });
check("suspended account can't sign in", r.status === 403 && /suspended/.test(r.data?.error ?? ""), JSON.stringify(r.data));
const ownerMe = (await owner("/me")).data;
const ownerId = ownerMe?.userId;
r = await gr(`/users/${ownerMe?.username}`);
check("the owner's profile can't be looked up", r.status === 404 && r.data?.error === "User not found", JSON.stringify(r.data));
r = await gr("/friends/requests", { body: { username: ownerMe?.username } });
check("nobody can send the owner a friend request by username", r.status === 404);
r = await owner(`/users/${ownerMe?.username}`);
check("the owner still sees their own profile", r.status === 200);
r = await gr(`/admin/users/${ownerId}/suspend`, { body: { reason: "Trying to suspend the owner" } });
check("staff can't act on higher ranks", r.status === 403);
r = await gr("/admin/audit");
check("only admins see the audit log", r.status === 403);
r = await owner(`/admin/users/${frankId}/suspend`, { method: "DELETE", body: { reason: "Appeal accepted, one more chance" } });
check("lifting a suspension", r.status === 200 && (await client()("/auth/login", { body: { identifier: `frank${s}`, password: pw } })).status === 200);
r = await owner(`/admin/users/${frankId}`, { method: "DELETE", body: { reason: "Repeated harassment after appeal" } });
check("admin deletes an account", r.status === 200 && (await client()("/auth/login", { body: { identifier: `frank${s}`, password: pw } })).status === 401);
r = await owner("/admin/audit");
const mine = (r.data ?? []).filter((e) => e.targetUsername === `frank${s}` || e.targetUsername === `grace${s}`).map((e) => e.action);
check("every action is in the audit log", ["set-role", "review-dms", "remove-dm", "suspend", "unsuspend", "delete-user"].every((a) => mine.includes(a)), JSON.stringify(mine));
await owner(`/admin/users/${graceId}/role`, { body: { role: "user" } });
r = await gr("/admin/users");
check("removing the role removes access", r.status === 404);

// ----- reporting chat messages -----
{
  const h = client();
  const iv = client();
  await h("/auth/register", { body: { username: `henry${s}`, email: `henry${s}@example.com`, password: pw } });
  await iv("/auth/register", { body: { username: `ivy${s}`, email: `ivy${s}@example.com`, password: pw } });
  const henryId = (await h("/me")).data?.userId;
  await h("/friends/requests", { body: { username: `ivy${s}` } });
  await iv(`/friends/requests/${henryId}/accept`, { body: {} });
  const payload = `<img src=x onerror=alert(1)> Verify your account at https://webudgeting-login.example/x`;
  const bad = await h(`/dms/ivy${s}/messages`, { body: { text: payload } });
  const mine = await iv(`/dms/henry${s}/messages`, { body: { text: "who is this?" } });

  r = await iv("/reports", { body: { kind: "dm", peer: `henry${s}`, messageId: bad.data?.id, reason: "phishing", details: "<script>alert(2)</script> asked me to log in" } });
  check("report a phishing DM", r.status === 201, JSON.stringify(r.data));
  r = await iv("/reports", { body: { kind: "dm", peer: `henry${s}`, messageId: bad.data?.id, reason: "phishing" } });
  check("the same message can only be reported once per person", r.status === 409);
  r = await iv("/reports", { body: { kind: "dm", peer: `henry${s}`, messageId: mine.data?.id, reason: "spam" } });
  check("you can't report your own message", r.status === 400);
  r = await a("/reports", { body: { kind: "dm", peer: `henry${s}`, messageId: bad.data?.id, reason: "spam" } });
  check("people outside the conversation can't report from it", r.status === 404);
  r = await iv("/reports", { body: { kind: "dm", peer: `henry${s}`, messageId: bad.data?.id, reason: "made-up" } });
  check("reports need a real reason", r.status === 400);
  r = await iv("/reports", { body: { kind: "dm", peer: `henry${s}`, messageId: bad.data?.id, reason: "phishing" }, origin: "https://evil.example" });
  check("cross-site reports are blocked", r.status === 403);
  const groupMsg = (await b(`/groups/${gid}/messages`)).data?.find((m) => m.text === "Let's go team!");
  r = await b("/reports", { body: { kind: "group", groupId: gid, messageId: groupMsg?.id, reason: "spam" } });
  check("report a group chat message", r.status === 201);
  r = await c("/reports", { body: { kind: "group", groupId: gid, messageId: groupMsg?.id, reason: "spam" } });
  check("non-members can't report a group's messages", r.status === 404 || r.status === 403);

  r = await iv("/admin/reports");
  check("regular users can't see reports", r.status === 404);
  r = await owner("/admin/reports");
  const rep = r.data?.find((x) => x.message?.id === bad.data?.id);
  check("staff see the report with the exact message, as plain text", rep?.message.text === payload && rep.details === "<script>alert(2)</script> asked me to log in" && rep.reporter.username === `ivy${s}` && rep.canClose === true, JSON.stringify(rep));
  r = await owner(`/admin/reports/${rep?.id}/close`, { body: { status: "resolved", note: "short" } });
  check("closing a report needs a real note", r.status === 400);
  r = await owner(`/admin/reports/${rep?.id}/close`, { body: { status: "resolved", note: "Warned henry about phishing" } });
  check("staff close a report", r.status === 200);
  r = await owner("/admin/reports?status=closed");
  check("closed reports move to the closed list", r.data?.some((x) => x.id === rep?.id && x.status === "resolved" && x.resolution?.note === "Warned henry about phishing"));
  r = await owner("/admin/audit");
  check("closing a report is audited", r.data?.some((e) => e.action === "close-report" && e.targetUsername === `henry${s}`));
}

// ----- password reset (the link itself is covered by unit tests; email is logged locally) -----
r = await anon("/auth/forgot-password", { body: { email: `carol${s}@example.com` } });
const known = r;
r = await anon("/auth/forgot-password", { body: { email: `nobody${s}@example.com` } });
check("forgot-password answers the same for unknown emails", known.status === 200 && r.status === 200 && JSON.stringify(known.data) === JSON.stringify(r.data));
r = await anon("/auth/forgot-password", { body: { email: "not-an-email" } });
check("forgot-password rejects a malformed email", r.status === 400);
r = await anon("/auth/reset-password/check", { body: { userId: "AAAAAAAAAAAAAAAAAAAAAA", token: "x".repeat(43) } });
check("bogus reset link rejected", r.status === 400);
r = await anon("/auth/reset-password", { body: { userId: "AAAAAAAAAAAAAAAAAAAAAA", token: "x".repeat(43), password: pw } });
check("bogus reset can't change a password", r.status === 400);

for (let i = 0; i < 5; i++) await anon("/auth/login", { body: { identifier: `bob${s}`, password: "wrong" } });
r = await anon("/auth/login", { body: { identifier: `bob${s}`, password: pw } });
check("account locks after 5 failures, with the same answer as a wrong password", r.status === 401);

await a("/auth/logout", { body: {} });
r = await a("/me");
check("logout ends session", r.status === 401);

console.log(results.join("\n"));
const failed = results.filter((x) => x.startsWith("FAIL")).length;
console.log(failed ? `${failed} FAILED` : `ALL ${results.length} PASSED`);
process.exit(failed ? 1 : 0);

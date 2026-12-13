// Fills a local dev server with demo data you can click around in.
// Run `npm run dev` first, then `npm run seed` in another terminal. Running it again is harmless.
// LOCAL TEST ACCOUNTS ONLY (see dev-accounts.mjs).
import { DEMO_PASSWORD, ensureOwner, OWNER_USERNAME } from "./dev-accounts.mjs";

const USERS = ["maya", "jordan", "sam", "priya"];

const BASE = process.env.SEED_BASE ?? "http://127.0.0.1:8787";
const ORIGIN = process.env.SEED_ORIGIN ?? "http://localhost:5173";

function client() {
  let cookie = "";
  return async (path, body, method) => {
    const headers = { Origin: ORIGIN };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const r = await fetch(`${BASE}/api${path}`, { method: method ?? (body !== undefined ? "POST" : "GET"), headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = r.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    let data = null;
    try {
      data = await r.json();
    } catch {
      // empty body
    }
    return { status: r.status, data };
  };
}

try {
  await fetch(`${BASE}/api/global/top-categories`);
} catch {
  console.error(`Can't reach the API at ${BASE}. Start it with \`npm run dev\` first.`);
  process.exit(1);
}

const people = {};
let fresh = false;
for (const name of USERS) {
  const c = client();
  let r = await c("/auth/register", { username: name, email: `${name}@example.test`, password: DEMO_PASSWORD, emailOptIn: false });
  if (r.status === 201) fresh = true;
  else r = await c("/auth/login", { identifier: name, password: DEMO_PASSWORD });
  if (r.status !== 200 && r.status !== 201) {
    console.error(`Couldn't sign in as ${name} (${r.status}): ${JSON.stringify(r.data)}`);
    process.exit(1);
  }
  const me = await c("/me");
  people[name] = { c, id: me.data.userId };
}

if (fresh) {
  const { maya, jordan, sam, priya } = people;
  const today = new Date().toISOString().slice(0, 10);
  const g = await maya.c("/groups", { name: "December Side Hustle Sprint", description: "Who can earn the most before New Year's?", startDate: today, duration: { amount: 4, unit: "weeks" } });
  const gid = g.data.id;
  const code = (await maya.c(`/groups/${gid}`)).data.inviteCode;
  for (const p of [jordan, sam, priya]) await p.c(`/invites/${code}/join`, {});

  const entries = [
    [maya, 4200, "delivery", "Lunch rush on DoorDash"],
    [jordan, 6500, "freelance", "Logo for a local bakery"],
    [sam, 3000, "pet-care", "Walked 3 dogs"],
    [priya, 8800, "reselling", "Flipped a vintage jacket"],
  ];
  for (const [p, amountCents, categoryId, note] of entries) await p.c("/me/entries", { amountCents, categoryId, date: today, note, groupIds: [gid] });

  await maya.c(`/groups/${gid}/messages`, { text: "Welcome everyone! Log what you make each day 💸" });
  await priya.c(`/groups/${gid}/messages`, { text: "Thrift stores are restocking this week, going hunting" });

  for (const [from, to] of [[maya, "jordan"], [maya, "sam"], [jordan, "priya"]]) await from.c("/friends/requests", { username: to });
  await jordan.c(`/friends/requests/${maya.id}/accept`, {});
  await sam.c(`/friends/requests/${maya.id}/accept`, {});
  await priya.c(`/friends/requests/${jordan.id}/accept`, {});

  await maya.c("/dms/jordan/messages", { text: "How did you land the bakery logo gig?" });
  await jordan.c("/dms/maya/messages", { text: "Posted in a neighborhood group, they reached out!" });
}

// Onboarding answers, so these accounts feel lived-in. priya is left alone (she gets the personalize card).
// Safe to repeat: saving the same answers again changes nothing.
const ONBOARDING = {
  maya: { motivation: "extra-money", skills: ["driving", "customer-service"], interests: ["delivery", "food"], hoursPerWeek: "5-10", weeklyGoalCents: 15000, accent: "orange", preset: "show-hustle" },
  jordan: { motivation: "test-idea", skills: ["design", "writing", "marketing"], interests: ["freelance", "content"], hoursPerWeek: "10+", weeklyGoalCents: 40000, accent: "purple", preset: "open-book" },
  sam: { motivation: "compete", skills: ["pets", "gardening"], interests: ["pet-care", "yard-work"], hoursPerWeek: "2-5", weeklyGoalCents: null, accent: "green", preset: "private" },
};
for (const [name, a] of Object.entries(ONBOARDING)) {
  const c = people[name].c;
  if ((await c("/me")).data?.onboarding?.status === "done") continue;
  await c("/me/onboarding/motivation", { motivation: a.motivation }, "PUT");
  await c("/me/onboarding/skills", { skills: a.skills, customSkills: [] }, "PUT");
  await c("/me/onboarding/interests", { interests: a.interests, hoursPerWeek: a.hoursPerWeek, weeklyGoalCents: a.weeklyGoalCents }, "PUT");
  await c("/me/onboarding/suggestions", {}, "PUT");
  await c("/me/onboarding/appearance", { theme: "system", accent: a.accent, density: "comfortable", reduceMotion: false }, "PUT");
  await c("/me/onboarding/privacy", { preset: a.preset }, "PUT");
  await c("/me/onboarding/finish", {});
}

// A brand-new account with no data, for trying the welcome flow from the start.
// Kept out of USERS so adding it to an existing database doesn't re-create the demo group.
const NEWCOMER = "riley";
{
  const c = client();
  const r = await c("/auth/register", { username: NEWCOMER, email: `${NEWCOMER}@example.test`, password: DEMO_PASSWORD, emailOptIn: false });
  if (r.status !== 201 && r.status !== 409) console.error(`Couldn't create ${NEWCOMER} (${r.status}): ${JSON.stringify(r.data)}`);
}

let ownerNote;
try {
  const ownerCookie = await ensureOwner(BASE, ORIGIN);
  const ownerName = (await (await fetch(`${BASE}/api/me`, { headers: { Cookie: ownerCookie } })).json()).username ?? OWNER_USERNAME;
  ownerNote = `Sign in as "${ownerName}" (same password) for the Admin dashboard: you're the app's owner.`;
} catch (e) {
  ownerNote = `No admin account: ${e instanceof Error ? e.message : e}`;
}

console.log(`${fresh ? "Demo data created." : "Demo data was already there."}

Open http://localhost:5173 and sign in as any of: ${USERS.join(", ")}, ${NEWCOMER}
Password (local demo accounts only): ${DEMO_PASSWORD}
${ownerNote}

maya owns the "December Side Hustle Sprint" challenge; everyone is in it.
maya, jordan and sam have finished onboarding. Sign in as ${NEWCOMER} (a brand-new account) to go through it.
Friends: maya–jordan, maya–sam, jordan–priya. maya and jordan have a DM going.
Reset-password emails print in the dev terminal instead of being sent.`);

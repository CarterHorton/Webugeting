/* global document, getComputedStyle -- the page checks run inside the browser */
// Layout audit: opens every page and panel of a local dev server at many screen widths and reports
// anything that sticks out of its card (or panel, sheet, sidebar), makes the page scroll sideways, or squeezes
// text into a column a letter or two wide.
// It first fills the demo accounts with worst-case content: every text field at its longest, as
// one unbroken word, and the largest amounts the app accepts.
//
// Needs `npm run dev` and `npm run seed` first, and Playwright (`npx playwright install chromium`).
// Usage: node scripts/overflow-audit.mjs [--min 320] [--probe 240]
//   --min    the narrowest width that must pass (default 320: the narrowest phones in use)
//   --probe  also tries narrower widths down to this, to find where layout first breaks
// AUDIT_EXTRA_PATHS="/groups/abc,/groups/def" also checks those pages, signed in as maya (for
// data the script doesn't create itself, such as a challenge with many members).
// LOCAL TEST ACCOUNTS ONLY (see dev-accounts.mjs).
import { createRequire } from "node:module";
import { DEMO_PASSWORD, OWNER_USERNAME } from "./dev-accounts.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const APP = process.env.AUDIT_APP ?? "http://localhost:5173";
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const MIN = arg("--min", 320);
const PROBE = arg("--probe", MIN);
// Common phone, tablet and desktop widths, plus both sides of the 700px phone/desktop switch.
const WIDTHS = [MIN, 360, 375, 390, 414, 430, 480, 600, 700, 701, 768, 820, 1024, 1280, 1440, 1920].filter((w, i, a) => w >= MIN && a.indexOf(w) === i);
const PROBES = [];
for (let w = MIN - 10; w >= PROBE; w -= 10) PROBES.push(w);

/** One unbroken "word" of `n` characters: the worst case for wrapping. */
const word = (n, ch = "W") => ch.repeat(n);
const LONG_USER = "w".repeat(20); // USERNAME_MAX

/** Runs in the page: every element that escapes its container or the viewport, whose text spills out of it, or whose text is squeezed into a sliver. */
function findOverflow() {
  const vw = document.documentElement.clientWidth;
  const found = [];
  const CONTAINERS = ".card, .log-sheet, .stat, .section-panel, .app-nav, .chat, .msg-text, .standings li, .challenge-row, .me-item, .log-kind, fieldset, td, th";
  const name = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.body && parts.length < 4; e = e.parentElement) {
      parts.unshift(e.tagName.toLowerCase() + (e.classList.length ? "." + [...e.classList].slice(0, 2).join(".") : ""));
    }
    const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    return `${parts.join(" > ")}${text ? ` "${text}"` : ""}`;
  };
  const scrollWidth = document.documentElement.scrollWidth;
  if (scrollWidth > vw + 1) found.push(`page scrolls sideways: ${scrollWidth}px wide in a ${vw}px window`);

  for (const el of document.querySelectorAll("body *")) {
    if (el.closest(".sr-only, svg, [hidden]") || el.getClientRects().length === 0) continue;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "contents") continue;
    // A closed drawer sits off screen on purpose.
    const panel = el.closest(".section-panel");
    if (panel && !panel.classList.contains("open") && panel.getBoundingClientRect().right <= 2) continue;
    // Visually hidden text (a 1px box) is for screen readers only.
    const own = el.getBoundingClientRect();
    if (own.width <= 1 && own.height <= 1) continue;
    // Text squeezed into a sliver (a table column shrunk to one letter, so "@maya" reads top to bottom):
    // its own text runs to 3+ lines, none of them wider than 3 characters.
    const texts = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
    if (texts.map((n) => n.textContent.trim()).join("").length >= 4) {
      const lines = new Map();
      for (const n of texts) {
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const line of range.getClientRects()) {
          if (line.width === 0) continue;
          const top = Math.round(line.top);
          lines.set(top, Math.max(lines.get(top) ?? 0, line.width));
        }
      }
      const widest = Math.max(0, ...lines.values());
      if (lines.size >= 3 && widest < 3 * parseFloat(style.fontSize)) {
        found.push(`squeezed to ${Math.round(widest)}px wide, ${lines.size} lines: ${name(el)}`);
        continue;
      }
    }
    // Inside an element that scrolls or clips on purpose (a chat log, a progress bar), overflow is handled.
    let clipped = false;
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const ox = getComputedStyle(a).overflowX;
      if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") {
        clipped = true;
        break;
      }
    }
    if (clipped) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (r.right > vw + 1 || r.left < -1) {
      found.push(`off screen by ${Math.round(Math.max(r.right - vw, -r.left))}px: ${name(el)}`);
      continue;
    }
    const box = el.parentElement?.closest(CONTAINERS);
    if (box) {
      const b = box.getBoundingClientRect();
      const out = Math.max(r.right - b.right, b.left - r.left);
      if (out > 1) {
        found.push(`out of its ${box.tagName.toLowerCase()}.${box.classList[0] ?? ""} by ${Math.round(out)}px: ${name(el)}`);
        continue;
      }
    }
    // Text wider than its own box (a long word that doesn't wrap).
    const blockish = !style.display.startsWith("inline") || style.display === "inline-block" || style.display === "inline-flex";
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (blockish && hasText && style.overflowX === "visible" && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
      found.push(`text spills ${el.scrollWidth - el.clientWidth}px out of: ${name(el)}`);
    }
  }
  return [...new Set(found)];
}

async function api(page, path, method = "GET", body) {
  return page.evaluate(
    async ([path, method, body]) => {
      const r = await fetch(`/api${path}`, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, data: await r.json().catch(() => null) };
    },
    [path, method, body],
  );
}

async function signIn(context, username) {
  const page = await context.newPage();
  await page.goto(`${APP}/login`);
  await page.getByLabel(/username|email/i).first().fill(username);
  await page.getByLabel(/password/i).first().fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: /sign in|log in/i }).first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return page;
}

function must(r, what) {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}

const localDate = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Worst-case content on maya's account and the challenges she's in. Returns ids the pages need. */
async function stressData(browser) {
  const ctx = await browser.newContext();
  const maya = await signIn(ctx, "maya");
  const today = localDate();

  must(await api(maya, "/me", "PATCH", { displayName: word(50), bio: word(280) }), "long profile");
  const hustle = must(await api(maya, "/groups", "POST", { type: "hustle", name: word(60), startDate: today, duration: { amount: 4, unit: "weeks" } }), "long hustle challenge");
  must(await api(maya, `/groups/${hustle.id}/categories`, "POST", { label: word(32) }), "long custom category");
  const budget = must(
    await api(maya, "/groups", "POST", {
      type: "budget", name: word(60, "M"), startDate: today, duration: { amount: 2, unit: "weeks" },
      budget: { whatCounts: "non-essentials", mode: "shared", period: "month", amountCents: 100_000_000 },
    }),
    "long budget challenge",
  );
  must(await api(maya, `/groups/${budget.id}/subcategories`, "POST", { label: word(32), parentId: "dining" }), "long group subcategory");

  // The longest username, in both challenges and maya's friends.
  const lctx = await browser.newContext();
  const lpage = await lctx.newPage();
  await lpage.goto(`${APP}/login`);
  let r = await api(lpage, "/auth/register", "POST", { username: LONG_USER, email: `${LONG_USER}@example.test`, password: DEMO_PASSWORD });
  if (r.status !== 201) must(await api(lpage, "/auth/login", "POST", { identifier: LONG_USER, password: DEMO_PASSWORD }), "long user sign-in");
  for (const g of [hustle, budget]) {
    const code = must(await api(maya, `/groups/${g.id}`), "invite code").inviteCode;
    must(await api(lpage, `/invites/${code}/join`, "POST", {}), "long user joins");
  }
  const long = must(await api(lpage, "/me"), "long user");
  must(await api(lpage, "/me", "PATCH", { displayName: word(50, "M") }), "long user display name");
  await api(lpage, "/friends/requests", "POST", { username: "maya" });
  await api(maya, `/friends/requests/${long.userId}/accept`, "POST", {});
  must(await api(lpage, "/me/entries", "POST", { amountCents: 100_000_000, categoryId: "freelance", date: today, note: word(500), shareNote: true, groupIds: [hustle.id] }), "long user's earnings");
  must(await api(lpage, "/me/spending/entries", "POST", { amountCents: 99_999_999, categoryId: "dining", date: today, note: word(500), shared: true }), "long user's spending");
  must(await api(lpage, `/groups/${hustle.id}/messages`, "POST", { text: word(2000) }), "long chat message");
  await lctx.close();

  // Maya's own longest entries, in every place they show.
  must(await api(maya, "/me/entries", "POST", { amountCents: 100_000_000, expenseCents: 99_999_999, categoryId: `c-${word(32).toLowerCase()}`, date: today, note: word(500), shareNote: true, groupIds: [hustle.id] }), "maya's earnings");
  must(await api(maya, "/me/entries", "POST", { kind: "income", amountCents: 100_000_000, date: today, note: word(500) }), "maya's income");
  must(await api(maya, "/me/spending/entries", "POST", { amountCents: 99_999_999, categoryId: "dining", date: today, note: word(500), shared: true }), "maya's spending");
  must(await api(maya, "/me/spending/subcategories", "POST", { label: word(32), parentId: "healthcare" }), "maya's subcategory");
  must(await api(maya, "/me/spending/rules", "POST", { amountCents: 99_999_999, categoryId: "housing", schedule: { every: "month", day: 28 }, note: word(500) }), "maya's repeating spending");
  must(await api(maya, "/me/spending/monthly-budget", "PUT", { amountCents: 100_000_000 }), "maya's monthly budget");
  must(await api(maya, `/groups/${budget.id}/messages`, "POST", { text: word(2000) }), "budget chat");
  must(await api(maya, "/dms/jordan/messages", "POST", { text: word(2000) }), "long DM");
  await ctx.close();
  return { hustle: hustle.id, budget: budget.id, longUser: long };
}

/** Every view to check: a path, and optionally steps that open something (a sheet, a drawer) on it. */
function views(ids) {
  const sections = (path, param, list) => list.map((s) => ({ name: `${path}?${param}=${s}`, path: `${path}?${param}=${s}` }));
  const openLog = (kind) => async (page) => {
    await page.keyboard.press("n");
    if (kind) await page.getByRole("dialog").getByRole("button", { name: new RegExp(`^${kind}`) }).click();
    await page.getByRole("dialog").waitFor();
  };
  return {
    maya: [
      ...sections("/dashboard", "section", ["overview", "sources", "top-hustles", "entries"]),
      { name: "/challenges", path: "/challenges" },
      ...sections(`/groups/${ids.hustle}`, "tab", ["leaderboard", "activity", "chat", "members"]),
      ...sections(`/groups/${ids.budget}`, "tab", ["leaderboard", "activity", "chat", "members"]),
      { name: "/groups/new", path: "/groups/new" },
      ...(process.env.AUDIT_EXTRA_PATHS ?? "").split(",").filter(Boolean).map((path) => ({ name: path, path })),
      ...sections("/spending", "section", ["overview", "log", "income", "check-in", "entries", "repeating", "categories"]),
      { name: "/me", path: "/me" },
      ...sections("/friends", "section", ["friends", "requests", "add", "blocked"]),
      { name: "/messages", path: "/messages" },
      { name: "/messages/jordan", path: "/messages/jordan" },
      ...sections("/settings", "section", ["profile", "privacy", "personalize", "sign-in", "devices", "delete"]),
      { name: "/u/maya", path: "/u/maya" },
      { name: `/u/${LONG_USER}`, path: `/u/${LONG_USER}` },
      { name: "Log sheet: chooser", path: "/dashboard", open: openLog() },
      { name: "Log sheet: spending", path: "/dashboard", open: openLog("Spending") },
      { name: "Log sheet: earnings", path: "/dashboard", open: openLog("Earnings") },
      { name: "Log sheet: income", path: "/dashboard", open: openLog("Income") },
      { name: "Log sheet: no spend today", path: "/dashboard", open: openLog("No spend today") },
      {
        name: "Log sheet: logged + rank check",
        path: "/dashboard",
        open: async (page) => {
          await openLog("Earnings")(page);
          await page.getByRole("dialog").getByLabel(/^Amount/).first().fill("999999.99");
          await page.getByRole("dialog").getByRole("button", { name: "Log it" }).click();
          await page.getByRole("dialog", { name: "Logged" }).getByText(/#\d+ of \d+/).first().waitFor();
        },
      },
    ],
    owner: [
      ...sections("/admin", "tab", ["reports", "staff", "audit"]),
      { name: "/admin user detail", path: `/admin?tab=users&user=${ids.longUser.userId}` },
    ],
    newUser: [{ name: "/welcome", path: "/welcome" }],
    signedOut: ["/", "/login", "/register", "/forgot-password", "/reset-password", "/u/maya", "/no-such-page"].map((p) => ({ name: `${p} (signed out)`, path: p })),
  };
}

/**
 * Waits for running transitions and finite animations (crossing a breakpoint slides the drawer
 * shut), for at most 2 seconds: a paused or restarted animation never finishes.
 */
const settle = (page) =>
  page.evaluate(() =>
    Promise.race([
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity))
          .map((a) => a.finished.catch(() => {})),
      ),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]),
  );

/** Opens a view once, then checks it at each width (and with the section drawer open on phones). */
async function audit(page, view, widths) {
  const results = new Map();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${APP}${view.path}`);
  await page.waitForLoadState("networkidle");
  if (view.open) await view.open(page);
  await page.waitForTimeout(300);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(50);
    await settle(page);
    const issues = await page.evaluate(findOverflow);
    // On phones, the section panel is a drawer: check it open too.
    const drawer = page.locator(".panel-drawer-button");
    if (!view.open && (await drawer.isVisible().catch(() => false))) {
      await drawer.click();
      await settle(page);
      for (const i of await page.evaluate(findOverflow)) issues.push(`(drawer open) ${i}`);
      await page.keyboard.press("Escape");
      await settle(page);
    }
    results.set(width, issues);
  }
  return results;
}

const browser = await chromium.launch();
console.log("Adding worst-case content…");
const ids = await stressData(browser);
const all = views(ids);
const accounts = { maya: "maya", owner: OWNER_USERNAME, newUser: "riley", signedOut: null };
const failures = [];
const firstBreak = new Map();
let checks = 0;

for (const [who, list] of Object.entries(all)) {
  const ctx = await browser.newContext({ colorScheme: "dark" });
  const page = accounts[who] ? await signIn(ctx, accounts[who]) : await ctx.newPage();
  for (const view of list) {
    const results = await audit(page, view, [...WIDTHS, ...PROBES]);
    for (const [width, issues] of results) {
      checks++;
      if (issues.length === 0) continue;
      if (width >= MIN) failures.push({ view: view.name, width, issues });
      else if (!firstBreak.has(view.name) || width > firstBreak.get(view.name).width) firstBreak.set(view.name, { width, issues });
    }
  }
  await ctx.close();
}
await browser.close();

const viewCount = Object.values(all).flat().length;
console.log(`\nChecked ${viewCount} views at ${WIDTHS.length} widths from ${MIN}px to ${WIDTHS.at(-1)}px${PROBES.length ? `, and probed down to ${PROBE}px` : ""} (${checks} layouts).`);
if (failures.length === 0) {
  console.log(`PASS: nothing overflows its card or the screen, and no text is squeezed into a sliver, at ${MIN}px and wider.`);
} else {
  console.log(`FAIL: ${failures.length} layouts overflow at ${MIN}px or wider:`);
  for (const f of failures) {
    console.log(`\n  ${f.view} @ ${f.width}px`);
    for (const i of f.issues.slice(0, 6)) console.log(`    - ${i}`);
    if (f.issues.length > 6) console.log(`    … and ${f.issues.length - 6} more`);
  }
}
if (PROBES.length) {
  const broken = [...firstBreak.entries()].sort((a, b) => b[1].width - a[1].width);
  if (broken.length === 0) console.log(`Below ${MIN}px: still nothing overflows down to ${PROBE}px.`);
  else {
    console.log(`\nBelow ${MIN}px, the first breaks (widest first):`);
    for (const [view, b] of broken.slice(0, 12)) console.log(`  ${b.width}px  ${view}: ${b.issues[0]}`);
  }
}
process.exit(failures.length ? 1 : 0);

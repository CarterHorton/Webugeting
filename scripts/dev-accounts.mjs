// The local owner demo account, shared by `npm run seed` and the smoke test.
// LOCAL TEST ACCOUNTS ONLY: they exist only in your local wrangler storage (.wrangler/).
import { readDevVar } from "./setup-dev.mjs";

/** Password for every local demo account. Never reuse it anywhere real. */
export const DEMO_PASSWORD = "Demo-Hustle-Board-2026!";
export const OWNER_USERNAME = "casey";
/** Databases seeded before names like "owner" were refused still have this owner account. */
const LEGACY_OWNER_USERNAME = "owner";

/**
 * Signs in as the local owner account, creating it and claiming the owner role with the
 * bootstrap token from worker/.dev.vars if needed. Returns its session cookie.
 */
export async function ensureOwner(base, origin) {
  let cookie = "";
  const call = async (path, body) => {
    const r = await fetch(`${base}/api${path}`, {
      method: body !== undefined ? "POST" : "GET",
      headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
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

  // An older local database already has an owner under the old name: use it.
  let r = await call("/auth/login", { identifier: LEGACY_OWNER_USERNAME, password: DEMO_PASSWORD });
  if (r.status === 200 && (await call("/me")).data?.role === "owner") return cookie;
  cookie = "";

  r = await call("/auth/register", { username: OWNER_USERNAME, email: `${OWNER_USERNAME}@example.test`, password: DEMO_PASSWORD });
  if (r.status !== 201) r = await call("/auth/login", { identifier: OWNER_USERNAME, password: DEMO_PASSWORD });
  if (r.status !== 200 && r.status !== 201) throw new Error(`Couldn't sign in as @${OWNER_USERNAME} (${r.status}): ${JSON.stringify(r.data)}`);
  if ((await call("/me")).data?.role === "owner") return cookie;

  const token = readDevVar("ADMIN_BOOTSTRAP_TOKEN");
  if (!token) throw new Error("worker/.dev.vars has no ADMIN_BOOTSTRAP_TOKEN. Run `npm run setup`, then restart `npm run dev`.");
  r = await call("/admin/bootstrap", { token });
  if (r.status !== 200) throw new Error(`Couldn't make @${OWNER_USERNAME} the owner (${r.status}): ${JSON.stringify(r.data)}`);
  return cookie;
}

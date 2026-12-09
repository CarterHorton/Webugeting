// Creates worker/.dev.vars with fresh random local secrets, if it doesn't exist yet.
// Safe to run any time: an existing file is never changed.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const target = `${root}worker/.dev.vars`;

export function ensureDevVars() {
  if (existsSync(target)) {
    // Files made before the admin dashboard existed get a bootstrap token added; nothing else changes.
    if (!/^ADMIN_BOOTSTRAP_TOKEN=./m.test(readFileSync(target, "utf8"))) {
      appendFileSync(target, `
ADMIN_BOOTSTRAP_TOKEN=${randomBytes(24).toString("base64url")}
`);
    }
    return false;
  }
  const template = readFileSync(`${root}.dev.vars.example`, "utf8");
  const filled = template
    .replace("REPLACE_WITH_32_BYTE_BASE64", randomBytes(32).toString("base64"))
    .replace("REPLACE_WITH_AT_LEAST_32_RANDOM_CHARACTERS", randomBytes(48).toString("base64url"))
    .replace("REPLACE_WITH_RANDOM_TOKEN", randomBytes(24).toString("base64url"));
  writeFileSync(target, filled);
  return true;
}

/** Reads one value from worker/.dev.vars (or undefined). */
export function readDevVar(name) {
  if (!existsSync(target)) return undefined;
  const m = readFileSync(target, "utf8").match(new RegExp(`^${name}=(.*)$`, "m"));
  return m?.[1]?.trim() || undefined;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(ensureDevVars() ? "Created worker/.dev.vars with new local secrets." : "worker/.dev.vars already exists; only missing settings were added.");
}

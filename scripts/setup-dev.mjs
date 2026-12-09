// Creates worker/.dev.vars with fresh random local secrets, if it doesn't exist yet.
// Safe to run any time: an existing file is never changed.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const target = `${root}worker/.dev.vars`;

export function ensureDevVars() {
  if (existsSync(target)) return false;
  const template = readFileSync(`${root}.dev.vars.example`, "utf8");
  const filled = template
    .replace("REPLACE_WITH_32_BYTE_BASE64", randomBytes(32).toString("base64"))
    .replace("REPLACE_WITH_AT_LEAST_32_RANDOM_CHARACTERS", randomBytes(48).toString("base64url"));
  writeFileSync(target, filled);
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(ensureDevVars() ? "Created worker/.dev.vars with new local secrets." : "worker/.dev.vars already exists; left it alone.");
}

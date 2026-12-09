// One command for local development: the API Worker (8787) and the web app (5173).
// Ctrl+C stops both, including wrangler's workerd child, so port 8787 isn't left busy on Windows.
import { spawn, spawnSync } from "node:child_process";
import { ensureDevVars } from "./setup-dev.mjs";

if (ensureDevVars()) console.log("Created worker/.dev.vars with new local secrets.");

const isWin = process.platform === "win32";
const procs = [
  { name: "api", color: 36, args: ["wrangler", "dev", "--config", "worker/wrangler.toml", "--port", "8787", "--test-scheduled"] },
  { name: "web", color: 35, args: ["vite", "--port", "5173", "--strictPort"] },
].map(({ name, color, args }) => {
  // Windows needs a shell to find npx.cmd; the arguments are fixed strings above, so one command line is safe.
  const child = isWin
    ? spawn(`npx ${args.join(" ")}`, { shell: true, stdio: ["ignore", "pipe", "pipe"] })
    : spawn("npx", args, { stdio: ["ignore", "pipe", "pipe"] });
  const tag = `\x1b[${color}m[${name}]\x1b[0m `;
  const pipe = (stream, out) => {
    let buf = "";
    stream.on("data", (d) => {
      buf += d;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) out.write(tag + line + "\n");
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on("exit", (code) => {
    if (!stopping) {
      console.log(`${tag}exited (${code}); stopping everything.`);
      stop(code ?? 1);
    }
  });
  return child;
});

console.log("\n  App:  http://localhost:5173\n  API:  http://localhost:8787\n  Demo data: npm run seed (in another terminal)\n  Stop: Ctrl+C\n");

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) {
    if (p.exitCode !== null) continue;
    if (isWin) spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" });
    else p.kill("SIGINT");
  }
  setTimeout(() => process.exit(code), 500);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

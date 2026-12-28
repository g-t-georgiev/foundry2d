/**
 * `vp run dev:at -- <port>`: the whole site in development (`vp run dev`)
 * with its ports starting at `<port>` instead of 3000, e.g. while a game's
 * own dev server holds 3000 (`GS2D_PORT_BASE`, see packages/workspace/vite/site.ts).
 */
import { spawn } from "node:child_process";
import process from "node:process";

const base = process.argv.slice(2).find((a) => /^\d+$/.test(a));
if (!base) {
  console.error("Usage: vp run dev:at -- <port>");
  process.exit(2);
}
const child = spawn("vp run dev", {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, GS2D_PORT_BASE: base },
});
// Ctrl+C is how the servers are meant to end. It reaches them too: wait for
// them, and don't count it as a failure (Windows gives it the exit code
// 0xC000013A, shown as -1073741510).
let stopped = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopped = true));
child.on("exit", (code) => process.exit(stopped ? 0 : (code ?? 1)));

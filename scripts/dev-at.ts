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
const child = spawn("vp", ["run", "dev"], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, GS2D_PORT_BASE: base },
});
child.on("exit", (code) => process.exit(code ?? 0));

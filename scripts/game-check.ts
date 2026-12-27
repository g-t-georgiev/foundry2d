/**
 * `vp run game:check -- <game folder>`: checks a game against its gs2d.json
 * (roadmap 12.5), reading only. Every asset where the manifest places it is
 * checked against its contract and what the game requires, and the clips
 * of its Aseprite drawings against the ones it needs. Exits with 1
 * when something is wrong.
 */
import process from "node:process";
import { checkFolder, checkLines } from "../apps/packer/node/checkFolder";

const folder = process.argv.slice(2).find((a) => a !== "--");
if (!folder) {
  console.error("Usage: vp run game:check -- <game folder>");
  process.exit(2);
}
const report = await checkFolder(folder);
console.log(`${report.game} (${folder})`);
for (const line of checkLines(report)) console.log(line);
process.exit(report.errors.length ? 1 : 0);

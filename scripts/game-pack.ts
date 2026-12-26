/**
 * `vp run game:pack -- <game folder>`: packs the game's Aseprite drawings
 * without a window (roadmap 12b.5), for every pack that asks for it, and
 * writes the sheets where its gs2d.json says. Exits with 1 when a pack
 * couldn't be made.
 */
import process from "node:process";
import { packGame, reportLines } from "../apps/packer/node/packGame";

const folder = process.argv.slice(2).find((a) => a !== "--");
if (!folder) {
  console.error("Usage: vp run game:pack -- <game folder>");
  process.exit(2);
}
try {
  const reports = await packGame(folder);
  for (const line of reports.flatMap(reportLines)) console.log(line);
  if (!reports.length) {
    console.log(
      'No pack has "Pack Aseprite files beside this pack" on. Turn it on in Packer and save the pack beside the drawings.'
    );
  }
  process.exitCode = reports.some((r) => r.error) ? 1 : 0;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}

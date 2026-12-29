/**
 * Draws the desktop app's icon: `apps/desktop/icon.svg` and every file in
 * `apps/desktop/src-tauri/icons/`. Run `vpx scripts/icons.ts` after changing it.
 * Small sizes have measures of their own, in whole pixels, so their edges stay sharp.
 */
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "../apps/desktop");
const icons = join(desktop, "src-tauri/icons");

const DARK = "#15131f";
/** Light edge, face and dark bottom edge. */
const COLOURS = {
  blue: ["#93bafa", "#3b82f6", "#284f9c"],
  yellow: ["#fce37e", "#facc15", "#967a19"],
  red: ["#f69898", "#ef4444", "#902b34"],
  purple: ["#cfa2fb", "#a855f7", "#67359c"],
  green: ["#85dfa6", "#22c55e", "#197543"],
} as const;

interface Measures {
  size: number;
  /** Around the dark plate, and from its edge to the blocks. */
  margin: number;
  edge: number;
  /** The plate's corners, and those of the gaps around green and yellow. */
  corner: number;
  gapCorner: number;
  gap: number;
  /** The blocks' dark bottom edge and their light one. */
  depth: number;
  light: number;
  yellow: { left: number; bottom: number };
  green: { left: number; top: number; bottom: number };
  redRight: number;
  blueBottom: number;
}

const measures = (
  [size, margin, edge, corner, gapCorner, gap, depth, light]: number[],
  [yellowLeft, yellowBottom, greenLeft, greenTop, greenBottom, redRight, blueBottom]: number[]
): Measures => ({
  size: size,
  margin: margin,
  edge: edge,
  corner: corner,
  gapCorner: gapCorner,
  gap: gap,
  depth: depth,
  light: light,
  yellow: { left: yellowLeft, bottom: yellowBottom },
  green: { left: greenLeft, top: greenTop, bottom: greenBottom },
  redRight: redRight,
  blueBottom: blueBottom,
});

const LARGE = measures([248, 2, 11, 22, 9, 8, 11, 6], [148, 136, 78, 92, 172, 108, 116]);
const SMALL = [
  measures([16, 0, 1, 2, 0, 1, 1, 0], [10, 8, 5, 6, 11, 7, 7]),
  measures([20, 0, 1, 2, 0, 1, 1, 0], [12, 10, 6, 7, 14, 9, 9]),
  measures([24, 0, 1, 3, 0, 1, 1, 1], [14, 13, 7, 9, 17, 10, 11]),
  measures([32, 0, 2, 3, 0, 1, 2, 1], [19, 17, 10, 12, 23, 14, 15]),
  measures([40, 0, 2, 4, 0, 1, 2, 1], [24, 22, 12, 15, 28, 17, 19]),
  measures([48, 0, 2, 4, 2, 2, 2, 1], [29, 26, 15, 18, 33, 21, 22]),
  measures([64, 0, 3, 5, 2, 2, 3, 2], [38, 35, 20, 24, 44, 28, 30]),
];

function draw(m: Measures): string {
  const { size, margin, gap, gapCorner: round, depth, light, yellow, green } = m;
  const near = margin + m.edge;
  const far = size - near;
  const box = (x: number, y: number, right: number, bottom: number, fill: string, rx = 0) =>
    `<rect x="${x}" y="${y}" width="${right - x}" height="${bottom - y}"${rx ? ` rx="${rx}"` : ""} fill="${fill}"/>`;
  const block = (
    colour: keyof typeof COLOURS,
    x: number,
    y: number,
    right: number,
    bottom: number
  ) => {
    const [edge, face, dark] = COLOURS[colour];
    return (
      box(x, y, right, bottom, dark) +
      box(x, y, right, bottom - depth, edge) +
      box(x + light, y + light, right, bottom - depth, face)
    );
  };
  // The gap around yellow, which lies on green's right end.
  const left = yellow.left - gap;
  const bottom = yellow.bottom + gap;
  const around = `M${left} ${near}V${bottom - round}a${round} ${round} 0 0 0 ${round} ${round}H${far}V${near}Z`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    box(margin, margin, size - margin, size - margin, DARK, m.corner),
    block("blue", near, near, left, m.blueBottom),
    block("red", near, m.blueBottom + gap, m.redRight, far),
    block("purple", m.redRight + gap, green.bottom + gap, far, far),
    box(green.left - gap, green.top - gap, far, green.bottom + gap, DARK, round),
    block("green", green.left, green.top, far, green.bottom),
    round ? `<path d="${around}" fill="${DARK}"/>` : box(left, near, far, bottom, DARK),
    block("yellow", yellow.left, near, far, yellow.bottom),
    "</svg>",
  ].join("");
}

const large = draw(LARGE).replace('width="248" height="248"', 'width="1024" height="1024"');
writeFileSync(join(desktop, "icon.svg"), `${large}\n`);

const browser = await chromium.launch();
const page = await browser.newPage();
async function png(size: number): Promise<Buffer> {
  const own = SMALL.find((m) => m.size === size);
  const url = `data:image/svg+xml;base64,${Buffer.from(own ? draw(own) : large).toString("base64")}`;
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>*{margin:0}img{display:block}</style><img src="${url}" width="${size}" height="${size}">`
  );
  return page.screenshot({ omitBackground: true });
}
for (const [file, size] of [
  ["32x32.png", 32],
  ["64x64.png", 64],
  ["128x128.png", 128],
  ["128x128@2x.png", 256],
  ["icon.png", 512],
] as const) {
  writeFileSync(join(icons, file), await png(size));
}

// Windows. Tauri gives the first to the app's windows.
const sizes = [32, 16, 20, 24, 40, 48, 64, 256];
const pictures: Buffer[] = [];
for (const size of sizes) pictures.push(await png(size));
await browser.close();
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let at = head.length;
sizes.forEach((size, i) => {
  const entry = 6 + 16 * i;
  head[entry] = head[entry + 1] = size % 256; // 0 stands for 256
  head.writeUInt16LE(1, entry + 4);
  head.writeUInt16LE(32, entry + 6);
  head.writeUInt32LE(pictures[i].length, entry + 8);
  head.writeUInt32LE(at, entry + 12);
  at += pictures[i].length;
});
writeFileSync(join(icons, "icon.ico"), Buffer.concat([head, ...pictures]));

// macOS: Tauri makes the file, from the large drawing.
const made = mkdtempSync(join(tmpdir(), "gs2d-icons-"));
const tauri = createRequire(join(desktop, "package.json")).resolve("@tauri-apps/cli/tauri.js");
execFileSync(process.execPath, [tauri, "icon", "icon.svg", "-o", made], {
  cwd: desktop,
  stdio: ["ignore", "ignore", "inherit"],
});
copyFileSync(join(made, "icon.icns"), join(icons, "icon.icns"));
rmSync(made, { recursive: true });

/**
 * `vp run examples:assets`: writes the example games' files (roadmap 13.5)
 * into each of them: the drawings, the pack and the sheet it makes, the
 * LDtk project and gs2d.json. The three play the same game, so their files
 * are the same but for the name and the port.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packGame, reportLines } from "../apps/packer/node/packGame";
import { ldtkText, starterLdtk } from "../packages/contracts/src/ldtkStarter";
import type { GameManifest } from "../packages/contracts/src";
import { writeAseprite } from "../packages/formats/src";

const EXAMPLES = [
  { dir: "canvas", name: "Coins (canvas)", port: 4191 },
  { dir: "pixi", name: "Coins (PixiJS)", port: 4192 },
  { dir: "phaser", name: "Coins (Phaser)", port: 4193 },
];

const COLORS: Record<string, [number, number, number]> = {
  k: [32, 24, 40],
  t: [72, 190, 180],
  m: [130, 144, 170],
  y: [250, 204, 60],
  o: [214, 140, 40],
  w: [255, 246, 200],
  n: [139, 90, 43],
  g: [110, 200, 110],
};

/** A little robot: an aerial to one side and one eye, so it also shows when mirrored. */
const HEAD = [
  "................",
  "..........y.....",
  "..........t.....",
  "....tttttttt....",
  "...tttttttttt...",
  "...ttkkkkkktt...",
  "...ttkkkwwktt...",
  "...ttkkkwwktt...",
  "...ttkkkkkktt...",
  "...tttttttttt...",
  "....tttttttt....",
  "...m.mmmmmm.m...",
];
const COIN = [
  ["..yyyy..", ".ywwyyo.", "ywyyyyyo", "ywyyyyyo", "ywyyyyyo", "yyyyyyyo", ".yyyyoo.", "..oooo.."],
  ["...yy...", "..ywyo..", "..wyyo..", "..wyyo..", "..wyyo..", "..yyyo..", "..yyoo..", "...oo..."],
  ["...yo...", "...yo...", "...yo...", "...yo...", "...yo...", "...yo...", "...yo...", "...yo..."],
  ["...yy...", "..oywy..", "..oyyw..", "..oyyw..", "..oyyw..", "..oyyy..", "..ooyy..", "...oo..."],
];
/** Longer than high and different at each end, so a sprite stored turned shows when drawn wrong. */
const SIGN = [
  "nnnnnnnnnnnnnnnnnnnnnnnnnnnn....",
  "nggggggggggggggggggggggggggnn...",
  "ngwwwgwgggwgwgwwwggggggwgggggnn.",
  "ngwgggwgggwgwggwgggwwwwwwgggggnn",
  "ngwwggggwggggwggwggwwwwwwwgggggn",
  "ngwgggwgggwgwggwgggwwwwwwgggggnn",
  "ngwwwgwgggwgwggwggggggwgggggnn..",
  "nggggggggggggggggggggggggggnn...",
  "nnnnnnnnnnnnnnnnnnnnnnnnnnnn....",
  ".............nnn................",
];

interface Drawing {
  name: string;
  tags: { name: string; frames: string[][]; ms: number }[];
}

const DRAWINGS: Drawing[] = [
  {
    name: "hero",
    tags: [
      {
        name: "hero.idle",
        frames: [
          [...HEAD, "...m.mmmmmm.m...", "......mmmm......", ".....mm..mm.....", "....mmm..mmm...."],
        ],
        ms: 100,
      },
      {
        name: "hero.walk",
        frames: [
          [...HEAD, "...m.mmmmmm.m...", "......mmmm......", "....mm....mm....", "...mmm.....mmm.."],
          [...HEAD, ".....mmmmmm.....", "......mmmm......", ".......mm.......", "......mmmm......"],
        ],
        ms: 120,
      },
    ],
  },
  { name: "coin", tags: [{ name: "coin", frames: COIN, ms: 140 }] },
  { name: "sign", tags: [{ name: "sign", frames: [SIGN], ms: 100 }] },
];

async function drawing({ tags }: Drawing): Promise<Uint8Array> {
  const all = tags.flatMap((tag) => tag.frames.map((rows) => ({ rows, ms: tag.ms })));
  const width = all[0].rows[0].length;
  const height = all[0].rows.length;
  let at = 0;
  return writeAseprite({
    width,
    height,
    layers: [{ name: "Layer 1", visible: true, locked: false, opacity: 255 }],
    frames: all.map(({ rows, ms }) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (const [y, row] of rows.entries()) {
        if (row.length !== width) throw new Error(`"${row}" isn't ${width} wide.`);
        for (const [x, letter] of row.split("").entries()) {
          if (letter !== ".") data.set([...COLORS[letter], 255], (y * width + x) * 4);
        }
      }
      return { duration: ms, cels: [data] };
    }),
    tags: tags.map(({ name, frames }) => {
      const from = at;
      at += frames.length;
      return { name, from, to: at - 1, direction: 0, repeat: 0, color: [80, 160, 240] };
    }),
    palette: Object.values(COLORS).map(([r, g, b]) => [r, g, b, 255]),
    grid: [0, 0, 8, 8],
  });
}

const LEVELS: Record<string, string[]> = {
  First: [
    "####################",
    "#......#...........#",
    "#.S....#..o........#",
    "#......#.......#...#",
    "#.P....#....####...#",
    "#...............o..#",
    "#..o...####........#",
    "#......#...........#",
    "#......#....o......#",
    "#..................#",
    "####################",
  ],
  Second: [
    "####################",
    "#o................o#",
    "#..######..######..#",
    "#..#............#..#",
    "#..#...S........#..#",
    "#.......P..........#",
    "#..#............#..#",
    "#..#............#..#",
    "#..######..######..#",
    "#o................o#",
    "####################",
  ],
};
const ENTITIES: Record<string, string> = { P: "Player", o: "Coin", S: "Sign" };
const CELL = 16;

const manifestOf = (name: string, port: number): GameManifest => ({
  version: 1,
  game: name,
  contracts: { spritesheet: { version: 1, scales: [1, 2] }, animation: 1, level: 2 },
  assets: { spritesheet: "assets/sprites", animation: "assets/sprites", level: "assets/levels" },
  workFiles: "art",
  devServer: `http://localhost:${port}`,
  requires: {
    animation: { clips: ["hero.idle", "hero.walk", "coin", "sign"] },
    level: {
      grids: { collision: ["wall"] },
      entities: Object.values(ENTITIES),
      size: { tileSize: CELL },
      rules: [
        { entity: "Player", count: 1, why: "It is where the hero starts." },
        ...["Player", "Coin"].map((entity) => ({
          entity,
          at: "middle" as const,
          on: { grid: "collision", values: [null] },
        })),
        { entity: "Coin", min: 1, why: "The level ends when every coin is taken." },
      ],
    },
  },
});

type Json = Record<string, unknown>;

/** The starter project the hub makes, with the levels above drawn into it. */
function project(manifest: GameManifest): string {
  // The same ids every time, so writing the files again changes nothing.
  let ids = 0;
  const newId = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;
  const made = starterLdtk(manifest, { level: "First", newId }) as Json & {
    defs: { entities: (Json & { identifier: string; uid: number; color: string })[] };
    levels: (Json & { uid: number; layerInstances: Json[] })[];
    nextUid: number;
  };
  const [empty] = made.levels;
  made.levels = Object.entries(LEVELS).map(([identifier, rows], i) => {
    const level = structuredClone(empty);
    const columns = rows[0].length;
    const size = { pxWid: columns * CELL, pxHei: rows.length * CELL };
    const worldX = i * (size.pxWid + CELL);
    if (i) Object.assign(level, { uid: made.nextUid++, iid: newId() });
    Object.assign(level, { identifier, worldX, ...size });
    for (const layer of level.layerInstances) {
      Object.assign(layer, { __cWid: columns, __cHei: rows.length, levelId: level.uid });
      if (i) layer.iid = newId();
      if (layer.__type === "IntGrid") {
        layer.intGridCsv = rows.flatMap((row) => row.split("").map((c) => (c === "#" ? 1 : 0)));
        continue;
      }
      layer.entityInstances = rows.flatMap((row, y) =>
        row.split("").flatMap((c, x) => {
          const def = made.defs.entities.find((e) => e.identifier === ENTITIES[c]);
          if (!def) return [];
          const px = [(x + 0.5) * CELL, (y + 0.5) * CELL];
          return {
            __identifier: def.identifier,
            __grid: [x, y],
            __pivot: [0.5, 0.5],
            __tags: [],
            __tile: null,
            __smartColor: def.color,
            iid: newId(),
            width: def.width,
            height: def.height,
            defUid: def.uid,
            px,
            fieldInstances: [],
            __worldX: worldX + px[0],
            __worldY: px[1],
          };
        })
      );
    }
    return level;
  });
  return ldtkText(made);
}

const PACK = {
  format: "gs2d.pack",
  version: 1,
  name: "sprites",
  settings: {
    algorithm: "maxrects",
    allowRotation: true,
    padding: 2,
    trim: true,
    alias: true,
    dataFormat: "gs2d",
    imageFormat: "png",
    scales: [1],
    animations: true,
    drawings: true,
  },
  sprites: [],
};

const root = join(dirname(fileURLToPath(import.meta.url)), "../examples");
for (const { dir, name, port } of EXAMPLES) {
  const game = join(root, dir);
  const manifest = manifestOf(name, port);
  for (const folder of ["art", "assets/levels", "assets/sprites"]) {
    mkdirSync(join(game, folder), { recursive: true });
  }
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  writeFileSync(join(game, "gs2d.json"), json(manifest));
  writeFileSync(join(game, "art/sprites.gs2dpack"), json(PACK));
  for (const d of DRAWINGS) writeFileSync(join(game, `art/${d.name}.aseprite`), await drawing(d));
  writeFileSync(join(game, "assets/levels/coins.ldtk"), project(manifest));
  for (const report of await packGame(game)) {
    if (report.error) throw new Error(report.error);
    for (const line of reportLines(report)) console.log(`${dir}: ${line}`);
  }
}

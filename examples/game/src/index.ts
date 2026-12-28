/**
 * "Coins", the game of the adapters' examples (roadmap 13.5): everything
 * but the drawing, which each example does with its engine. It plays the
 * levels of an LDtk project and takes saved assets while it runs.
 */
import {
  clipsOfSheet,
  connectStudio,
  GameClock,
  type HotChannel,
  type LevelAsset,
  type LevelRef,
} from "@gs2d/contracts";
import { loadAssets, type Assets, type Files, type SheetFiles } from "./assets";
import { World, type Actor } from "./world";

export type { Actor, Files, SheetFiles };
export { World };

/** What an example draws with its engine. */
export interface View {
  /** Another level, or the same one after an edit: its walls, and the size to show. */
  showLevel(level: LevelAsset, isWall: (column: number, row: number) => boolean): void;
  /** Everything that moves, every frame; `ms` of the game played since it started. */
  draw(actors: readonly Actor[], ms: number): void;
  /** The sheet was saved again. */
  replaceSheet(sheet: SheetFiles): void;
}

export const WALL_COLOR = "#3b4a6b";
export const FLOOR_COLOR = "#1b2030";

const KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
  ArrowUp: [0, -1],
  KeyW: [0, -1],
  ArrowDown: [0, 1],
  KeyS: [0, 1],
};

let taken: ((assets: Assets) => void) | null = null;

let lastReload = 0;

/** Takes the files again after one was saved; a file that can't be read leaves the game as it is. */
export async function reload(files: Files): Promise<void> {
  const mine = ++lastReload;
  // A file read while it was being written is whole a moment later.
  for (const wait of [0, 100, 500]) {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    try {
      const assets = await loadAssets(files);
      // Several files saved at once: only the last look at them counts.
      if (mine === lastReload) taken?.(assets);
      return;
    } catch (error) {
      if (mine !== lastReload) return;
      if (wait === 500) console.warn("The saved assets can't be used:", error);
    }
  }
}

export async function startGame(options: {
  /** The game's name, as in its gs2d.json. */
  name: string;
  files: Files;
  hot: HotChannel | undefined;
  createView: (sheet: SheetFiles, level: LevelAsset) => Promise<View> | View;
}): Promise<void> {
  let assets = await loadAssets(options.files);
  let playing = 0;
  let world = new World(assets.levels[0].level);
  const view = await options.createView(assets.sheet, world.level);
  const show = () => view.showLevel(world.level, (c, r) => world.isWall(c, r));

  const play = (index: number) => {
    world = new World(assets.levels[index].level);
    playing = index;
    show();
  };
  const refOf = (index: number): LevelRef => {
    const { file, level } = assets.levels[index];
    return { file, level: level.id };
  };
  const find = ({ file, level }: LevelRef) =>
    assets.levels.findIndex((l) => l.file === file && l.level.id === level);

  const clock = new GameClock();
  const studio = connectStudio(options.hot, {
    name: options.name,
    clock,
    inspect: () => ({
      things: world.actors.map(({ id, clip, x, y, flipX }) => ({
        id,
        name: id === "player" ? "Player" : world.level.entities?.find((e) => e.id === id)?.type,
        clip,
        values: { x, y, flipX },
        editable: id === "player" ? ["x", "y", "flipX"] : [],
      })),
      clips: [...clipsOfSheet(assets.sheet.asset, assets.sheet.animation).keys()],
    }),
    playClip: (id, clip) => {
      if (clip) world.tried.set(id, clip);
      else world.tried.delete(id);
    },
    setValue: (id, name, value) => {
      if (id !== "player") throw new Error("Only the player can be changed.");
      Object.assign(world.player, { [name]: value });
    },
    currentLevel: () => refOf(playing),
    playLevel: async (level) => {
      // The file as it is now: it may have been saved a moment ago.
      assets = await loadAssets(options.files);
      const index = find(level);
      if (index < 0) throw new Error(`${level.file} has no level called "${level.level}".`);
      play(index);
    },
  });

  taken = (fresh) => {
    const index = fresh.levels.findIndex(
      (l) => l.file === assets.levels[playing].file && l.level.id === world.level.id
    );
    assets = fresh;
    view.replaceSheet(fresh.sheet);
    if (index < 0) {
      play(0);
      studio.changed();
      return;
    }
    playing = index;
    world.change(fresh.levels[index].level);
    show();
  };

  const held = new Set<string>();
  addEventListener("keydown", (e) => {
    if (!KEYS[e.code]) return;
    e.preventDefault();
    held.add(e.code);
  });
  addEventListener("keyup", (e) => held.delete(e.code));
  addEventListener("blur", () => held.clear());

  show();
  const start = performance.now();
  let last = start;
  let played = 0;
  const frame = (now: number) => {
    // A tab in the background comes back without a jump.
    const ms = clock.advance(Math.min(50, Math.max(0, now - last)));
    played += ms;
    last = now;
    const ways = [...held].map((code) => KEYS[code]);
    const way = (axis: 0 | 1) => Math.sign(ways.reduce((sum, w) => sum + w[axis], 0));
    if (ms) world.step(ms / 1000, way(0), way(1));
    if (!world.coins.length) {
      play((playing + 1) % assets.levels.length);
      studio.changed();
    }
    view.draw(world.actors, played);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

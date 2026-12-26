/**
 * The link between Game Studio 2D and a running game, version 1 (roadmap
 * 13.4): "play this level", "these assets changed". The two meet at the
 * game's dev server, which passes the messages on (the `gs2dStudioLink` Vite
 * plugin, packages/workspace/vite/studioLink.ts). Development only.
 *
 * A game copies this file and calls `connectStudio` once its page runs.
 * Everything a game can do is optional.
 */

export const LINK_PROTOCOL = 1;
/** Where the dev server answers the studio: events on GET, a message on POST. */
export const LINK_PATH = "/__gs2d/link";

/** What the studio may ask of a game. */
export type GameAbility = "level" | "assets";

/** A level: its LDtk project, from the game's folder with `/`, and its name in it. */
export interface LevelRef {
  file: string;
  level: string;
}

/** What a page of the game says about itself, when it starts and when its level changes. */
export interface GameHello {
  type: "hello";
  protocol: number;
  /** The game's name, as in its gs2d.json. */
  game: string;
  can: GameAbility[];
  /** The level it plays, when it says so. */
  level?: LevelRef | null;
}

/** The answer to a request, by its id. */
export interface GameAnswer {
  type: "answer";
  id: string;
  ok: boolean;
  /** What went wrong, for the user. */
  message?: string;
}

export type GameMessage = GameHello | GameAnswer;

/** What the studio hears: the game's messages with the page they are from, and pages that closed. */
export type LinkEvent = (GameMessage & { page: number }) | { type: "bye"; page: number };

/** What the studio asks. Pages that can't do it are not asked. */
export type StudioRequest =
  | ({ type: "level"; id: string } & LevelRef)
  /** Files of the game's asset folders that were written or removed, from the game's folder. */
  | { type: "assets"; id: string; paths: string[] };

/** The part of `import.meta.hot` this uses (Vite's own type fits it). */
export interface HotChannel {
  on(event: "gs2d:studio", listener: (request: StudioRequest) => void): void;
  send(event: string, data?: unknown): void;
}

/** What a game can do for the studio. A function that throws tells the user why it couldn't. */
export interface LinkedGame {
  /** The game's name, as in its gs2d.json. */
  name: string;
  /** Starts a level from its beginning. */
  playLevel?(level: LevelRef): void | Promise<void>;
  /** Reads changed files again; not needed where the dev server's hot reload does it. */
  reloadAssets?(paths: string[]): void | Promise<void>;
  /** The level being played. */
  currentLevel?(): LevelRef | null;
}

/**
 * Links a page of the game to the studio. Call `changed()` on the result
 * when another level is played. Without a dev server (`hot` undefined, as
 * in a built game) it does nothing.
 */
export function connectStudio(hot: HotChannel | undefined, game: LinkedGame): { changed(): void } {
  if (!hot) return { changed: () => undefined };
  const tell = (message: GameMessage) => hot.send("gs2d:game", message);
  const changed = () => {
    const can: GameAbility[] = [];
    if (game.playLevel) can.push("level");
    if (game.reloadAssets) can.push("assets");
    tell({
      type: "hello",
      protocol: LINK_PROTOCOL,
      game: game.name,
      can,
      ...(game.currentLevel ? { level: game.currentLevel() } : {}),
    });
  };
  const run = async (request: StudioRequest) => {
    if (request.type === "level") {
      await game.playLevel?.({ file: request.file, level: request.level });
    } else if (request.type === "assets") {
      await game.reloadAssets?.(request.paths);
    }
  };
  hot.on("gs2d:studio", (request: StudioRequest) => {
    run(request).then(
      () => {
        tell({ type: "answer", id: request.id, ok: true });
        if (request.type === "level") changed();
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        tell({ type: "answer", id: request.id, ok: false, message });
      }
    );
  });
  changed();
  return { changed };
}

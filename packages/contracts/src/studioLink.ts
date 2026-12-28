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
export type GameAbility = "level" | "assets" | "inspect" | "clip" | "value" | "clock";

/** A value of something in the game, as the inspector shows and edits it. */
export type InspectedValue = number | string | boolean | null;

/** Something in the running game: a player, an enemy, a door. */
export interface InspectedThing {
  /** Stays the same as long as the thing is there. */
  id: string;
  /** For the user; the id without it. */
  name?: string;
  /** The clip it plays. */
  clip?: string | null;
  values?: Record<string, InspectedValue>;
  /** Which of the values can be set; none without it. */
  editable?: string[];
}

/** How the game's time runs. */
export interface ClockState {
  paused: boolean;
  /** 1 is the game's own speed. */
  speed: number;
}

/** What a page shows the inspector. */
export interface Inspection {
  things: InspectedThing[];
  /** The clips it can play on a thing. */
  clips?: string[];
  clock?: ClockState;
}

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
  /** What was asked for: of "inspect". */
  inspection?: Inspection;
}

export type GameMessage = GameHello | GameAnswer;

/** What the studio hears: the game's messages with the page they are from, and pages that closed. */
export type LinkEvent = (GameMessage & { page: number }) | { type: "bye"; page: number };

/** What the studio asks. Pages that can't do it are not asked. */
export type StudioRequest =
  | ({ type: "level"; id: string } & LevelRef)
  /** Files of the game's asset folders that were written or removed, from the game's folder. */
  | { type: "assets"; id: string; paths: string[] }
  | { type: "inspect"; id: string }
  /** Plays a clip on a thing whatever the game does with it; `null` gives it back to the game. */
  | { type: "clip"; id: string; thing: string; clip: string | null }
  | { type: "value"; id: string; thing: string; name: string; value: InspectedValue }
  /** Pauses the game or lets it go on, sets its speed, or plays one step of a paused one. */
  | { type: "clock"; id: string; paused?: boolean; speed?: number; step?: boolean };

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
  /** What is in the game now, for the inspector; asked a few times a second while it is open. */
  inspect?(): Omit<Inspection, "clock">;
  /** Plays a clip on a thing until `null` gives it back to the game. */
  playClip?(thing: string, clip: string | null): void;
  setValue?(thing: string, name: string, value: InspectedValue): void;
  /** The game's time, so it can be paused, slowed and stepped. */
  clock?: GameClock;
}

/**
 * The game's time, as the studio may hold it. The game gives every frame's
 * time to `advance` and plays what comes back: nothing while it is paused.
 */
export class GameClock implements ClockState {
  paused = false;
  speed = 1;
  private steps = 0;

  /** `stepMs`: how long one step is, a frame at 60 a second without it. */
  constructor(private readonly stepMs = 1000 / 60) {}

  /** Plays one step while paused. */
  step(): void {
    this.steps++;
  }

  /** How many ms of the game to play for `ms` that passed. */
  advance(ms: number): number {
    if (!this.paused) {
      this.steps = 0;
      return ms * this.speed;
    }
    if (!this.steps) return 0;
    this.steps--;
    return this.stepMs;
  }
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
    if (game.inspect) can.push("inspect");
    if (game.playClip) can.push("clip");
    if (game.setValue) can.push("value");
    if (game.clock) can.push("clock");
    tell({
      type: "hello",
      protocol: LINK_PROTOCOL,
      game: game.name,
      can,
      ...(game.currentLevel ? { level: game.currentLevel() } : {}),
    });
  };
  const run = async (request: StudioRequest): Promise<Inspection | void> => {
    const { clock } = game;
    if (request.type === "level") {
      await game.playLevel?.({ file: request.file, level: request.level });
    } else if (request.type === "assets") {
      await game.reloadAssets?.(request.paths);
    } else if (request.type === "inspect") {
      const { things, clips } = game.inspect?.() ?? { things: [] };
      return { things, clips, clock: clock && { paused: clock.paused, speed: clock.speed } };
    } else if (request.type === "clip") {
      game.playClip?.(request.thing, request.clip);
    } else if (request.type === "value") {
      game.setValue?.(request.thing, request.name, request.value);
    } else if (request.type === "clock" && clock) {
      clock.paused = request.paused ?? clock.paused;
      clock.speed = request.speed ?? clock.speed;
      if (request.step) clock.step();
    }
  };
  hot.on("gs2d:studio", (request: StudioRequest) => {
    run(request).then(
      (inspection) => {
        tell({ type: "answer", id: request.id, ok: true, ...(inspection && { inspection }) });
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

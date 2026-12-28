import {
  LINK_PATH,
  LINK_PROTOCOL,
  type GameAbility,
  type GameAnswer,
  type GameHello,
  type Inspection,
  type LevelRef,
  type LinkEvent,
  type StudioRequest,
} from "@gs2d/contracts";

/*
 * The studio's end of the link to a running game (roadmap 13.4), through
 * the game's dev server and its `gs2dStudioLink` plugin.
 */

/** A page of the game that runs now. */
export type RunningGame = GameHello & { page: number };

export interface GameLink {
  /** The game's pages that run now, in the order they were opened. */
  readonly pages: readonly RunningGame[];
  /** Asks the running game to play a level. Returns what to tell the user. */
  playLevel(level: LevelRef): Promise<string>;
  /** Tells the game which asset files changed, when it asks to know. */
  assetsChanged(paths: string[]): Promise<void>;
  /** What is in the game now; `null` when it doesn't say. */
  inspect(): Promise<Inspection | null>;
  /** Asks for a change from the inspector. Returns why it couldn't be made, or "". */
  change(asked: InspectorChange): Promise<string>;
  stop(): void;
}

/** How long the game has to answer, in ms. */
const ANSWER_WAIT = 5000;
/** How often a dev server that doesn't answer is tried again, in ms. */
const RETRY = 3000;

/** `Omit` for each request on its own. */
type Asked = StudioRequest extends infer R
  ? R extends StudioRequest
    ? Omit<R, "id">
    : never
  : never;

/** What the inspector asks of a game. */
export type InspectorChange = Extract<Asked, { type: "clip" | "value" | "clock" }>;

type Answer = Pick<GameAnswer, "ok" | "message" | "inspection"> & { page?: number };

/** Follows the game at a dev server; `changed` is called when its pages or their levels change. */
export function linkToGame(devServer: string, changed: () => void): GameLink {
  const address = new URL(LINK_PATH, devServer).href;
  const pages = new Map<number, RunningGame>();
  const waiting = new Map<string, (answer: Answer) => void>();
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const lost = () => {
    source?.close();
    source = null;
    if (pages.size) {
      pages.clear();
      changed();
    }
    clearTimeout(retry);
    if (!stopped) retry = setTimeout(connect, RETRY);
  };

  const connect = () => {
    if (typeof EventSource === "undefined") return;
    source = new EventSource(address);
    source.onerror = lost;
    source.onmessage = ({ data }: MessageEvent<string>) => {
      const event = JSON.parse(data) as LinkEvent;
      if (event.type === "answer") {
        waiting.get(event.id)?.(event);
        return;
      }
      if (event.type === "bye") pages.delete(event.page);
      else if (event.type === "hello") pages.set(event.page, event);
      else return;
      changed();
    };
  };
  connect();

  const able = (ability: GameAbility): RunningGame | undefined =>
    [...pages.values()]
      .reverse() // the page opened last
      .find((p) => p.protocol === LINK_PROTOCOL && p.can.includes(ability));

  /** Sends a request to every page that can do it; the first answer counts, or that of `page`. */
  const ask = async (request: Asked, page?: number): Promise<Answer> => {
    const id = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = new Promise<Answer>((resolve) => {
      waiting.set(id, (given) => {
        if (page === undefined || given.page === page) resolve(given);
      });
      timer = setTimeout(() => resolve({ ok: false, message: "It didn't answer." }), ANSWER_WAIT);
    });
    try {
      // Plain text keeps it a simple request; the server decides by the page's origin.
      const sent = await fetch(address, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ ...request, id }),
      });
      if (!sent.ok) return { ok: false, message: `Its dev server answered ${sent.status}.` };
      return await answer;
    } catch {
      return { ok: false, message: "Its dev server doesn't answer." };
    } finally {
      clearTimeout(timer);
      waiting.delete(id);
    }
  };

  return {
    get pages() {
      return [...pages.values()];
    },
    async playLevel({ file, level }) {
      if (!able("level")) return "The game isn't running, or can't be asked to play a level.";
      const { ok, message } = await ask({ type: "level", file, level });
      return ok ? `The game plays ${level}.` : `The game can't play ${level}. ${message ?? ""}`;
    },
    async assetsChanged(paths) {
      if (paths.length && able("assets")) await ask({ type: "assets", paths });
    },
    async inspect() {
      // Opened last: most likely the one in the studio's window.
      const page = able("inspect")?.page;
      if (page === undefined) return null;
      return (await ask({ type: "inspect" }, page)).inspection ?? null;
    },
    async change(asked) {
      if (!able(asked.type)) return "The game can't do that.";
      const { ok, message } = await ask(asked);
      return ok ? "" : `The game can't do that. ${message ?? ""}`;
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      source?.close();
      source = null;
    },
  };
}

import { resolve } from "node:path";
import { packGame, reportLines } from "./packGame";

export { packGame, reportLines };

/** The part of Vite's dev server the plugin uses, so a game needs no types from here. */
interface DevServer {
  config: {
    root: string;
    logger: { info(text: string): void; warn(text: string): void; error(text: string): void };
  };
  watcher: {
    add(path: string): unknown;
    on(event: "all", listener: (event: string, path: string) => void): unknown;
  };
}

export interface PackOptions {
  /** The game's folder, where its gs2d.json is. Defaults to Vite's root. */
  dir?: string;
}

/** Programs write a file in several steps; packing waits until it is quiet. */
const QUIET = 150;

/**
 * Packs a game's Aseprite drawings while its dev server runs: at the start,
 * and whenever a drawing or a pack is saved. The sheets land in the game's
 * asset folder, so the game reloads them like any other file. Development
 * only.
 */
export function gs2dPack(options: PackOptions = {}) {
  return {
    name: "gs2d-pack",
    apply: "serve" as const,
    configureServer({ config, watcher }: DevServer) {
      const dir = resolve(config.root, options.dir ?? ".");
      const { logger } = config;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let running = false;
      let again = false;
      let last = "";
      const run = async () => {
        if (running) {
          again = true;
          return;
        }
        running = true;
        try {
          const reports = await packGame(dir);
          const quiet = reports.every((r) => !r.error && !r.written.length);
          const text = reports.flatMap(reportLines).join("\n");
          // A problem is said once, not again at every save of something else.
          if (!quiet && text !== last) {
            for (const report of reports) {
              for (const line of reportLines(report)) {
                logger[report.error ? "error" : "info"](`[gs2d] ${line}`);
              }
            }
          }
          last = quiet ? "" : text;
        } catch (error) {
          logger.error(`[gs2d] ${(error as Error).message}`);
        }
        running = false;
        if (again) {
          again = false;
          await run();
        }
      };
      if (options.dir !== undefined) watcher.add(dir);
      watcher.on("all", (_event, path) => {
        if (!/(\.(aseprite|ase|piskel|gs2dpack)|[\\/]gs2d\.json)$/i.test(path)) return;
        clearTimeout(timer);
        timer = setTimeout(() => void run(), QUIET);
      });
      void run();
    },
  };
}

/// <reference types="node" />
/**
 * Lets Game Studio 2D talk to a running game through the game's dev server
 * (roadmap 13.4). The game's pages use Vite's own connection; the studio
 * listens to events at `/__gs2d/link` and posts its requests there. The
 * messages are in packages/contracts/src/studioLink.ts.
 *
 * In the game's Vite config: `plugins: [gs2dStudioLink()]`, and
 * `"devServer": "http://localhost:3000"` in its gs2d.json. One file without
 * dependencies, to copy into the game. Development only.
 *
 * Any page in a browser can reach localhost, so only the studio and pages
 * on this computer are answered.
 */
import { Buffer } from "node:buffer";
import type { IncomingMessage, ServerResponse } from "node:http";

const PATH = "/__gs2d/link";
/** What the studio may ask, as in packages/contracts/src/studioLink.ts. */
const REQUESTS = ["level", "assets", "inspect", "clip", "value", "clock"];
const BODY_LIMIT = 64 * 1024;

/** Whether a page at `origin` is the studio's app, or on this computer. */
export function allowsOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  try {
    const { protocol, hostname } = new URL(origin);
    if (protocol === "tauri:") return hostname === "localhost";
    return (
      /^https?:$/.test(protocol) &&
      ["localhost", "tauri.localhost", "127.0.0.1", "[::1]"].includes(hostname)
    );
  } catch {
    return false; // "null": a sandboxed or local page
  }
}

/** A page of the game, as Vite's connection gives it. */
interface Page {
  send(event: string, data?: unknown): void;
}

/** The part of Vite's dev server the plugin uses, so a game needs no types from here. */
interface DevServer {
  middlewares: {
    use(path: string, handler: (req: IncomingMessage, res: ServerResponse) => void): unknown;
  };
  ws: {
    on(event: string, listener: (data: unknown, page: Page) => void): unknown;
  };
}

interface Message {
  type?: unknown;
  can?: unknown;
}

async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BODY_LIMIT) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function gs2dStudioLink() {
  return {
    name: "gs2d-studio-link",
    apply: "serve" as const,
    configureServer(server: DevServer) {
      const studios = new Set<ServerResponse>();
      const pages = new Map<Page, { id: number; hello: Message }>();
      let lastPage = 0;

      const write = (studio: ServerResponse, event: object) =>
        studio.write(`data: ${JSON.stringify(event)}\n\n`);
      const tellStudios = (event: object) => {
        for (const studio of studios) write(studio, event);
      };

      server.ws.on("gs2d:game", (data, page) => {
        const message = data as Message | null;
        if (message?.type === "hello") {
          const id = pages.get(page)?.id ?? ++lastPage;
          pages.set(page, { id, hello: message });
        }
        const known = pages.get(page);
        if (known) tellStudios({ ...message, page: known.id });
      });
      server.ws.on("vite:client:disconnect", (_data, page) => {
        const known = pages.get(page);
        if (!known) return;
        pages.delete(page);
        tellStudios({ type: "bye", page: known.id });
      });

      const handle = async (req: IncomingMessage, res: ServerResponse) => {
        const answer = (status: number, body: object) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
        };
        const { origin } = req.headers;
        if (!allowsOrigin(origin)) return answer(403, { error: "Only the studio may ask." });
        res.setHeader("Access-Control-Allow-Origin", origin!);
        res.setHeader("Vary", "Origin");
        if (req.method === "GET") {
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
          res.write(": linked\n\n");
          studios.add(res);
          res.on("close", () => studios.delete(res));
          for (const { id, hello } of pages.values()) write(res, { ...hello, page: id });
          return;
        }
        if (req.method !== "POST") return answer(405, { error: "Send GET or POST." });
        let request: Message | null = null;
        try {
          request = JSON.parse((await readBody(req)) ?? "") as Message | null;
        } catch {
          // Answered below.
        }
        const type = request?.type;
        if (typeof type !== "string" || !REQUESTS.includes(type)) {
          return answer(400, { error: "Not a request this version knows." });
        }
        const able = [...pages].filter(
          ([, { hello }]) => Array.isArray(hello.can) && hello.can.includes(type)
        );
        for (const [page] of able) page.send("gs2d:studio", request);
        answer(200, { asked: able.length });
      };
      server.middlewares.use(PATH, (req, res) => void handle(req, res).catch(() => res.destroy()));
    },
  };
}

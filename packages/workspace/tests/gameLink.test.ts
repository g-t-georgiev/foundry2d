/// <reference types="node" />
import { request, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { connectStudio, GameClock, type LevelRef, type LinkedGame } from "@gs2d/contracts";
import { createServer, type ViteDevServer } from "vite-plus";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { linkToGame, type GameLink } from "../src/project/gameLink";
import { allowsOrigin, gs2dStudioLink } from "../vite/studioLink";

const ORIGIN = "http://tauri.localhost";

/** The browser's EventSource over Node, as a page of the studio opens it. */
class TestEventSource {
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  private readonly req;
  constructor(url: string) {
    this.req = request(url, { headers: { Origin: ORIGIN } }, (res: IncomingMessage) => {
      if (res.statusCode !== 200) return this.onerror?.();
      let rest = "";
      res.setEncoding("utf8").on("data", (chunk: string) => {
        const events = (rest + chunk).split("\n\n");
        rest = events.pop()!;
        for (const e of events) {
          if (e.startsWith("data: ")) this.onmessage?.({ data: e.slice(6) });
        }
      });
      res.on("close", () => this.onerror?.());
    });
    this.req.on("error", () => this.onerror?.());
    this.req.end();
  }
  close() {
    this.onerror = null;
    this.req.destroy();
  }
}

describe("the link to a running game, through a real dev server", () => {
  let server: ViteDevServer;
  let url: string;
  let link: GameLink;
  const sockets: WebSocket[] = [];

  beforeEach(async () => {
    vi.stubGlobal("EventSource", TestEventSource);
    const plain = globalThis.fetch;
    vi.stubGlobal("fetch", (to: string, init: { method: string; body: string }) =>
      plain(to, { ...init, headers: { "Content-Type": "text/plain", Origin: ORIGIN } })
    );
    server = await createServer({
      configFile: false,
      logLevel: "silent",
      root: import.meta.dirname,
      optimizeDeps: { noDiscovery: true },
      server: { port: 0, host: "127.0.0.1", watch: null },
      plugins: [gs2dStudioLink()],
    });
    await server.listen();
    url = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
    link = linkToGame(url, () => undefined);
  });

  afterEach(async () => {
    link.stop();
    for (const s of sockets.splice(0)) s.close();
    await server.close();
    vi.unstubAllGlobals();
  });

  /** A page of the game: Vite's own connection, as `import.meta.hot` has it. */
  const openGame = async (game: LinkedGame) => {
    const { webSocketToken } = server.config as unknown as { webSocketToken: string };
    const socket = new WebSocket(
      `${url.replace("http", "ws")}/?token=${webSocketToken}`,
      "vite-hmr"
    );
    sockets.push(socket);
    await new Promise((open) => socket.addEventListener("open", open));
    const page = connectStudio(
      {
        on: (event, listener) =>
          socket.addEventListener("message", ({ data }) => {
            const message = JSON.parse(data as string) as { event?: string; data: never };
            if (message.event === event) listener(message.data);
          }),
        send: (event, data) => socket.send(JSON.stringify({ type: "custom", event, data })),
      },
      game
    );
    return { socket, ...page };
  };

  it("shows the running game, plays a level in it, and sees it close", async () => {
    let level: LevelRef = { file: "assets/levels/maze.ldtk", level: "classic" };
    const { socket } = await openGame({
      name: "Maze",
      currentLevel: () => level,
      playLevel: (asked) => {
        if (asked.level === "broken") throw new Error("It has no player.");
        level = asked;
      },
    });
    await vi.waitFor(() => expect(link.pages).toHaveLength(1));
    expect(link.pages[0]).toMatchObject({ game: "Maze", can: ["level"], level });

    const next = { file: "assets/levels/maze.ldtk", level: "two" };
    expect(await link.playLevel(next)).toBe("The game plays two.");
    await vi.waitFor(() => expect(link.pages[0].level).toEqual(next));
    expect(await link.playLevel({ ...next, level: "broken" })).toBe(
      "The game can't play broken. It has no player."
    );
    socket.close();
    await vi.waitFor(() => expect(link.pages).toEqual([]));
    expect(await link.playLevel(next)).toContain("isn't running");
  });

  it("a studio opened later knows the game, and asks only for what it can", async () => {
    const heard: string[][] = [];
    await openGame({ name: "Sheets", reloadAssets: (paths) => void heard.push(paths) });
    await openGame({ name: "Plain" });
    await vi.waitFor(() => expect(link.pages).toHaveLength(2));
    const later = linkToGame(url, () => undefined);
    await vi.waitFor(() => expect(later.pages.map((p) => p.game)).toEqual(["Sheets", "Plain"]));
    await later.assetsChanged(["assets/sprites/hero.png"]);
    expect(heard).toEqual([["assets/sprites/hero.png"]]);
    expect(await later.playLevel({ file: "a.ldtk", level: "a" })).toContain("can't be asked");
    later.stop();
  });

  it("looks into the game that was opened last, and changes it", async () => {
    const clock = new GameClock(20);
    const hero = { id: "p", name: "Hero", clip: "idle", values: { x: 4 }, editable: ["x"] };
    await openGame({ name: "Old", inspect: () => ({ things: [] }) });
    await openGame({
      name: "Maze",
      clock,
      inspect: () => ({ things: [hero], clips: ["idle", "walk"] }),
      playClip: (_, clip) => void (hero.clip = clip ?? "idle"),
      setValue: (thing, name, value) => {
        if (thing !== "p") throw new Error("It is gone.");
        Object.assign(hero.values, { [name]: value });
      },
    });
    await vi.waitFor(() => expect(link.pages).toHaveLength(2));
    expect(link.pages[1].can).toEqual(["inspect", "clip", "value", "clock"]);
    const free = { paused: false, speed: 1 };
    expect(await link.inspect()).toEqual({ things: [hero], clips: ["idle", "walk"], clock: free });
    expect(await link.change({ type: "clip", thing: "p", clip: "walk" })).toBe("");
    expect(await link.change({ type: "value", thing: "p", name: "x", value: 9 })).toBe("");
    expect(await link.change({ type: "clock", paused: true, speed: 0.5 })).toBe("");
    expect(await link.inspect()).toMatchObject({
      things: [{ clip: "walk", values: { x: 9 } }],
      clock: { paused: true, speed: 0.5 },
    });
    expect(await link.change({ type: "value", thing: "q", name: "x", value: 1 })).toBe(
      "The game can't do that. It is gone."
    );
    // Paused, the game plays a step only when asked.
    expect(clock.advance(16)).toBe(0);
    await link.change({ type: "clock", step: true });
    expect([clock.advance(16), clock.advance(16)]).toEqual([20, 0]);
    await link.change({ type: "clock", paused: false });
    expect(clock.advance(16)).toBe(8);
  });

  it("answers only the studio and pages on this computer", async () => {
    const status = (Origin?: string) =>
      new Promise<number | undefined>((done) => {
        request(`${url}/__gs2d/link`, { headers: Origin ? { Origin } : {} }, (res) => {
          done(res.statusCode);
          res.destroy();
        }).end();
      });
    expect(await status(ORIGIN)).toBe(200);
    expect(await status("https://example.com")).toBe(403);
    expect(await status()).toBe(403);
    for (const origin of ["tauri://localhost", "http://localhost:4300", "http://127.0.0.1"]) {
      expect(allowsOrigin(origin)).toBe(true);
    }
    for (const origin of ["null", "http://localhost.evil.example", "tauri://evil", undefined]) {
      expect(allowsOrigin(origin)).toBe(false);
    }
  });
});

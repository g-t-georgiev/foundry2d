/// <reference types="node" />
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { desktopToolFor, openInDesktop } from "../src";
import { allowsOrigin, handleOpen } from "../vite/openFiles";

const PAGE = "http://localhost:4300";

describe("opening design files on the desktop", () => {
  let base: string;
  let server: Server;
  let url: string;
  const opened: string[] = [];

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), "gs2d-open-"));
    await mkdir(join(base, "game/art"), { recursive: true });
    await mkdir(join(base, "outside"));
    await writeFile(join(base, "game/art/maze.ldtk"), "{}");
    await writeFile(join(base, "game/art/run.bat"), "");
    await writeFile(join(base, "outside/secret.ldtk"), "{}");
    // A junction on Windows, which needs no special rights.
    await symlink(join(base, "outside"), join(base, "game/link"), "junction");
    server = createServer((req, res) => {
      void handleOpen(req, res, join(base, "game"), {
        open: (file) => {
          opened.push(file);
          return Promise.resolve();
        },
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((done) => server.close(done));
    await rm(base, { recursive: true, force: true });
  });

  const ask = async (body: string, headers: Record<string, string> = { Origin: PAGE }) => {
    const res = await fetch(url, { method: "POST", headers, body });
    return { status: res.status, allow: res.headers.get("access-control-allow-origin") };
  };

  it("opens a design file in the game's folder", async () => {
    expect(await ask(JSON.stringify({ path: "art/maze.ldtk" }))).toEqual({
      status: 200,
      allow: PAGE,
    });
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/maze\.ldtk$/);
  });

  it("opens nothing else", async () => {
    const before = opened.length;
    const status = async (path: unknown) => (await ask(JSON.stringify({ path }))).status;
    expect(await status("art/run.bat")).toBe(403);
    expect(await status("../outside/secret.ldtk")).toBe(403);
    expect(await status("link/secret.ldtk")).toBe(403);
    expect(await status(join(base, "outside/secret.ldtk"))).toBe(403);
    expect(await status("art/none.ldtk")).toBe(404);
    expect(await status(3)).toBe(400);
    expect((await ask("null")).status).toBe(400);
    expect((await ask("x".repeat(5000))).status).toBe(413);
    expect(opened).toHaveLength(before);
  });

  it("answers only pages on this computer, and the ones the game lists", async () => {
    const before = opened.length;
    const body = JSON.stringify({ path: "art/maze.ldtk" });
    expect(await ask(body, { Origin: "https://evil.test" })).toEqual({ status: 403, allow: null });
    expect((await ask(body, {})).status).toBe(403);
    expect(opened).toHaveLength(before);
    expect(allowsOrigin("null")).toBe(false);
    expect(allowsOrigin("http://localhost.evil.test")).toBe(false);
    expect(allowsOrigin("https://studio.test", ["https://studio.test"])).toBe(true);
  });

  it("knows the files' programs, and says what to do without a dev server", async () => {
    expect(desktopToolFor("maze.LDTK")).toBe("LDtk");
    expect(desktopToolFor("hero.aseprite")).toBe("Aseprite");
    expect(desktopToolFor("hero.gs2dsprite")).toBeNull();
    const none = await openInDesktop(undefined, "art/maze.ldtk", "LDtk");
    expect(none).toMatchObject({ opened: false });
    expect(none.message).toContain('add "devServer"');
    const off = await openInDesktop("http://127.0.0.1:9", "art/maze.ldtk", "LDtk");
    expect(off.message).toContain("doesn't answer");
  });
});

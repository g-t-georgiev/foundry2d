<img src="docs/images/logo.svg" alt="" width="320">

# Game Studio 2D

A studio of tools for 2D games, built on one shared engine: a start page (the hub) and tools that work on their own and together, and with your game.

| Tool       | What it is for                                                                                                                                                                                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pixel**  | Drawing sprites pixel by pixel, with layers, frames, onion skin and an animated preview. Exports images, GIFs and spritesheets with data for game engines. Opens and saves Aseprite's `.aseprite`.                                                                                                                      |
| **Packer** | Packing many images into spritesheets: trimming, rotation, identical sprites stored once, several sheets when needed, animations and pivots. Writes data for Phaser, PixiJS, Godot, LibGDX and more.                                                                                                                    |
| **Sound**  | Making effects, tunes and loops out of notes: tracks, bends, waves you can draw, noise and sirens. Records from a microphone or the computer itself; trims, cuts up and cleans recordings (WAV, OGG, MP3) and turns them into notes. Exports notes for a game's sound engine, or WAV, OGG and MP3 files for any engine. |

Piskel is built in as another program to draw in, levels are made in [LDtk](https://ldtk.io), and `.aseprite` drawings also open in Aseprite.

![Pixel, Packer and Sound](docs/images/apps.png)

![The studio's start page](docs/images/studio.png)

The studio is a desktop app: a window per tool, several games open at once, and your work kept on your computer (with crash recovery). Installers for Windows, macOS (Apple chips) and Linux are on the [releases page](https://github.com/g-t-georgiev/game-studio-2d/releases); it is used and tested most on Windows. Elsewhere, build it from the source with `vp run desktop:build` (see [Contributing](docs/CONTRIBUTING.md)).

A game connects through a `gs2d.json` at its root: open the game's folder on the start page, and the tools write their files where the game reads them (on every save of a work file kept in the game, or with **Send to game**). Tools also hand work to each other with **Send to**. See [Your game's gs2d.json](docs/manual/01-getting-started/04-game-manifest.md) and [Asset contracts](docs/contracts.md).

The project was called Foundry2D until November 2026; its files (`.f2dsprite`, `.f2dpack`) still open. Where it is going next is in the [roadmap](docs/ROADMAP.md).

## Quick start

You need [Vite+](https://viteplus.dev/guide/) (the `vp` command) and Node.js.

```bash
vp install
```

For development, the same pages run in a browser. Start the studio with every tool:

```bash
vp run dev
```

and open http://localhost:3000/: the studio's start page, with unsaved work, your games, new work and recent files; an open game gets a window with its files, the running game and its problems. The tools are at `/pixel/`, `/piskel/`, `/packer/` and `/sound/`, the manual at `/docs/`, all on one site so they share your saved work. To build the whole site into `build/site/`:

```bash
vp run build:site
```

## Documentation

While a game's own dev server holds port 3000, `vp run dev:at -- 4300` serves the studio from port 4300.

- **[User manual](docs/manual/README.md)**: every tool, panel and dialog, step-by-step workflows, the file formats, and keyboard shortcuts. `vp run dev:docs` serves it as a site (port 3004) with search.
- **[Architecture](docs/architecture.md)**: the packages and how documents, commands, rendering, the workspace and storage fit together.
- **[AI agents](docs/manual/01-getting-started/05-agents.md)**: `vp run build:mcp` builds an MCP server with which an agent reads and edits a game's levels, drawings and sounds, and works in the open studio if you let it.
- **[Asset contracts](docs/contracts.md)**: the files the tools write into a game. `vp run game:check -- <game folder>` checks a game against its `gs2d.json`, reading only.
- **[Technologies](docs/technologies.md)**: what the project is built with, and why.
- **API reference**: generated from the source comments with `vp run docs` (into `docs/api/`).
- **[Contributing](docs/CONTRIBUTING.md)**: setup, the checks to run, conventions and toolchain quirks.
- **[Roadmap](docs/ROADMAP.md)**: what was built when, decisions, and what is next.

## Repository layout

```
apps/
  studio/           the studio: the site's start page and dev server
  pixel/            Pixel
  piskel/           Piskel's own pages, as a drawing program of the studio
  mcp/              AI agents' access to a game's files (MCP server)
  packer/           Packer
  sound/            Sound
  docs/             the manual site
  desktop/          the desktop app (Tauri, Rust) around the built site
packages/
  core/             documents, layers, tools, commands, selection, storage, ZIP (no DOM)
  render/           canvas render passes (layers, grid, cursor, rulers)
  workspace/        the canvas workspace, input, key map, and the file workflow
  ui/               web components, the shared theme and DOM helpers
  atlas/            rectangle packing and sheet building (no DOM)
  formats/          spritesheet data formats for game engines, and Game Studio 2D's own
  contracts/        the asset contracts a game reads, gs2d.json, their JSON schemas, the game check
  store/            a small validated state store for UI state
  adapter-*/        the contracts in a game: plain canvas, PixiJS, Phaser
examples/           one small game drawn with each adapter
docs/               this documentation
e2e/                end-to-end tests (Playwright)
scripts/            docs and site builds, screenshots, the app's icon, game:check, game:pack, game:plugin, dev:at
```

## Checks

```bash
vp check --fix
```

```bash
vp run -r test
```

```bash
vp run test:e2e
```

## Installers without a paid certificate

The installers aren't signed with a paid certificate from Microsoft's or Apple's programs, so the system may warn when you open one. On Windows, choose **More info**, then **Run anyway**. On macOS, allow the app under **System Settings**, **Privacy & Security**. Updates are checked by the app itself: it only installs files signed with the project's own key.

## Licence

[MIT](LICENSE), for the studio and for the sound engine games install. Parts made by others keep their own licences: Piskel ([Apache 2.0](apps/piskel/public/app/LICENSE)), ONNX Runtime ([MIT](apps/sound/public/onnxruntime/README.txt)) and the LAME MP3 encoder ([LGPL](apps/sound/public/lame/README.txt)).

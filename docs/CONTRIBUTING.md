# Contributing to Game Studio 2D

Notes for working on the monorepo: setup, the commands that check a change, and known toolchain quirks. The plan and its status live in [ROADMAP.md](ROADMAP.md); toolchain basics (Vite+, `vp`) are in [AGENTS.md](../AGENTS.md).

## Layout

| Path                 | What it is                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `apps/studio`        | The site's root: start page, and in development the server in front of every app (3000)                               |
| `apps/pixel`         | Piskel-like sprite editor, at `/pixel/` (its own server: 3001)                                                        |
| `apps/packer`        | Packs images into spritesheets with engine data, at `/packer/` (3003)                                                 |
| `apps/mcp`           | Lets AI agents work on a game's files (MCP server); `vp run build:mcp` builds it                                      |
| `apps/docs`          | The manual site, built from `docs/manual`, at `/docs/` (3004)                                                         |
| `apps/piskel`        | Piskel's own pages (`public/app`, unchanged) as a drawing program of the studio, at `/piskel/` (its own server: 3005) |
| `apps/desktop`       | The desktop app: Tauri, showing the built site (Rust in `src-tauri`)                                                  |
| `packages/core`      | Documents, layers, tools, commands, selection, storage, ZIP writer (no DOM)                                           |
| `packages/render`    | Canvas render passes (layers, grid, cursor, rulers…)                                                                  |
| `packages/workspace` | Canvas workspace, input, key map, project session and file workflow                                                   |
| `packages/ui`        | Web components, shared theme (`theme/tokens.css`, `theme/components.css`) and DOM helpers                             |
| `packages/atlas`     | Rectangle packing and sheet building (no DOM)                                                                         |
| `packages/formats`   | Spritesheet data formats for game engines                                                                             |
| `packages/store`     | Small state store for UI preferences                                                                                  |
| `packages/adapter-*` | The contracts in a game: plain canvas, PixiJS, Phaser                                                                 |
| `examples`           | The same small game drawn with each adapter                                                                           |
| `e2e`                | Playwright end-to-end tests for every app                                                                             |

## Setup and everyday commands

```bash
vp install
```

```bash
vp run dev
```

`vp run dev` starts every app and the studio in front of them: open http://localhost:3000/, the tools are under `/pixel/`, `/piskel/`, `/packer/` and `/docs/`. All on one origin, so they share browser storage (roadmap 11.2). One app alone (`vp run dev:pixel`, `dev:packer`, `dev:docs`) is served under its path on its own port (http://localhost:3001/pixel/); its storage is then its own. Ports come from `packages/workspace/vite/site.ts` and start at `GS2D_PORT_BASE` (3000).

The whole site builds into `build/site/` with `vp run build:site` (each app with relative URLs, in its folder) and `vp run preview:site` serves it on port 4180.

Before committing (the pre-commit hook also runs `vp check --fix` on staged files):

```bash
vp check --fix
```

```bash
vp run -r test
```

```bash
vp run test:e2e
```

The first end-to-end run on a machine needs the browser: `vp exec playwright install chromium`. The tests run the site as in development (the studio and every app on one origin, ports 4170 to 4174; the example games on 4191 to 4193, from copies in `build/`) and reuse running servers outside CI, so they can also be run from VS Code's Testing tab with the Playwright extension.

## The desktop app

`apps/desktop` needs [Rust](https://rustup.rs) and, on Windows, Microsoft's C++ Build Tools (Linux: see [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/)). This builds the site, then the app and its installer into `apps/desktop/src-tauri/target/release/bundle/`:

```bash
vp run desktop:build
```

After changing it, run its tests. The first are the Rust unit tests; the second builds a debug app and drives its real windows (Windows only, storage in a temporary folder; your own studio can stay open). Its windows stay beside the screen and don't take the keyboard, so you can go on working; with `GS2D_TEST_SHOW=1` in the environment you can watch them:

```bash
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

```bash
vp run test:desktop
```

An installer can only be made on its own system: the **Desktop installers** workflow (GitHub's Actions tab, run by hand) makes all three.

### Releasing

Installed apps look for a newer version in the repository's latest GitHub release, and only take a file signed with the owner's key. macOS (Apple chips) and Linux come with a release when their build and try-out pass; updating itself was only tried on Windows.

**Once**, the owner makes the key and chooses its password. Use only letters and digits in it: symbols can change on their way through the terminal. Keep both somewhere safe, outside the repository: without them, installed apps can't be updated any more and have to be installed again by hand.

```bash
cd apps/desktop
```

```bash
vp exec tauri signer generate --write-keys "$HOME/.tauri/gs2d.key"
```

1. Put the text of `gs2d.key.pub` into `plugins.updater.pubkey` in `apps/desktop/src-tauri/tauri.conf.json`, and commit it: this half is public.
2. In the repository's settings on GitHub, under **Secrets and variables → Actions**, add `TAURI_SIGNING_PRIVATE_KEY` (the text of `gs2d.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

**For each version:**

1. Raise `version` in `apps/desktop/package.json`, and commit and push it. If the sound engine changed, raise the one in `packages/sound-engine/package.json` too, and the one in `packages/contracts/package.json` if the contracts, an adapter or the studio link did: each release holds both as files for games.
2. Run the **Release** workflow on that branch (GitHub's Actions tab). It runs the checks and drafts a release with the signed installer and `latest.json`. Beside it, GitHub's macOS and Linux computers test the studio, build it, install it and try it (`scripts/try-desktop.ts`: it draws in Pixel and Piskel, makes a sound, saves a file, opens one through the system, and plays a level of an example game in the studio's window). A failure there shows on the run and doesn't hold back the Windows release: the draft is there as soon as Windows is done, and each other system's installers are added to it when that system passed. To have them in a release, wait for the run to end before publishing. Pictures of the studio's windows on both are attached to the run. These two never run on a merge; to try them before a release, run the **Desktop installers** workflow by hand. Its installers are attached to the run, not to the release.
3. Install the draft's installer and try it. Then edit the notes and publish the release, as the latest one and not as a pre-release: from then on installed apps offer it.

A build without the public key, and a debug build, don't look for updates.

GitHub lists a workflow under Actions only once its file is on the default branch (`dev`).

## Conventions

- Model changes go through undoable commands; the stores hold UI state only.
- Menus and panels that pop out of a control are top-layer popovers, not absolutely positioned children (they escape scrolling toolbars and stacking contexts).
- Shared look: use the classes from `@gs2d/ui/theme/components.css` (`.btn`, `.input`, `.field`, `.panel-section`, `.dialog`…) rather than styling bare elements.
- Commit messages: wrap HTML tag names in backticks (`` `<dialog>` ``); bare tags show up empty in some viewers.

## Documentation

The docs are Markdown in `docs/`: the [manual](manual/README.md), [architecture](architecture.md) and [technologies](technologies.md), with the root [README](../README.md) as the entry point.

- **Generated parts:** `vp run docs` writes each app's "Keyboard shortcuts" article from its key bindings (`apps/*/src/keys.ts`, through `manual.ts`) and the API reference into `docs/api/` with TypeDoc. `vp run docs -- --no-api` skips the API reference.
- **Shortcuts:** give every binding a `label` and `group` (`keymap.bind(combo, handler, { label, group })`); keys that something else handles are listed with `keymap.describe`. Each app has a test that fails while its shortcuts article is out of date, so run `vp run docs` after changing them. The articles are excluded from formatting.
- **API reference:** comes from TSDoc comments on exports; it is not committed (`docs/api/` is ignored). TypeDoc warns about exported functions that use types the package doesn't export.
- **Screenshots:** `docs/images/` is made by `vpx scripts/screenshots.ts` while the site runs (`vp run dev`): each tool, then the hub with the work they saved. Take them again when a layout changes.
- **Icon and logo:** `vpx scripts/icons.ts` draws the app's icon in every size (`apps/desktop/icon.svg`, `apps/desktop/src-tauri/icons/`); the small ones have measures of their own. The start page's top bar holds the 24-pixel drawing. The logo, `docs/images/logo.svg`, is for places with room, such as the README.
- **Tours:** each app's tours are data in `src/help.ts` (`TOURS`): steps with a CSS selector to point at (steps whose target isn't on screen show centred), a title, a text and an optional manual link. The intro runs on the first start. To show a new feature, add a tour with a new id (e.g. `whats-new-2027-01`): people who saw the intro get it once, new people only the intro. Seen tours are kept per browser (`localStorage`, `gs2d.tours.<app>`); end-to-end tests mark the intro as seen in `openApp`, except the tour's own test.
- **Manual site:** `vp run dev:docs` serves it on port 3004 and reloads when an article changes. New articles only need a numbered file in a chapter folder; new chapters also need their title in `docs/manual/README.md`.
- **No game's details:** the docs describe the studio's formats and tools, never one game's names, folders, clips or rules. Those belong in the game's `gs2d.json` and its own docs, so a game can change them without a change here. Examples use made-up names (the game Cave Run, with a Player, Enemies and Coins). The [roadmap](ROADMAP.md) may name a game, as a record of what was done.
- **Style:** plain words, short sentences, one idea per sentence; name buttons and fields exactly as the app labels them.

## Known toolchain quirks

### Stale modules after editing a file from a shell (Windows)

Seen with Vite+ 1.4 on Windows (roadmap item 26):

- **Dev server:** after a file is appended to or rewritten from a shell (not an editor), the dev server can keep serving the old module, and a reload doesn't help.
- **Tests:** the test runner can keep a stale `import.meta.glob` result until the content of the file that calls the glob changes.

What fixes it:

- Restart the dev server (stop it and run `vp run dev:levels` or `vp run dev:pixel` again).
- For the glob case, change the importing file (any edit, even whitespace), or restart the test run.
- Editing through an editor or IDE, which writes files the usual way, hasn't shown the problem.

The project pins Vite+ 1.8.0 (the `workspaces.catalog` in `package.json`; it was 1.4.0 when the quirk was seen). Whether the newer version fixes the watcher is untested, because the quirk can't be reproduced on demand. To check: run a dev server, append to a source file from a shell, and see whether the change arrives.

### Ports already in use

If a port from 4170 to 4174 is taken when running the end-to-end tests, a dev server from an earlier run (or from the VS Code Playwright extension) is probably still running. Outside CI the tests reuse it, which is usually what you want; stop it if it serves old code.

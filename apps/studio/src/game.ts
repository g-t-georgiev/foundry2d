import {
  assetPlace,
  type GameManifest,
  type ManifestKind,
  type Requirements,
} from "@gs2d/contracts";
import type { Storage } from "@gs2d/core";
import { el } from "@gs2d/ui";
import {
  currentGame,
  ensurePermission,
  forgetGame,
  rememberGame,
  starterManifest,
  type FileHandleLike,
  type GameInfo,
} from "@gs2d/workspace";

/*
 * The hub's Game section (roadmap 12.2): the game the studio works for,
 * from its gs2d.json. The tools check what they export against it.
 */

const KINDS: { kind: ManifestKind; label: string }[] = [
  { kind: "spritesheet", label: "Sprite sheets" },
  { kind: "animation", label: "Animations" },
  { kind: "level", label: "Levels" },
  { kind: "sound", label: "Sounds" },
];
const TOOL_NAMES = { pixel: "Pixel", packer: "Packer", levels: "Levels", sound: "Sound" };

type PickerWindow = typeof globalThis & {
  showOpenFilePicker?: (options: unknown) => Promise<FileHandleLike[]>;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function contractText(manifest: GameManifest, kind: ManifestKind): string {
  const use = manifest.contracts[kind];
  if (typeof use !== "object") return `version ${use}`;
  const features = use.features?.length ? ` with ${use.features.join(", ")}` : "";
  return `version ${use.version}${features}`;
}

function requirementLines(requires: Requirements | undefined): string[] {
  const lines: string[] = [];
  const clips = requires?.animation?.clips ?? [];
  if (clips.length) lines.push(`Animations: ${plural(clips.length, "clip")} the game asks for.`);
  const grids = Object.entries(requires?.level?.grids ?? {});
  if (grids.length) {
    lines.push(
      `Levels: ${grids.map(([name, values]) => `${name} (${values.join(", ")})`).join("; ")}.`
    );
  }
  const entities = requires?.level?.entities ?? [];
  if (entities.length) lines.push(`Entity types: ${entities.join(", ")}.`);
  return lines;
}

function placesTable(manifest: GameManifest): HTMLElement {
  const rows = KINDS.flatMap(({ kind, label }) => {
    const place = assetPlace(manifest, kind);
    if (!place) return [];
    const path = place.dir ? `${place.dir}/${place.file}` : place.file;
    return [
      el(
        "tr",
        {},
        el("th", { scope: "row", textContent: label }),
        el("td", { textContent: contractText(manifest, kind) }),
        el("td", {}, el("code", { textContent: path })),
        el("td", { textContent: place.tools.map((t) => TOOL_NAMES[t]).join(", ") })
      ),
    ];
  });
  return el(
    "table",
    { className: "game-places" },
    el(
      "thead",
      {},
      el(
        "tr",
        {},
        ...["Reads", "Contract", "Written to", "By"].map((t) =>
          el("th", { scope: "col", textContent: t })
        )
      )
    ),
    el("tbody", {}, ...rows)
  );
}

/** Downloads a starting gs2d.json to put in a game's folder. */
function downloadStarter(): void {
  const text = `${JSON.stringify(starterManifest("My game"), null, 2)}\n`;
  const link = el("a", {
    href: URL.createObjectURL(new Blob([text], { type: "application/json" })),
    download: "gs2d.json",
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export class GameSection {
  private game: GameInfo | null = null;
  private readonly fileInput = el("input", { type: "file", accept: ".json,application/json" });

  constructor(
    private readonly storage: Storage,
    private readonly root: HTMLElement
  ) {
    this.fileInput.addEventListener("change", () => {
      const file = this.fileInput.files?.[0];
      this.fileInput.value = "";
      if (file) void this.open(file, null);
    });
  }

  async load(): Promise<void> {
    this.game = await currentGame(this.storage);
    this.render();
  }

  /** Asks for a gs2d.json: the file picker where there is one, a file input otherwise. */
  private async pick(): Promise<void> {
    const picker = (globalThis as PickerWindow).showOpenFilePicker;
    if (!picker) {
      this.fileInput.click();
      return;
    }
    try {
      const [handle] = await picker({
        id: "gs2d-game",
        types: [{ description: "Game manifest", accept: { "application/json": [".json"] } }],
      });
      if (handle?.getFile) await this.open(await handle.getFile(), handle);
    } catch (error) {
      if ((error as Error).name !== "AbortError") this.say((error as Error).message);
    }
  }

  private async open(file: File, handle: FileHandleLike | null): Promise<void> {
    this.game = await rememberGame(this.storage, await file.text(), file.name, handle);
    this.render();
    this.say(
      this.game.manifest
        ? `${this.game.record.name} is the current game. The tools check their exports against it.`
        : `${file.name} has problems; fix them and open it again.`
    );
  }

  /** Reads the game's gs2d.json again from its file. */
  private async reload(): Promise<void> {
    const handle = this.game?.record.handle as FileHandleLike | null;
    if (!handle?.getFile || !(await ensurePermission(handle, "read"))) {
      await this.pick();
      return;
    }
    await this.open(await handle.getFile(), handle);
  }

  private async forget(): Promise<void> {
    if (!this.game) return;
    const { name, id } = this.game.record;
    await forgetGame(this.storage, id);
    await this.load();
    this.say(`Forgot ${name}.`);
  }

  private say(text: string): void {
    this.root.querySelector("[role=status]")!.textContent = text;
  }

  private button(label: string, action: () => Promise<void> | void, id?: string): HTMLElement {
    const button = el("button", { className: "btn btn-small", textContent: label });
    if (id) button.id = id;
    button.addEventListener("click", () => void action());
    return button;
  }

  private render(): void {
    const status = el("p", { className: "hint" });
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const game = this.game;
    if (!game) {
      this.root.replaceChildren(
        el("h2", { id: "gameTitle", textContent: "Game" }),
        el("p", {
          className: "hint",
          textContent:
            "Open your game's gs2d.json to say what the game reads and where each kind of asset goes. The tools then check their exports against it.",
        }),
        el(
          "div",
          { className: "button-row" },
          this.button("Open gs2d.json…", () => this.pick(), "openGame"),
          this.button("Download a starter gs2d.json", downloadStarter)
        ),
        status
      );
      return;
    }
    const { record, manifest, errors } = game;
    const body: HTMLElement[] = manifest
      ? [
          placesTable(manifest),
          ...requirementLines(manifest.requires).map((line) =>
            el("p", { className: "hint", textContent: line })
          ),
          ...(manifest.workFiles
            ? [
                el(
                  "p",
                  { className: "hint" },
                  "Work files: ",
                  el("code", { textContent: manifest.workFiles })
                ),
              ]
            : []),
        ]
      : [
          el("p", { className: "hint", textContent: "This gs2d.json has problems:" }),
          el(
            "ul",
            { className: "game-problems" },
            ...errors.map((e) => el("li", { textContent: e }))
          ),
        ];
    this.root.replaceChildren(
      el(
        "div",
        { className: "section-head" },
        el("h2", { id: "gameTitle", textContent: "Game" }),
        el("strong", { className: "game-name", textContent: record.name })
      ),
      ...body,
      el(
        "div",
        { className: "button-row" },
        this.button(
          record.handle ? "Read again" : "Open again…",
          () => this.reload(),
          "reloadGame"
        ),
        this.button("Open another…", () => this.pick(), "openGame"),
        this.button("Forget", () => this.forget(), "forgetGame")
      ),
      status
    );
  }
}

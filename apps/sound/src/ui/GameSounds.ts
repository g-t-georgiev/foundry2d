import { assetPlace, soundFormats, type SoundAsset } from "@gs2d/contracts";
import type { Storage } from "@gs2d/core";
import { el } from "@gs2d/ui";
import {
  currentGameFolder,
  listWorkFiles,
  type DirectoryHandleLike,
  type FileHandleLike,
  type GameFolder,
} from "@gs2d/workspace";
import { fromGameSound, fromSoundFile, cutId, SOUND_EXTENSION } from "../io/soundFile";
import type { Cut } from "../model/recording";
import { durationOf, safeId } from "../model/sound";
import { whenCalm } from "./calm";
import { button } from "./fields";

/** A sound of the open game: its work file, or only what the game reads. */
export interface GameSound {
  id: string;
  /** From the game's folder. */
  path: string;
  handle: FileHandleLike;
  from: "work" | "notes" | "audio";
  /** Its notes; `null` for audio files and recordings. */
  sound: SoundAsset | null;
  /** The cut of the work file's recording that it is. */
  cut?: Cut;
}

const lengthOf = ({ sound, cut }: GameSound) =>
  cut
    ? `${(cut.end - cut.start).toFixed(1)} s`
    : !sound
      ? "audio"
      : sound.kind === "loop"
        ? "loop"
        : `${durationOf(sound).toFixed(1)} s`;

export interface GameSoundsHost {
  readonly storage: Storage;
  open(sound: GameSound): void;
  play(sound: GameSound): void;
}

/** The files of a folder of the game; none when it isn't there yet. */
async function filesIn(dir: DirectoryHandleLike, path: string): Promise<FileHandleLike[]> {
  let folder = dir;
  try {
    for (const part of path.split("/").filter(Boolean)) {
      folder = await folder.getDirectoryHandle(part);
    }
  } catch {
    return [];
  }
  const files: FileHandleLike[] = [];
  for await (const entry of folder.values()) if (entry.kind === "file") files.push(entry);
  return files;
}

async function soundsOf(game: GameFolder): Promise<GameSound[]> {
  const found = new Map<string, GameSound>();
  const { manifest, dir } = game;
  const place = manifest && assetPlace(manifest, "sound");
  if (place) {
    const audio = soundFormats(manifest).filter((f) => f !== "json");
    for (const handle of await filesIn(dir, place.dir)) {
      const path = place.dir ? `${place.dir}/${handle.name}` : handle.name;
      const ending = audio.find((f) => handle.name.toLowerCase().endsWith(`.${f}`));
      if (ending) {
        const id = handle.name.slice(0, -ending.length - 1);
        if (!found.has(id)) found.set(id, { id, path, handle, from: "audio", sound: null });
      } else if (/\.json$/i.test(handle.name)) {
        try {
          const { sound } = fromGameSound(await (await handle.getFile()).text());
          found.set(sound.id, { id: sound.id, path, handle, from: "notes", sound });
        } catch {
          // Not a sound, or a broken one: the hub's check says what is wrong with it.
        }
      }
    }
  }
  // A work file is what is worked on: it stands for the file it exports.
  const works = await listWorkFiles(game, (n) => n.toLowerCase().endsWith(SOUND_EXTENSION), 5);
  for (const { path, handle } of works) {
    try {
      const { sound, recording } = fromSoundFile(JSON.parse(await (await handle.getFile()).text()));
      if (recording) {
        // Every cut of it is a sound of the game.
        for (const cut of recording.cuts) {
          const id = cutId(cut.name);
          if (cut.on) found.set(id, { id, path, handle, from: "work", sound: null, cut });
        }
        continue;
      }
      const id = safeId(sound.id);
      found.set(id, { id, path, handle, from: "work", sound });
    } catch {
      // As above; opening it says why.
    }
  }
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}

/** The left side: the open game's sounds. */
export class GameSounds {
  private sounds: GameSound[] = [];
  private current: string | null = null;
  private turn = 0;
  private readonly render: () => void;
  private readonly search: HTMLInputElement;
  private readonly list = el("ul", { className: "game-sounds", id: "gameSounds" });
  private readonly note = el("p", { className: "hint" });
  private readonly count = el("span");

  constructor(
    root: HTMLElement,
    private readonly host: GameSoundsHost
  ) {
    this.render = whenCalm(this.list, () => this.build());
    this.search = el("input", {
      className: "input",
      type: "search",
      placeholder: "Search sounds",
      id: "soundSearch",
    });
    this.search.setAttribute("aria-label", "Search sounds");
    this.search.addEventListener("input", () => this.render());
    root.replaceChildren(
      el("h3", { className: "section-title" }, "The game's sounds", this.count),
      this.search,
      this.list,
      this.note
    );
    window.addEventListener("focus", () => void this.refresh());
  }

  /** Whether the game has this sound, but no work file of it. */
  needsWorkFile(id: string): boolean {
    return this.sounds.some((s) => s.id === id && s.from !== "work");
  }

  /** Marks the sound that is open. */
  setCurrent(id: string): void {
    if (id === this.current) return;
    this.current = id;
    for (const item of this.list.querySelectorAll<HTMLElement>("[data-id]")) {
      item.setAttribute("aria-current", String(item.dataset.id === id));
    }
  }

  /** Reads the game's folder again. `ask` may ask for permission, so it needs a click. */
  async refresh(ask = false): Promise<void> {
    const turn = ++this.turn;
    let sounds: GameSound[] = [];
    let note: (Node | string)[] = [];
    try {
      const game = await currentGameFolder(this.host.storage);
      if (!game) {
        note = ["Open the tool from a game's window in the studio to work on its sounds."];
      } else if (!(await this.allowed(game.dir, ask))) {
        note = [button("Show its sounds", "Read the game's folder", () => void this.refresh(true))];
      } else {
        sounds = await soundsOf(game);
        if (!sounds.length) {
          note = [
            assetPlace(
              game.manifest ?? { version: 1, game: "", contracts: {}, assets: {} },
              "sound"
            )
              ? "No sounds yet. Save one in the game's folder, and the game gets it."
              : "The game's gs2d.json doesn't say where its sounds go (contracts.sound and assets.sound).",
          ];
        }
      }
    } catch (error) {
      note = [`The game's folder can't be read: ${(error as Error).message}`];
    }
    if (turn !== this.turn) return;
    this.sounds = sounds;
    this.note.replaceChildren(...note);
    this.render();
  }

  private async allowed(dir: DirectoryHandleLike, ask: boolean): Promise<boolean> {
    if (!dir.queryPermission) return true;
    if ((await dir.queryPermission({ mode: "read" })) === "granted") return true;
    return ask && (await dir.requestPermission?.({ mode: "read" })) === "granted";
  }

  private build(): void {
    const focused = this.list.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.id
      : undefined;
    const words = this.search.value.trim().toLowerCase();
    this.count.textContent = this.sounds.length ? ` · ${this.sounds.length}` : "";
    this.search.hidden = !this.sounds.length;
    this.list.replaceChildren(
      ...this.sounds
        .filter((s) => `${s.id} ${s.sound?.name ?? ""}`.toLowerCase().includes(words))
        .map((s) => {
          const play = button("▶", `Play ${s.id}`, () => this.host.play(s), "sound-play");
          play.setAttribute("aria-label", `Play ${s.id}`);
          const open = el(
            "button",
            { className: "sound-open", title: s.path },
            el("span", { className: "sound-name", textContent: s.id }),
            el("small", {
              textContent: lengthOf(s),
            })
          );
          open.dataset.id = s.id;
          open.setAttribute("aria-current", String(s.id === this.current));
          open.addEventListener("click", () => this.host.open(s));
          return el("li", {}, play, open);
        })
    );
    if (focused) {
      for (const item of this.list.querySelectorAll<HTMLElement>("[data-id]")) {
        if (item.dataset.id === focused) item.focus();
      }
    }
  }
}

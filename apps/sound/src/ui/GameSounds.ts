import { assetPlace, isSetName, soundFormats, type SoundAsset } from "@gs2d/contracts";
import type { Storage } from "@gs2d/core";
import { el } from "@gs2d/ui";
import {
  currentGameFolder,
  foldersIn,
  listWorkFiles,
  type DirectoryHandleLike,
  type FileHandleLike,
  type GameFolder,
} from "@gs2d/workspace";
import { fromGameSound, fromSoundFile, cutId, SOUND_EXTENSION } from "../io/soundFile";
import { mixSeconds, type Mix } from "../model/mix";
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
  /** The work file's lanes. */
  mix?: Mix;
  /** The sound set it belongs to; the game's own without one. */
  set?: string;
}

const keyOf = (id: string, set?: string) => `${set ?? ""}/${id}`;

const lengthOf = ({ sound, cut, mix }: GameSound) =>
  mix
    ? `${mixSeconds(mix).toFixed(1)} s`
    : cut
      ? `${(cut.end - cut.start).toFixed(1)} s`
      : !sound
        ? "audio"
        : sound.kind === "loop"
          ? "loop"
          : `${durationOf(sound).toFixed(1)} s`;

export interface GameSoundsHost {
  readonly storage: Storage;
  /** Opens a sound; with `set`, a version of it for that set, which has none yet. */
  open(sound: GameSound, set?: string): void;
  play(sound: GameSound): void;
  /** Puts it into a lane of the open mix. */
  add(sound: GameSound): void;
  /** Whether a mix is open. */
  readonly mixes: boolean;
  /** The game's sets may be others now. */
  setsRead(): void;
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

async function soundsOf(game: GameFolder): Promise<{ sounds: GameSound[]; sets: string[] | null }> {
  const found = new Map<string, GameSound>();
  const add = (sound: GameSound) => found.set(keyOf(sound.id, sound.set), sound);
  const { manifest, dir } = game;
  const place = manifest && assetPlace(manifest, "sound");
  const sets = new Set<string>();
  const readFolder = async (folder: string, set?: string) => {
    const audio = soundFormats(manifest!).filter((f) => f !== "json");
    const more = set === undefined ? {} : { set };
    for (const handle of await filesIn(dir, folder)) {
      const path = folder ? `${folder}/${handle.name}` : handle.name;
      const ending = audio.find((f) => handle.name.toLowerCase().endsWith(`.${f}`));
      if (ending) {
        const id = handle.name.slice(0, -ending.length - 1);
        if (!found.has(keyOf(id, set)))
          add({ id, path, handle, from: "audio", sound: null, ...more });
      } else if (/\.json$/i.test(handle.name)) {
        try {
          const { sound } = fromGameSound(await (await handle.getFile()).text());
          add({ id: sound.id, path, handle, from: "notes", sound, ...more });
        } catch {
          // Not a sound, or a broken one: the hub's check says what is wrong with it.
        }
      }
    }
  };
  if (place) {
    await readFolder(place.dir);
    if (place.sets !== undefined) {
      for (const set of (await foldersIn(dir, place.sets)).filter(isSetName)) {
        sets.add(set);
        await readFolder(place.sets ? `${place.sets}/${set}` : set, set);
      }
    }
  }
  // A work file is what is worked on: it stands for the file it exports.
  const works = await listWorkFiles(game, (n) => n.toLowerCase().endsWith(SOUND_EXTENSION), 5);
  for (const { path, handle } of works) {
    try {
      const { sound, recording, mix, set } = fromSoundFile(
        JSON.parse(await (await handle.getFile()).text())
      );
      const more = set === undefined ? {} : { set };
      if (set !== undefined) sets.add(set);
      if (recording) {
        // Every cut of it is a sound of the game.
        for (const cut of recording.cuts) {
          const id = cutId(cut.name);
          if (cut.on) add({ id, path, handle, from: "work", sound: null, cut, ...more });
        }
        continue;
      }
      const lanes = mix ? { sound: null, mix } : { sound };
      add({ id: safeId(sound.id), path, handle, from: "work", ...lanes, ...more });
    } catch {
      // As above; opening it says why.
    }
  }
  return {
    sounds: [...found.values()].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true })),
    sets: place?.sets === undefined ? null : [...sets].sort(),
  };
}

/** The left side: the open game's sounds. */
export class GameSounds {
  private sounds: GameSound[] = [];
  /** The game's sound sets; `null` when it takes none. */
  sets: readonly string[] | null = null;
  /** The set that is shown; the game's own sounds when empty. */
  private shown = "";
  private current: string | null = null;
  private turn = 0;
  private readonly render: () => void;
  private readonly search: HTMLInputElement;
  private readonly choice = el("select", { className: "input", id: "soundSet" });
  private readonly list = el("ul", { className: "game-sounds", id: "gameSounds" });
  private readonly note = el("p", { className: "hint" });
  private readonly count = el("span", { className: "title-note" });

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
    this.choice.setAttribute("aria-label", "Sound set");
    this.choice.title = "The game's own sounds, or a set that replaces some of them";
    this.choice.addEventListener("change", () => {
      this.shown = this.choice.value;
      this.render();
    });
    root.replaceChildren(
      el("h3", { className: "section-title" }, "The game's sounds", this.count),
      this.choice,
      this.search,
      this.list,
      this.note
    );
    window.addEventListener("focus", () => void this.refresh());
  }

  /** Whether the game has this sound, or takes it into a set, but there is no work file of it. */
  needsWorkFile(id: string, set?: string): boolean {
    const sound = this.sounds.find((s) => s.id === id && s.set === set);
    return sound ? sound.from !== "work" : set !== undefined && this.sets !== null;
  }

  /** Marks the sound that is open. */
  setCurrent(id: string, set?: string): void {
    const key = keyOf(id, set);
    if (key === this.current) return;
    this.current = key;
    for (const item of this.list.querySelectorAll<HTMLElement>("[data-id]")) {
      item.setAttribute("aria-current", String(item.dataset.key === key));
    }
  }

  /** Shows, or no longer shows, what puts a sound into a mix. */
  showMixes(): void {
    this.render();
  }

  /** Shows the sounds of a set, or the game's own. */
  showSet(set?: string): void {
    if (this.shown === (set ?? "")) return;
    this.shown = set ?? "";
    this.render();
  }

  /** Reads the game's folder again. `ask` may ask for permission, so it needs a click. */
  async refresh(ask = false): Promise<void> {
    const turn = ++this.turn;
    let sounds: GameSound[] = [];
    let sets: readonly string[] | null = null;
    let note: (Node | string)[] = [];
    try {
      const game = await currentGameFolder(this.host.storage);
      if (!game) {
        note = ["Open the tool from a game's window in the studio to work on its sounds."];
      } else if (!(await this.allowed(game.dir, ask))) {
        note = [button("Show its sounds", "Read the game's folder", () => void this.refresh(true))];
      } else {
        ({ sounds, sets } = await soundsOf(game));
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
    this.sets = sets;
    this.host.setsRead();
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
    const sets = [...(this.sets ?? [])];
    if (this.shown && !sets.includes(this.shown)) sets.push(this.shown);
    this.choice.hidden = !sets.length;
    this.choice.replaceChildren(
      el("option", { value: "", textContent: "The game's own" }),
      ...sets.map((set) => el("option", { value: set, textContent: `Set: ${set}` }))
    );
    this.choice.value = this.shown;
    const set = this.shown || undefined;
    const own = this.sounds.filter((s) => s.set === undefined);
    const versions = new Map(
      this.sounds.filter((s) => set && s.set === set).map((s) => [s.id, s] as const)
    );
    // A set shows every sound the game then plays: its own versions, and the rest.
    const all = [
      ...own.map((s) => versions.get(s.id) ?? s),
      ...[...versions.values()].filter((v) => !own.some((s) => s.id === v.id)),
    ];
    this.count.textContent = !all.length
      ? ""
      : set
        ? `${versions.size} of ${all.length}`
        : String(all.length);
    this.search.hidden = !all.length;
    this.list.replaceChildren(
      ...all
        .filter((s) => `${s.id} ${s.sound?.name ?? ""}`.toLowerCase().includes(words))
        .map((s) => {
          const inherited = set !== undefined && s.set !== set;
          const play = button("▶", `Play ${s.id}`, () => this.host.play(s), "sound-play");
          play.setAttribute("aria-label", `Play ${s.id}`);
          const open = el(
            "button",
            {
              className: `sound-open${inherited ? " inherited" : ""}`,
              title: inherited ? `The game's own. Click to make a version for ${set}.` : s.path,
            },
            el("span", { className: "sound-name", textContent: s.id }),
            el("small", {
              textContent: inherited ? "the game's" : lengthOf(s),
            })
          );
          open.dataset.id = s.id;
          open.dataset.key = keyOf(s.id, s.set);
          open.setAttribute("aria-current", String(open.dataset.key === this.current));
          open.addEventListener("click", () => this.host.open(s, inherited ? set : undefined));
          if (!this.host.mixes) return el("li", {}, play, open);
          const more = button("+", `Add ${s.id} to the mix`, () => this.host.add(s), "sound-play");
          more.setAttribute("aria-label", `Add ${s.id} to the mix`);
          return el("li", {}, play, open, more);
        })
    );
    if (focused) {
      for (const item of this.list.querySelectorAll<HTMLElement>("[data-id]")) {
        if (item.dataset.id === focused) item.focus();
      }
    }
  }
}

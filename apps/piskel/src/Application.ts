import type { Storage } from "@gs2d/core";
import { AsepriteError } from "@gs2d/formats";
import { bindProjectBrowser, type ProjectBrowser } from "@gs2d/ui";
import {
  addressGameId,
  gameWorkFolder,
  mountGameBadge,
  ProjectFiles,
  ProjectSession,
} from "@gs2d/workspace";
import {
  decodeSpriteFile,
  DRAWING_EXTENSIONS,
  DRAWING_MIME,
  encodeSpriteFile,
  lossesOf,
} from "../../pixel/src/io/aseprite";
import {
  fromProjectFile,
  LEGACY_EXTENSIONS,
  PROJECT_EXTENSION,
  ProjectFormatError,
  toProjectFile,
} from "../../pixel/src/io/project";
import { renderThumbnail } from "../../pixel/src/io/thumbnail";
import { Sprite } from "../../pixel/src/model/Sprite";
import { TEMPLATES } from "../../pixel/src/templates";
import type { PiskelFrame } from "./PiskelFrame";

const $ = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;

interface Work {
  sprite: Sprite;
  name: string;
}
const NEW = "untitled";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Piskel as a drawing program of the studio (roadmap 15.3): its own pages in
 * a frame, and around them the studio's files. The drawing is opened from
 * and saved to an Aseprite file; what Piskel can't hold stays with it.
 */
export default class Application {
  readonly ready: Promise<void>;
  readonly session: ProjectSession;
  readonly files: ProjectFiles<Work>;
  private name = NEW;
  private messageTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly piskel: PiskelFrame,
    storage: Storage
  ) {
    this.session = new ProjectSession({
      app: "piskel",
      game: addressGameId(location.search),
      storage,
      titleSuffix: "Game Studio 2D · Piskel",
      fileType: {
        description: "Aseprite drawing",
        mimeType: DRAWING_MIME,
        extensions: DRAWING_EXTENSIONS,
        legacyExtensions: [PROJECT_EXTENSION, ...LEGACY_EXTENSIONS],
      },
      encodeFile: encodeSpriteFile,
      decodeFile: decodeSpriteFile,
      serialize: () => toProjectFile(piskel.read(), this.name),
      getName: () => this.name,
      thumbnail: () => renderThumbnail(piskel.read().frames[0].doc),
      saveStartIn: () => gameWorkFolder(storage),
      onChange: ({ dirty, fileName, copyOf, libraryId }) => {
        const where =
          fileName ??
          (copyOf ? `copy of ${copyOf}` : libraryId ? "studio library" : "not saved yet");
        $("#statFile").textContent = `${dirty ? "● " : ""}${where}`;
      },
    });
    this.session.installUnloadGuard();
    const browser = $<ProjectBrowser>("#projectBrowser");
    this.files = new ProjectFiles<Work>({
      session: this.session,
      startScreen: browser,
      noun: { one: "sprite", title: "Sprites" },
      parse: (opened) => {
        const { sprite, name } = fromProjectFile(opened.json);
        return { sprite, name: name || opened.name };
      },
      load: ({ sprite, name }) => {
        this.name = name;
        $<HTMLInputElement>("#spriteName").value = name;
        piskel.load(sprite, name);
        this.showKept();
        piskel.window.focus(); // its shortcuts work at once
      },
      losses: (opened) => lossesOf(opened.json),
      showLosses: (fileName, losses) => {
        $("#lossFile").textContent = fileName;
        $("#lossList").replaceChildren(
          ...losses.map((textContent) =>
            Object.assign(document.createElement("li"), { textContent })
          )
        );
        $<HTMLDialogElement>("#lossDialog").showModal();
      },
      templates: () => [...TEMPLATES],
      createFromTemplate: (id) => {
        const size = Number(id) || 32;
        return {
          project: { sprite: Sprite.create(size, size), name: NEW },
          message: `New ${size}×${size} sprite`,
        };
      },
      isUserFacingError: (error) =>
        error instanceof ProjectFormatError || error instanceof AsepriteError,
      notify: (message, timeout) => this.notify(message, timeout),
      setName: (name) => this.rename(name),
    });
    bindProjectBrowser(browser, this.files);

    $("#open").addEventListener("click", () => void this.files.showBrowser());
    $("#save").addEventListener("click", () => void this.files.save());
    $("#saveAs").addEventListener("click", () => void this.files.saveAs());
    const name = $<HTMLInputElement>("#spriteName");
    name.addEventListener("change", () => this.rename(name.value));
    name.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") name.blur();
    });
    // Before Piskel hears them: it would save into a place of its own.
    for (const place of [window, piskel.window]) {
      place.addEventListener("keydown", (ev) => this.onKey(ev), { capture: true });
    }

    piskel.load(Sprite.create(32, 32), NEW);
    name.value = NEW;
    this.showKept();
    this.session.refresh();
    this.ready = this.files.startup();
    this.files.followFile();
    const badge = document.createElement("span");
    badge.hidden = true;
    name.after(badge);
    mountGameBadge(badge, {
      storage,
      prepareToLeave: () => this.session.prepareToLeave(),
      onChange: () => undefined,
    });
  }

  get spriteName(): string {
    return this.name;
  }

  /** Something was done in Piskel. */
  changed(): void {
    this.session.markDirty();
    this.showKept();
  }

  private rename(name: string): void {
    const clean = name.trim();
    if (clean && clean !== this.name) {
      this.name = clean;
      this.session.markDirty();
      this.session.refresh();
    }
    $<HTMLInputElement>("#spriteName").value = this.name;
  }

  private onKey(ev: KeyboardEvent): void {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const key = ev.key.toLowerCase();
    if (key !== "s" && !(key === "o" && !ev.shiftKey)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (key === "o") void this.files.showBrowser();
    else void (ev.shiftKey ? this.files.saveAs() : this.files.save());
  }

  /** What the drawing has that Piskel doesn't show, so nobody thinks it is lost. */
  private showKept(): void {
    const { tags, frameTimes, hidden } = this.piskel.keeps;
    const parts = [
      ...(tags.length ? [`${plural(tags.length, "tag")} (${tags.join(", ")})`] : []),
      ...(frameTimes ? ["each frame's time"] : []),
      ...(hidden ? [plural(hidden, "hidden layer")] : []),
    ];
    $("#statKept").textContent = parts.join(" · ") || "—";
  }

  private notify(message: string, timeout = 4000): void {
    const target = $("#statMessage");
    target.textContent = message;
    clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => (target.textContent = ""), timeout);
  }
}

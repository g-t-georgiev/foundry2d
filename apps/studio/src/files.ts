import { el, ShowMore } from "@gs2d/ui";
import type { FileHandleLike } from "@gs2d/workspace";
import { isDrawingPath } from "../../packer/src/io/drawings";
import type { Workbench } from "./memory";
import { MENU_CLOSED } from "./menu";
import { openButton, type Opener } from "./opening";
import {
  kindOf,
  show,
  type Canvas,
  type Clip,
  type FileKind,
  type LevelFacts,
  type Pictures,
} from "./pictures";

/*
 * The game's work files in the workbench: listed by folder on the left, as
 * pictures in the middle while the game doesn't run, and the chosen one with
 * its clips, levels and programs on the right.
 */

export interface ListedFile {
  path: string;
  handle: FileHandleLike;
  openers: readonly Opener[];
  levels: readonly LevelFacts[];
}

/** Unsaved work kept by a tool. */
export interface UnsavedWork {
  key: string;
  name: string;
  /** The file it was opened from, or how it is kept. */
  where: string;
  tool: string;
  /** Opens the tool with it. */
  href: string;
  remove: () => void;
}

const SECTIONS: readonly { kind: FileKind; title: string }[] = [
  { kind: "level", title: "Levels" },
  { kind: "drawing", title: "Drawings" },
  { kind: "pack", title: "Packs" },
  { kind: "sound", title: "Sounds" },
  { kind: "other", title: "Other files" },
];
const ROW = { width: 24, height: 24 };
const CARD = { width: 140, height: 88 };
const DETAIL = { width: 236, height: 150 };

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

const stillness = matchMedia("(prefers-reduced-motion: reduce)");

export class FilesPane {
  private files: readonly ListedFile[] = [];
  private unsaved: readonly UnsavedWork[] = [];
  private pictures: Pictures | null = null;
  /** What the list says instead of files. */
  private note: readonly Node[] = [];
  /** A file's path, or an unsaved work's key. */
  private chosen: string | null = null;
  private clip: string | null = null;
  /** The file to choose again once it is listed. */
  private wanted: string | null = null;
  /** The files the check found something wrong with. */
  private wrong: ReadonlySet<string> = new Set();
  private playable = false;
  /** Counts what the details were asked to show, so an older reading of a file ends. */
  private turn = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The details wait for their menu to close before they are drawn anew. */
  private late = false;

  private readonly search: HTMLInputElement;
  /** How many cards of a kind show; a game can have hundreds of drawings. */
  private readonly more = new Map<string, ShowMore>();
  private readonly list = el("div", { className: "tree-list" });

  constructor(
    tree: HTMLElement,
    private readonly gallery: HTMLElement,
    private readonly details: HTMLElement,
    newButton: HTMLElement,
    private readonly play: (file: ListedFile, level: string) => void,
    /** The user chose or searched. */
    private readonly left: (change: Pick<Workbench, "file" | "clip" | "search">) => void
  ) {
    this.search = el("input", {
      id: "findFile",
      className: "input",
      type: "search",
      placeholder: "Find a file",
    });
    this.search.setAttribute("aria-label", "Find a file");
    this.search.addEventListener("input", () => {
      this.renderList();
      this.left({ search: this.search.value });
    });
    this.details.addEventListener(MENU_CLOSED, () => {
      if (this.late) this.renderDetails();
    });
    tree.replaceChildren(el("div", { className: "pane-head" }, this.search, newButton), this.list);
  }

  /** Shows what was chosen and searched for the last time. */
  restore({ file, clip, search }: Workbench): void {
    this.search.value = search ?? "";
    this.wanted = file ?? null;
    this.clip = clip ?? null;
    this.keepChoice();
    this.render();
  }

  /** Keeps the chosen file while it is there; else the one wanted, else the first. */
  private keepChoice(): void {
    if (this.isThere(this.wanted)) {
      this.chosen = this.wanted;
      this.wanted = null;
    } else if (!this.isThere(this.chosen)) this.chosen = this.files[0]?.path ?? null;
  }

  setFiles(files: readonly ListedFile[], pictures: Pictures): void {
    this.files = files;
    this.pictures = pictures;
    this.note = [];
    this.keepChoice();
    this.render();
  }

  /** No files to list: says why, and what to do. */
  setNote(...note: Node[]): void {
    this.files = [];
    this.note = note;
    if (!this.isThere(this.chosen)) this.chosen = null;
    this.render();
  }

  setUnsaved(unsaved: readonly UnsavedWork[]): void {
    this.unsaved = unsaved;
    this.keepChoice();
    this.render();
  }

  get listed(): readonly ListedFile[] {
    return this.files;
  }

  setWrong(wrong: ReadonlySet<string>): void {
    this.wrong = wrong;
    this.renderList();
  }

  /** Whether the running game plays the levels it is asked to. */
  setPlayable(playable: boolean): void {
    if (playable === this.playable) return;
    this.playable = playable;
    for (const button of this.details.querySelectorAll<HTMLElement>(".play")) {
      button.hidden = !playable;
    }
  }

  choose(id: string): void {
    if (this.chosen !== id) this.clip = null;
    this.wanted = null;
    this.chosen = id;
    this.left({ file: id, clip: this.clip ?? "" });
    this.mark();
    this.renderDetails();
  }

  private isThere(id: string | null): boolean {
    return this.files.some((f) => f.path === id) || this.unsaved.some((u) => u.key === id);
  }

  /** The unsaved work of a file, as far as its name says. */
  private unsavedOf(file: ListedFile): UnsavedWork | undefined {
    const name = nameOf(file.path);
    if (this.files.filter((f) => nameOf(f.path) === name).length > 1) return undefined;
    return this.unsaved.find((u) => u.where === name);
  }

  private render(): void {
    this.renderList();
    this.renderGallery();
    // Files change at any time: an open menu isn't taken from under the pointer.
    this.late = this.details.querySelector(".menu:not([hidden])") !== null;
    if (!this.late) this.renderDetails();
  }

  /** Marks the chosen file in the lists. */
  private mark(): void {
    for (const place of [this.list, this.gallery]) {
      for (const item of place.querySelectorAll<HTMLElement>("[data-id]")) {
        item.setAttribute("aria-current", String(item.dataset.id === this.chosen));
      }
    }
  }

  /** A picture of the file; its kind's first letter until there is one. */
  private picture(
    file: ListedFile | undefined,
    size: { width: number; height: number },
    letter = ""
  ) {
    const place = el("canvas");
    const root = el("span", { className: "picture" });
    root.setAttribute("aria-hidden", "true");
    root.dataset.letter = (file ? nameOf(file.path) : letter).slice(0, 1).toUpperCase();
    if (!file) return root;
    void this.pictures?.still(file.path, file.handle).then((image) => {
      if (!image) return;
      show(place, image, size.width, size.height);
      delete root.dataset.letter;
      root.replaceChildren(place);
    });
    return root;
  }

  private marks(file: ListedFile): HTMLElement[] {
    const mark = (className: string, title: string) => {
      const made = el("span", { className: `mark ${className}`, title });
      made.setAttribute("role", "img");
      made.setAttribute("aria-label", title);
      return made;
    };
    return [
      ...(this.wrong.has(file.path) ? [mark("mark-wrong", "Has a problem")] : []),
      ...(this.unsavedOf(file) ? [mark("mark-unsaved", "Has unsaved changes")] : []),
    ];
  }

  private item(id: string, className: string, ...content: (Node | string)[]): HTMLButtonElement {
    const button = el("button", { className }, ...content);
    button.dataset.id = id;
    button.setAttribute("aria-current", String(id === this.chosen));
    button.addEventListener("click", () => this.choose(id));
    return button;
  }

  private renderList(): void {
    const focused = this.list.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.id
      : undefined;
    const words = this.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text: string) => words.every((w) => text.toLowerCase().includes(w));
    const group = (id: string, title: string, items: HTMLElement[]) =>
      items.length
        ? [
            el(
              "section",
              { id },
              el("h3", { textContent: title }),
              el("ul", {}, ...items.map((item) => el("li", {}, item)))
            ),
          ]
        : [];
    const files = this.files.filter((f) => matches(f.path));
    const folders = [...new Set(files.map((f) => folderOf(f.path)))];
    const unsaved = this.unsaved.filter((u) => matches(`${u.name} ${u.where}`));
    this.list.replaceChildren(
      ...group(
        "unsavedFiles",
        "Unsaved work",
        unsaved.map((u) => {
          const item = this.item(
            u.key,
            "tree-item",
            this.picture(this.fileOf(u), ROW, u.tool),
            el("span", { className: "tree-name", textContent: u.name }),
            el("span", { className: "tree-hint", textContent: u.tool })
          );
          item.title = `${u.name}: unsaved changes in ${u.tool} (${u.where})`;
          return item;
        })
      ),
      ...folders.flatMap((folder) =>
        group(
          `files:${folder}`,
          folder || "The game's folder",
          files
            .filter((f) => folderOf(f.path) === folder)
            .map((file) => {
              const item = this.item(
                file.path,
                "tree-item tree-file",
                this.picture(file, ROW),
                el("span", { className: "tree-name", textContent: nameOf(file.path) }),
                ...this.marks(file)
              );
              item.title = file.path;
              item.addEventListener("dblclick", () => file.openers[0]?.open());
              return item;
            })
        )
      ),
      ...this.note,
      ...(words.length && !files.length && !unsaved.length
        ? [el("p", { className: "hint", textContent: "No file is called that." })]
        : [])
    );
    if (focused) {
      for (const item of this.list.querySelectorAll<HTMLElement>("[data-id]")) {
        if (item.dataset.id === focused) item.focus();
      }
    }
  }

  private fileOf(work: UnsavedWork): ListedFile | undefined {
    return this.files.find((f) => this.unsavedOf(f) === work);
  }

  private renderGallery(): void {
    this.gallery.replaceChildren(
      ...SECTIONS.flatMap(({ kind, title }) => {
        const files = this.files.filter((f) => kindOf(f.path) === kind);
        if (!files.length) return [];
        const cards = el("div", { className: "gallery-cards" });
        let more = this.more.get(kind);
        if (!more) this.more.set(kind, (more = new ShowMore(24)));
        more.fill(cards, files, (file) => this.card(file));
        return [
          el(
            "section",
            {},
            el("h2", {}, title, el("small", { textContent: String(files.length) })),
            cards
          ),
        ];
      })
    );
  }

  private card(file: ListedFile): HTMLElement {
    const card = this.item(
      file.path,
      "gallery-card",
      this.picture(file, CARD),
      el(
        "span",
        { className: "gallery-name" },
        el("span", {
          className: "tree-name",
          textContent: nameOf(file.path).replace(/\.\w+$/, ""),
        }),
        ...this.marks(file)
      )
    );
    card.title = file.path;
    card.addEventListener("dblclick", () => file.openers[0]?.open());
    return card;
  }

  // ------------------------------------------------------------------ the chosen file

  private renderDetails(): void {
    this.late = false;
    this.turn++;
    clearTimeout(this.timer);
    const work = this.unsaved.find((u) => u.key === this.chosen);
    const file = this.files.find((f) => f.path === this.chosen);
    if (work) this.showUnsaved(work);
    else if (file) this.showFile(file);
    else {
      this.details.replaceChildren(
        el("p", { className: "hint", textContent: "A file you choose shows here." })
      );
    }
  }

  private unsavedButtons(work: UnsavedWork): HTMLElement[] {
    const remove = el("button", { className: "btn", textContent: "Remove the unsaved work…" });
    remove.setAttribute("aria-label", `Remove the unsaved work in "${work.name}"`);
    remove.addEventListener("click", work.remove);
    return [
      el("a", {
        className: "btn btn-primary continue",
        href: work.href,
        textContent: `Continue in ${work.tool}`,
      }),
      remove,
    ];
  }

  private showUnsaved(work: UnsavedWork): void {
    const file = this.fileOf(work);
    this.details.replaceChildren(
      ...(file ? [this.picture(file, DETAIL)] : []),
      el("h2", { textContent: work.name }),
      el("p", { className: "unsaved", textContent: `Unsaved changes (${work.where})` }),
      ...(file
        ? [el("p", { className: "hint", textContent: "The picture shows the file as last saved." })]
        : []),
      el("div", { className: "stack" }, ...this.unsavedButtons(work))
    );
  }

  private showFile(file: ListedFile): void {
    const { path } = file;
    const work = this.unsavedOf(file);
    const picture = this.picture(file, DETAIL);
    const clips = el("div", { className: "clips" });
    this.details.replaceChildren(
      picture,
      el("h2", { textContent: nameOf(path) }),
      el("p", { className: "hint", textContent: folderOf(path) || "In the game's folder" }),
      ...(work
        ? [el("p", { className: "unsaved", textContent: `Unsaved changes in ${work.tool}` })]
        : []),
      el(
        "div",
        { className: "stack" },
        ...(work ? this.unsavedButtons(work).slice(0, 1) : []),
        ...openButton(path, file.openers, work ? "" : "btn-primary")
      ),
      ...(file.levels.length ? [this.levelList(file)] : []),
      clips
    );
    if (isDrawingPath(path)) void this.showClips(file, picture, clips);
  }

  private levelList(file: ListedFile): HTMLElement {
    return el(
      "section",
      {},
      el("h3", { textContent: "Levels" }),
      el(
        "ul",
        { className: "level-list" },
        ...file.levels.map(({ name, width, height }) => {
          const play = el("button", {
            className: "btn btn-small play",
            textContent: "Play",
            hidden: !this.playable,
          });
          play.setAttribute("aria-label", `Play ${name} of ${file.path} in the game`);
          play.addEventListener("click", () => this.play(file, name));
          return el(
            "li",
            {},
            el("span", { className: "tree-name", textContent: name }),
            el("small", { textContent: `${width} × ${height}` }),
            play
          );
        })
      )
    );
  }

  private async showClips(file: ListedFile, picture: HTMLElement, root: HTMLElement) {
    const { turn } = this;
    let clips: Clip[];
    try {
      clips = (await this.pictures?.clips(file.path, file.handle)) ?? [];
    } catch {
      return; // the check says what is wrong with it
    }
    if (turn !== this.turn || !clips.length) return;
    const buttons = clips.map((clip) => {
      const button = el("button", { className: "clip", textContent: clip.name });
      button.addEventListener("click", () => {
        this.clip = clip.name;
        this.left({ clip: clip.name });
        start(clip);
      });
      return button;
    });
    const start = (clip: Clip) => {
      buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(clips[i] === clip)));
      this.animate(clip, picture);
    };
    if (clips.some((c) => c.name)) {
      root.replaceChildren(
        el("h3", { textContent: "Clips" }),
        el("div", { className: "clip-list" }, ...buttons)
      );
    }
    start(clips.find((c) => c.name === this.clip) ?? clips[0]);
  }

  private animate({ frames }: Clip, picture: HTMLElement): void {
    clearTimeout(this.timer);
    const place: Canvas = el("canvas");
    const step = (i: number) => {
      const frame = frames[i % frames.length];
      if (!frame) return;
      if (!document.hidden || i === 0) show(place, frame.image, DETAIL.width, DETAIL.height);
      if (i === 0) {
        delete picture.dataset.letter;
        picture.replaceChildren(place);
      }
      if (frames.length < 2 || stillness.matches) return;
      this.timer = setTimeout(() => step(i + 1), Math.max(20, frame.duration));
    };
    step(0);
  }
}

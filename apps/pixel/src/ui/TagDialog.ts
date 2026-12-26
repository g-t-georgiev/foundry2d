import type { SpriteTag } from "../model/Sprite";
import { TAG_DIRECTIONS } from "../model/tags";

export interface TagDialogRequest {
  title: string;
  tag: SpriteTag;
  /** Names of the sprite's other tags: two of the same can't both be a clip. */
  taken: readonly string[];
  /** How many frames the sprite has. */
  frames: number;
  /** Clips the game asks for that aren't drawn here yet. */
  suggestions: readonly string[];
  save(tag: SpriteTag): void;
  /** Left out for a new tag. */
  remove?(): void;
}

const toHex = (color: SpriteTag["color"]) =>
  `#${color.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const fromHex = (hex: string): SpriteTag["color"] => {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

/** Names a range of frames and says how it plays: a tag, which is a game's clip. */
export default class TagDialog {
  private request: TagDialogRequest | null = null;
  private readonly $: <T extends HTMLElement>(sel: string) => T;

  constructor(private readonly dialog: HTMLDialogElement) {
    this.$ = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
    this.$("#tagDirection").replaceChildren(
      ...TAG_DIRECTIONS.map(({ id, label }) => new Option(label, String(id)))
    );
    dialog.addEventListener("input", () => this.validate());
    this.$("#tagCancel").addEventListener("click", () => dialog.close());
    this.$("#tagDelete").addEventListener("click", () => {
      const { request } = this;
      dialog.close();
      request?.remove?.();
    });
    this.$("#tagForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const { request } = this;
      if (!request) return;
      const tag = this.read(request.tag);
      dialog.close();
      request.save(tag);
    });
  }

  open(request: TagDialogRequest): void {
    if (this.dialog.open) return;
    this.request = request;
    const { tag, frames } = request;
    this.$("#tagTitle").textContent = request.title;
    this.$("#tagDelete").hidden = !request.remove;
    this.$("#tagClips").replaceChildren(...request.suggestions.map((name) => new Option("", name)));
    this.input("#tagName").value = tag.name;
    this.input("#tagFrom").value = String(tag.from + 1);
    this.input("#tagTo").value = String(tag.to + 1);
    this.input("#tagFrom").max = this.input("#tagTo").max = String(frames);
    this.$<HTMLSelectElement>("#tagDirection").value = String(tag.direction);
    this.input("#tagRepeat").value = String(tag.repeat);
    this.input("#tagColor").value = toHex(tag.color);
    this.validate();
    this.dialog.showModal();
    this.input("#tagName").select();
  }

  private input(sel: string): HTMLInputElement {
    return this.$<HTMLInputElement>(sel);
  }

  private read(before: SpriteTag): SpriteTag {
    const number = (sel: string) => Number(this.input(sel).value);
    const direction = this.$<HTMLSelectElement>("#tagDirection").value;
    return {
      name: this.input("#tagName").value.trim(),
      from: number("#tagFrom") - 1,
      to: number("#tagTo") - 1,
      // A direction from a newer Aseprite isn't in the list, and stays.
      direction: direction === "" ? before.direction : Number(direction),
      repeat: number("#tagRepeat"),
      color: fromHex(this.input("#tagColor").value),
    };
  }

  /** What the browser's own checks can't say; it shows these on Save. */
  private validate(): void {
    const { request } = this;
    if (!request) return;
    const name = this.input("#tagName");
    const text = name.value.trim();
    const used = text !== request.tag.name && request.taken.includes(text);
    name.setCustomValidity(
      text ? (used ? "Another tag has this name." : "") : "Give the tag a name."
    );
    const to = this.input("#tagTo");
    const backwards = Number(to.value) < Number(this.input("#tagFrom").value);
    to.setCustomValidity(backwards ? "The last frame comes before the first." : "");
  }
}

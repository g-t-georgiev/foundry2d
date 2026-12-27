import { el } from "@gs2d/ui";
import {
  designPrograms,
  isNative,
  pickProgram,
  readProgramChoice,
  sameProgram,
  targetsFor,
  type OpenTarget,
  type ProgramChoice,
  type Programs,
} from "@gs2d/workspace";
import { withMenu, type MenuEntry } from "./menu";

/*
 * What a file opens in, from the studio's own window. Drawings have a choice:
 * the program the system has for them, another one, Pixel or Piskel. The system's
 * own choice stays as it is. Desktop app only: a browser starts no programs.
 */

const KEY = "gs2d.programs";

export class DefaultPrograms {
  private choice = readProgramChoice(localStorage.getItem(KEY));
  private known: Programs = { default: null, others: [] };
  private readonly body = el("div", { className: "programs" });

  constructor(
    section: HTMLElement,
    private readonly say: (message: string) => void,
    /** Lists of files name their programs anew. */
    private readonly changed: () => void
  ) {
    if (!isNative()) return;
    section.append(this.body);
    section.hidden = false;
    this.render();
    // Another window of the studio chose.
    addEventListener("storage", (e) => {
      if (e.key !== KEY) return;
      this.choice = readProgramChoice(e.newValue);
      this.render();
      this.changed();
    });
    void this.load();
  }

  /** Asks the system anew: programs come and go. */
  async load(): Promise<void> {
    if (!isNative()) return;
    try {
      const found = await designPrograms("aseprite");
      // Drawn anew only for news: a menu may be open.
      if (JSON.stringify(found) === JSON.stringify(this.known)) return;
      this.known = found;
      this.render();
      this.changed();
    } catch (error) {
      console.warn("The programs of this computer aren't known", error);
    }
  }

  for(name: string, native: boolean): OpenTarget[] {
    return targetsFor(name, native, this.choice, this.known);
  }

  private choose(choice: ProgramChoice): void {
    const { default: systems } = this.known;
    this.choice = typeof choice === "object" && sameProgram(choice, systems) ? "system" : choice;
    if (this.choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ drawings: this.choice }));
    this.render();
    this.changed();
    this.body.querySelector<HTMLElement>("#drawingsProgram")?.focus();
  }

  private async pick(): Promise<void> {
    try {
      const program = await pickProgram();
      if (program) this.choose(program);
    } catch (error) {
      this.say((error as Error).message);
    }
  }

  private entries(): MenuEntry[] {
    const { default: systems, others } = this.known;
    const { choice } = this;
    // One the user picked stays in the list while it is the choice.
    const picked =
      typeof choice === "object" && !others.some((p) => sameProgram(p, choice)) ? [choice] : [];
    const more = [...picked, ...others];
    return [
      {
        label: systems?.name ?? "Aseprite",
        hint: systems ? SAME : "Not found on this computer",
        action: () => this.choose("system"),
      },
      ...(more.length ? [{ heading: "Other programs" }] : []),
      ...more.map((program) => ({
        label: program.name,
        action: () => this.choose(program),
      })),
      { heading: "In the studio" },
      { label: "Pixel", action: () => this.choose("pixel") },
      { label: "Piskel", action: () => this.choose("piskel") },
      "rule" as const,
      { label: "Choose a program…", action: () => void this.pick() },
    ];
  }

  private render(): void {
    const { choice } = this;
    const [main] = this.for("a.aseprite", true);
    const button = el("button", {
      className: "btn",
      id: "drawingsProgram",
      textContent: choice === "system" && this.known.default ? `${main.name}, ${SAME}` : main.name,
    });
    button.setAttribute("aria-label", `Drawings open in ${button.textContent}`);
    this.body.replaceChildren(
      row(
        "Drawings",
        ".aseprite, .ase",
        withMenu(button, () => this.entries())
      ),
      ...(choice === "system" ? [] : [warning()]),
      row("Levels", ".ldtk", el("span", { className: "hint", textContent: "LDtk" })),
      row("Sprite packs", ".gs2dpack", el("span", { className: "hint", textContent: "Packer" }))
    );
  }
}

const SAME = navigator.userAgent.includes("Windows") ? "same as Windows" : "same as the system";

const row = (title: string, endings: string, choice: HTMLElement) =>
  el(
    "div",
    { className: "program-row" },
    el("div", {}, el("strong", { textContent: title }), el("small", { textContent: endings })),
    choice
  );

const warning = () => {
  const note = el(
    "p",
    { className: "note", id: "programsWarning" },
    el("strong", { textContent: "Keep a drawing open in one program at a time." }),
    " Aseprite doesn't notice when another program saves the same file. Saving there replaces the other version without asking."
  );
  note.setAttribute("role", "status");
  return note;
};

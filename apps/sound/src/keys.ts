import type { Keymap } from "@gs2d/workspace";
import type { TimelineTool } from "./ui/Timeline";

/** What the shortcuts act on (`Application`). */
export interface SoundCommands {
  undo(): void;
  redo(): void;
  save(): void;
  saveAs(): void;
  open(): void;
  export(): void;
  play(): void;
  toggleLoop(): void;
  toStart(): void;
  setTool(tool: TimelineTool): void;
  selectAll(): void;
  /** Takes back a drag, or chooses nothing. */
  cancel(): void;
  remove(): void;
  duplicate(): void;
  /** Moves the chosen notes by hundredths of a second and semitones. */
  nudge(time: number, semitones: number): void;
  /** Chooses the note before or after. */
  step(by: number): void;
  fit(): void;
  zoom(by: number): void;
}

/**
 * Sound's keyboard shortcuts, in one place so they read as a reference;
 * their labels and groups make the manual's hotkey table (`vp run docs`).
 */
export function bindKeys(keymap: Keymap, app: SoundCommands): void {
  const repeat = true;
  const whileTyping = true;

  let group = "History and files";
  keymap.bind("mod+z", () => app.undo(), { repeat, label: "Undo", group });
  keymap.bind("mod+shift+z", () => app.redo(), { repeat, label: "Redo", group });
  keymap.bind("mod+y", () => app.redo(), { repeat, label: "Redo", group });
  keymap.bind("mod+s", () => app.save(), { whileTyping, label: "Save", group });
  keymap.bind("mod+shift+s", () => app.saveAs(), { whileTyping, label: "Save as file", group });
  keymap.bind("mod+o", () => app.open(), {
    whileTyping,
    label: "New or open (start screen)",
    group,
  });
  keymap.bind("mod+e", () => app.export(), {
    whileTyping,
    label: "Export the way the Export button shows",
    group,
  });

  group = "Listening";
  keymap.bind("space", () => app.play(), { label: "Play or stop", group });
  keymap.bind("l", () => app.toggleLoop(), { label: "Repeat while playing", group });
  keymap.bind("home", () => app.toStart(), { label: "Back to the start", group });

  group = "Tools";
  keymap.bind("v", () => app.setTool("select"), { label: "Select and move notes", group });
  keymap.bind("d", () => app.setTool("draw"), { label: "Draw notes", group });
  keymap.bind("b", () => app.setTool("bend"), { label: "Bend notes", group });
  keymap.describe("hold alt", {
    label: "Pitches between the piano's notes, while dragging",
    group,
  });

  group = "Notes";
  keymap.bind("mod+a", () => app.selectAll(), { label: "Choose every note", group });
  keymap.bind("escape", () => app.cancel(), {
    label: "Take back a drag, or choose nothing",
    group,
  });
  keymap.bind("delete", () => app.remove(), { label: "Remove the chosen notes", group });
  keymap.bind("backspace", () => app.remove(), { label: "Remove the chosen notes", group });
  keymap.bind("mod+d", () => app.duplicate(), {
    label: "Repeat the chosen notes after them",
    group,
  });
  keymap.bind(",", () => app.step(-1), { repeat, label: "Choose the note before or after", group });
  keymap.bind(".", () => app.step(1), { repeat, label: "Choose the note before or after", group });
  for (const [key, time] of [
    ["arrowleft", -1],
    ["arrowright", 1],
  ] as const) {
    const label = "Move notes by a hundredth of a second (a tenth with Shift)";
    keymap.bind(key, () => app.nudge(time, 0), { repeat, label, group });
    keymap.bind(`shift+${key}`, () => app.nudge(time * 10, 0), { repeat });
  }
  for (const [key, semitones] of [
    ["arrowup", 1],
    ["arrowdown", -1],
  ] as const) {
    const label = "Move notes by a semitone (an octave with Shift)";
    keymap.bind(key, () => app.nudge(0, semitones), { repeat, label, group });
    keymap.bind(`shift+${key}`, () => app.nudge(0, semitones * 12), { repeat });
  }

  group = "View";
  keymap.bind("f", () => app.fit(), { label: "Show the whole sound", group });
  keymap.bind("+", () => app.zoom(1.25), { repeat, label: "Zoom in", group });
  keymap.bind("=", () => app.zoom(1.25), { repeat });
  keymap.bind("-", () => app.zoom(0.8), { repeat, label: "Zoom out", group });
  keymap.describe("wheel", { label: "Go along the sound", group });
  keymap.describe("mod+wheel", { label: "Zoom at the pointer", group });
}

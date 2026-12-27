import { el } from "@gs2d/ui";
import type { Analysis } from "../analysis/analyzer";
import { changeCut, moveEdge, SHORTEST_CUT, type Recording } from "../model/recording";
import type { SoundProject } from "../model/SoundProject";
import { button, choiceField, numberField, section, textField } from "./fields";

/** How sounds are found in a recording. */
export interface Finding {
  /** Quieter is silence, in dB; `null` finds it by itself. */
  silence: number | null;
  /** Shorter pauses don't end a sound, in milliseconds. */
  pause: number;
}

export interface RecordingPanelHost {
  readonly project: SoundProject;
  readonly cut: number;
  readonly heardNotes: Analysis | null;
  readonly tooLongForNotes: boolean;
  finding: Finding;
  chooseCut(index: number): void;
  playCut(index: number): void;
  playNotes(): void;
  /** Goes on with the chosen cut's notes, as a sound of its own. */
  editNotes(): void;
  findSounds(): void;
  asOne(): void;
}

const LIMITS = [null, -54, -48, -42, -36, -30, -24, -18] as const;
const KINDS = {
  notes: "Notes were heard in it.",
  siren: "It swings like a siren, so it becomes one.",
  noise: "It is mostly noise.",
} as const;

/** The panel's sections for a recording. */
export function recordingSections(host: RecordingPanelHost, recording: Recording): HTMLElement[] {
  const { project } = host;
  const { cuts } = recording;
  const edit = (label: string, next: Recording) => project.editRecording(label, next);
  const rows = cuts.map((cut, i) => {
    const use = el("input", { type: "checkbox", checked: cut.on, title: "Whether it is exported" });
    use.setAttribute("aria-label", `Export ${cut.name}`);
    use.addEventListener("change", () =>
      edit("Choose what is exported", changeCut(project.recording!, i, { on: use.checked }))
    );
    const play = button("▶", `Play ${cut.name}`, () => host.playCut(i), "sound-play");
    play.setAttribute("aria-label", `Play the cut ${cut.name}`);
    const pick = button("", `Work on ${cut.name}`, () => host.chooseCut(i), "sound-open");
    pick.append(
      el("span", { className: "sound-name", textContent: cut.name }),
      el("small", { textContent: `${(cut.end - cut.start).toFixed(2)} s` })
    );
    pick.setAttribute("aria-current", String(i === host.cut));
    return el("li", {}, use, play, pick);
  });
  const ticked = cuts.filter((c) => c.on).length;
  const list = section(
    `Sounds in it · ${cuts.length}`,
    el("ul", { className: "game-sounds cuts" }, ...rows),
    el("p", {
      className: "hint",
      textContent: cuts.length
        ? `${ticked} of ${cuts.length} ticked; each becomes a file of its own.`
        : "Drag over a part of the recording to cut it out.",
    })
  );

  const cut = cuts[host.cut];
  const { finding } = host;
  return [
    list,
    ...(cut
      ? [
          section(
            "Chosen",
            textField(
              "Name",
              cut.name,
              (name) => edit("Rename a cut", changeCut(project.recording!, host.cut, { name })),
              "Its file in the game is named after it"
            ),
            numberField("Starts at (s)", cut.start, { min: 0, max: cut.end - SHORTEST_CUT }, (to) =>
              edit("Move a start", moveEdge(project.recording!, host.cut, "start", to))
            ),
            numberField(
              "Ends at (s)",
              cut.end,
              { min: cut.start + SHORTEST_CUT, max: recording.seconds },
              (to) => edit("Move an end", moveEdge(project.recording!, host.cut, "end", to))
            )
          ),
          notesSection(host),
        ]
      : []),
    section(
      "Finding sounds",
      choiceField(
        "Silence is",
        String(finding.silence),
        LIMITS.map((v) => [String(v), v === null ? "Found by itself" : `Below ${v} dB`]),
        (value) => (host.finding = { ...host.finding, silence: value === "null" ? null : +value }),
        "What is quieter than this ends a sound"
      ),
      numberField(
        "Pause (ms)",
        finding.pause,
        { min: 10, max: 5000, step: 5, title: "Shorter pauses don't end a sound" },
        (pause) => (host.finding = { ...host.finding, pause })
      ),
      el(
        "div",
        { className: "button-row" },
        button("Find sounds", "Cut the recording again where it is silent", () =>
          host.findSounds()
        ),
        button("One sound", "Take the whole recording as one sound", () => host.asOne())
      )
    ),
  ];
}

function notesSection(host: RecordingPanelHost): HTMLElement {
  const { heardNotes } = host;
  const play = button("Play as notes", "Hear the notes made from it", () => host.playNotes());
  const go = button("Edit its notes", "Go on with its notes, as a sound of their own", () =>
    host.editNotes()
  );
  play.disabled = go.disabled = !heardNotes;
  return section(
    "As notes",
    el("p", {
      className: "hint",
      textContent: host.tooLongForNotes
        ? "It is longer than a minute: cut out a shorter part to make notes of it."
        : heardNotes
          ? KINDS[heardNotes.kind]
          : "Listening for its notes…",
    }),
    el("div", { className: "button-row" }, play, go)
  );
}

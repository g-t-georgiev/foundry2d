import { el } from "@gs2d/ui";
import type { HeardNotes } from "../analysis/likeNotes";
import {
  changeCut,
  moveEdge,
  SHORTEST_CUT,
  type NotesDetail,
  type Recording,
} from "../model/recording";
import type { SoundProject } from "../model/SoundProject";
import { BUILTIN_WAVES, harmonicsOf } from "@gs2d/sound-engine";
import { harmonicsChart } from "./harmonicsChart";
import { button, choiceField, counted, numberField, section, textField } from "./fields";

/** How sounds are found in a recording. */
export interface Finding {
  /** Quieter is silence, in dB; `null` finds it by itself. */
  silence: number | null;
  /** Shorter pauses don't end a sound, in milliseconds; `null` joins what sounds like one. */
  pause: number | null;
}

export interface RecordingPanelHost {
  readonly project: SoundProject;
  readonly cut: number;
  readonly heardNotes: HeardNotes | null;
  /** Why the open game gets only the melody; empty when it plays everything. */
  readonly melodyOnly: string;
  readonly tooLongForNotes: boolean;
  finding: Finding;
  chooseCut(index: number): void;
  playCut(index: number): void;
  playNotes(): void;
  /** Goes on with the chosen cut's notes, as a sound of its own. */
  editNotes(): void;
  /** The noise is being taken out. */
  readonly cleaning: boolean;
  /** Learns the noise from the chosen cut, or from the quietest part. */
  removeNoise(from: "chosen" | "quietest"): void;
  trimSilence(): void;
  playOriginal(): void;
  findSounds(): void;
  asOne(): void;
  /** Looks for the sounds heard at the same time in the chosen cut. */
  takeApart(): void;
  /** Goes on with the ticked cuts in the lanes of a mix. */
  startMix(): Promise<void>;
}

const LIMITS = [null, -54, -48, -42, -36, -30, -24, -18] as const;
const PAUSES = [null, 20, 40, 60, 85, 120, 200, 300, 500, 1000, 2000] as const;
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
  const mixIt = button(
    "Mix…",
    "Put the ticked sounds in the lanes of a mix",
    () => void host.startMix()
  );
  mixIt.disabled = !ticked;
  const list = section(
    counted("Sounds in it", cuts.length),
    el("ul", { className: "game-sounds cuts" }, ...rows),
    el("p", {
      className: "hint",
      textContent: cuts.length
        ? `${ticked} of ${cuts.length} ticked; each becomes a file of its own.`
        : "Drag over a part of the recording to cut it out.",
    }),
    el("div", { className: "button-row" }, mixIt)
  );

  const cut = cuts[host.cut];
  const { finding } = host;
  const apart = button(
    "Take apart…",
    "Find the sounds that are heard at the same time in the chosen part",
    () => host.takeApart()
  );
  apart.disabled = !cut || host.tooLongForNotes;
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
            ),
            ...(["fadeIn", "fadeOut"] as const).map((fade) =>
              numberField(
                fade === "fadeIn" ? "Fade in (s)" : "Fade out (s)",
                cut[fade] ?? 0,
                { min: 0, max: recording.seconds, title: "How long it takes, in seconds" },
                (value) =>
                  edit(
                    "Change a fade",
                    changeCut(project.recording!, host.cut, { [fade]: value || undefined })
                  )
              )
            )
          ),
          notesSection(host, recording),
          ...harmonicsSection(host, recording),
        ]
      : []),
    cleanSection(host, recording),
    section(
      "Finding sounds",
      choiceField(
        "Silence is",
        String(finding.silence),
        LIMITS.map((v) => [String(v), v === null ? "Found by itself" : `Below ${v} dB`]),
        (value) => (host.finding = { ...host.finding, silence: value === "null" ? null : +value }),
        "What is quieter than this ends a sound"
      ),
      choiceField(
        "A pause",
        String(finding.pause),
        PAUSES.map((v) => [
          String(v),
          v === null ? "Joins what sounds alike" : `Ends it after ${v} ms`,
        ]),
        (value) => (host.finding = { ...host.finding, pause: value === "null" ? null : +value }),
        "The notes of one tune stay together, or every pause this long ends a sound"
      ),
      el(
        "div",
        { className: "button-row" },
        button("Find sounds", "Cut the recording again where it is silent", () =>
          host.findSounds()
        ),
        button("One sound", "Take the whole recording as one sound", () => host.asOne())
      ),
      el("div", { className: "button-row" }, apart)
    ),
  ];
}

function cleanSection(host: RecordingPanelHost, recording: Recording): HTMLElement {
  const { project, cut } = host;
  const { noise, loudness } = recording;
  const edit = (label: string, change: Partial<Recording>) =>
    project.editRecording(label, { ...project.recording!, ...change });
  const remove = el("input", { type: "checkbox", checked: noise !== undefined });
  remove.setAttribute("aria-label", "Remove noise");
  remove.addEventListener("change", () => {
    if (remove.checked) host.removeNoise("quietest");
    else edit("Leave the noise in", { noise: undefined });
  });
  const parts: HTMLElement[] = [
    el(
      "label",
      { className: "checkbox-field", title: "Hiss and hum that go on all the time" },
      remove,
      " Remove noise"
    ),
  ];
  if (noise) {
    const strength = el("input", { type: "range", min: "0", max: "100", className: "level" });
    strength.value = String(Math.round(noise.strength * 100));
    strength.setAttribute("aria-label", "Strength");
    strength.addEventListener("change", () =>
      edit("Change how much noise goes", {
        noise: { ...project.recording!.noise!, strength: strength.valueAsNumber / 100 },
      })
    );
    parts.push(
      el(
        "label",
        { className: "field inline", title: "More takes out more, and may dull the sound" },
        el("span", { className: "label", textContent: "Strength" }),
        strength
      ),
      el("p", {
        className: "hint",
        textContent: host.cleaning
          ? "Taking the noise out…"
          : `Learned from ${noise.from.toFixed(2)} to ${noise.to.toFixed(2)} s (yellow, below).`,
      })
    );
  }
  const edge = (label: string, side: "low" | "high", title: string) =>
    numberField(
      label,
      recording.band?.[side] ?? 0,
      { min: 0, max: 20_000, step: 10, title: `${title}; 0 leaves them all in` },
      (hz) => {
        const { [side]: _, ...rest } = project.recording!.band ?? {};
        const band = hz ? { ...rest, [side]: hz } : rest;
        edit("Change which pitches stay", { band: Object.keys(band).length ? band : undefined });
      }
    );
  parts.push(
    edge("Cut below (Hz)", "low", "Takes out lower pitches, like rumble"),
    edge("Cut above (Hz)", "high", "Takes out higher pitches, like hiss")
  );
  const learn = button(
    "Learn noise from the chosen part",
    "Choose a part with nothing but noise in it: what sounds like it is removed everywhere",
    () => host.removeNoise("chosen")
  );
  learn.disabled = !recording.cuts[cut];
  parts.push(el("div", { className: "button-row" }, learn));
  return section(
    "Clean up",
    ...parts,
    choiceField(
      "Loudness",
      loudness ?? "",
      [
        ["", "As recorded"],
        ["even", "Evened out"],
        ["full", "As loud as it goes"],
      ],
      (value) =>
        edit("Change the loudness", { loudness: (value || undefined) as Recording["loudness"] }),
      "Evened out, the sounds of all recordings are about equally loud"
    ),
    el(
      "div",
      { className: "button-row" },
      button("Trim silence", "Move the edges of every sound to where it is heard", () =>
        host.trimSilence()
      ),
      button("Play the original", "The chosen part as it was recorded", () => host.playOriginal())
    )
  );
}

/** What its tones are made of, and the wave a melody is played on. */
function harmonicsSection(host: RecordingPanelHost, recording: Recording): HTMLElement[] {
  const timbre = host.heardNotes?.timbre;
  if (!timbre) return [];
  const { best, like, own } = timbre;
  const chosen = recording.wave ?? best;
  const { real, imag } =
    chosen === "recorded"
      ? (own.harmonics ?? harmonicsOf(own.steps))
      : harmonicsOf(BUILTIN_WAVES[chosen as keyof typeof BUILTIN_WAVES]);
  const wave = Array.from({ length: 16 }, (_, i) => Math.hypot(real[i + 1] ?? 0, imag[i + 1] ?? 0));
  const percent = (v: number) => `${Math.round(v * 100)}%`;
  return [
    section(
      "Harmonics",
      harmonicsChart(
        timbre.harmonics,
        wave,
        chosen === "recorded" ? "Its own wave" : `The wave "${chosen}"`
      ),
      choiceField(
        "Melody on",
        recording.wave ?? "",
        [
          ["", "As needed"],
          ["recorded", "Its own wave"],
          ...Object.entries(like).map(
            ([name, alike]) => [name, `${name}, ${percent(alike)} alike`] as const
          ),
        ],
        (wave) => {
          const { wave: _, ...rest } = host.project.recording!;
          // Close notes are made of pure tones: a wave is for a melody.
          host.project.editRecording(
            "Change the wave",
            wave ? { ...rest, wave, detail: "melody" } : rest
          );
        },
        "The wave its melody is played on; its own has the recording's harmonics"
      )
    ),
  ];
}

function notesSection(host: RecordingPanelHost, recording: Recording): HTMLElement {
  const { heardNotes, melodyOnly } = host;
  const size = heardNotes && JSON.stringify(heardNotes.asset).length / 1024;
  const play = button("Play as notes", "Hear the notes made from it", () => host.playNotes());
  const go = button("Edit its notes", "Go on with its notes, as a sound of their own", () =>
    host.editNotes()
  );
  play.disabled = go.disabled = !heardNotes;
  return section(
    "As notes",
    choiceField(
      "Follow it",
      recording.detail ?? "",
      [
        ["", "As needed"],
        ["melody", "Its melody only"],
        ["close", "Closely"],
        ["closest", "As closely as they can"],
      ],
      (value) =>
        host.project.editRecording("Change how closely notes follow", {
          ...host.project.recording!,
          detail: (value || undefined) as NotesDetail | undefined,
        }),
      "Closer notes sound more like the recording; they are many more, and make a larger file"
    ),
    el("p", {
      className: "hint",
      textContent: host.tooLongForNotes
        ? "It is longer than a minute: cut out a shorter part to make notes of it."
        : heardNotes
          ? `${heardNotes.detail === "melody" ? KINDS[heardNotes.kind] : "All its tones and noises were written down."} They sound ${Math.round(heardNotes.like * 100)}% like it (${size!.toFixed(1)} KB).`
          : "Listening for its notes…",
    }),
    ...(melodyOnly ? [el("p", { className: "hint", textContent: melodyOnly })] : []),
    el("div", { className: "button-row" }, play, go)
  );
}

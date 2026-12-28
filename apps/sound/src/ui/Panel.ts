import { soundMistakes, type SoundLoopAsset, type SoundSequenceTrack } from "@gs2d/contracts";
import { el } from "@gs2d/ui";
import { BUILTIN_WAVES } from "@gs2d/sound-engine";
import { FORMATS } from "../export";
import {
  addTrack,
  basisOf,
  changeNotes,
  changeTrack,
  convert,
  durationOf,
  framesOf,
  kindOf,
  lengthOf,
  lfoPeriod,
  nameOf,
  noteAt,
  pitch,
  removeTrack,
  semitoneOf,
  setCustomWave,
  setDuration,
  setFrames,
  setLength,
  setStart,
  setTrackLevel,
  smooth,
  startOf,
  toWholeFrames,
  tracksOf,
  transpose,
  type NoteRef,
  type SoundKind,
} from "../model/sound";
import type { SoundOutput, SoundProject } from "../model/SoundProject";
import { whenCalm } from "./calm";
import { button, choiceField, numberField, section, suggestField, textField } from "./fields";
import { colourOf } from "./picture";
import { mixSections, type MixPanelHost } from "./mixPanel";
import { recordingSections, type RecordingPanelHost } from "./recordingPanel";

export interface PanelHost extends RecordingPanelHost, MixPanelHost {
  readonly selection: readonly NoteRef[];
  /** The track whose settings are shown. */
  readonly track: number;
  readonly muted: ReadonlySet<number>;
  readonly solo: ReadonlySet<number>;
  /** What the open game reads its sounds from, in words; `null` without a game. */
  readonly gameReads: string | null;
  /** The open game's sound sets; `null` when it takes none. */
  readonly sets: readonly string[] | null;
  /** Moves the open sound to a set, or to the game's own sounds. */
  setSet(set: string): void;
  setTrack(track: number): void;
  toggle(which: "muted" | "solo", track: number): void;
  /** Goes on with the chosen track alone, as a sound of its own. */
  extractTrack(): void;
  /** Shows the sound as its file has it. */
  showText(): void;
  /** A track was removed: what is remembered by index moves up. */
  trackRemoved(track: number): void;
}

/** Sliders go by the root of the level: ears tell quiet levels apart better than loud ones. */
const toSlider = (level: number) => Math.round(Math.sqrt(level) * 100);
const fromSlider = (value: number) => (value / 100) ** 2;

const ENVELOPES: Readonly<Record<string, readonly (readonly [number, number])[] | null>> = {
  flat: null,
  "fade out": [
    [0, 1],
    [1, 0],
  ],
  "fade in": [
    [0, 0],
    [1, 1],
  ],
  pluck: [
    [0, 1],
    [0.15, 0.4],
    [1, 0],
  ],
};

const KINDS: readonly (readonly [SoundKind, string])[] = [
  ["once", "Plays once"],
  ["loop", "Repeats its notes"],
  ["siren", "Siren"],
];
const RATES: readonly (readonly [string, string])[] = [
  ["", "Its own time"],
  ["60", "60 frames a second"],
  ["60.60606", "60.6 (arcade)"],
  ["120", "120 frames a second"],
  ["other", "Another rate"],
];
const SHAPES = [
  ["triangle", "Up and down"],
  ["sine", "Up and down, soft"],
  ["sawtooth_up", "Rising"],
  ["sawtooth_down", "Falling"],
  ["square", "Two tones"],
] as const;

/** The right side: the mixer, the wave, the chosen note and the sound's own settings. */
export class Panel {
  readonly render: () => void;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: PanelHost
  ) {
    this.render = whenCalm(root, () => this.build());
  }

  private build(): void {
    const focused = this.focusedField();
    const { sound, recording, mix } = this.host.project;
    if (mix) {
      this.root.replaceChildren(...mixSections(this.host, mix), this.exportSection());
      return focused?.();
    }
    if (recording) {
      this.root.replaceChildren(...recordingSections(this.host, recording), this.exportSection());
      return focused?.();
    }
    const siren = kindOf(sound) === "siren";
    this.root.replaceChildren(
      ...(siren
        ? [this.sirenSection(sound as SoundLoopAsset)]
        : [this.mixer(), this.trackSection()]),
      this.waveSection(),
      ...(siren ? [] : [this.noteSection()]),
      this.soundSection(),
      this.exportSection()
    );
    focused?.();
  }

  /** Remembers which control has the keyboard, by its place, since they are made anew. */
  private focusedField(): (() => void) | null {
    const all = () => [...this.root.querySelectorAll<HTMLElement>("input, select, button")];
    const names = (e: HTMLElement) => e.getAttribute("aria-label") ?? e.textContent;
    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.root.contains(active)) return null;
    const name = names(active);
    return () =>
      all()
        .find((e) => names(e) === name)
        ?.focus({ preventScroll: true });
  }

  private edit(label: string, sound: Parameters<SoundProject["edit"]>[1]): void {
    this.host.project.edit(label, sound);
  }

  private slider(label: string, level: number, change: (level: number) => void): HTMLElement {
    const input = el("input", { type: "range", min: "0", max: "100", className: "level" });
    input.value = String(toSlider(level));
    input.title = `Level ${level}`;
    input.setAttribute("aria-label", label);
    input.addEventListener("input", () => change(fromSlider(input.valueAsNumber)));
    // Comes at the end of a drag, and after each step from the keyboard.
    input.addEventListener("change", () => this.host.project.endDrag("Change the level"));
    return input;
  }

  // ------------------------------------------------------------------ tracks

  private mixer(): HTMLElement {
    const { host } = this;
    const { sound } = host.project;
    const tracks = tracksOf(sound);
    const rows = tracks.map((track, i) => {
      const name = track.name ?? track.id;
      const toggle = (text: string, which: "muted" | "solo", title: string) => {
        const made = button(text, title, () => host.toggle(which, i));
        made.setAttribute("aria-label", `${title}: ${name}`);
        made.setAttribute("aria-pressed", String(host[which].has(i)));
        return made;
      };
      const pick = button("", `Work on ${name}`, () => host.setTrack(i), "track-name");
      const colour = el("i", { className: "track-colour" });
      colour.style.background = colourOf(i);
      pick.append(colour, el("span", { textContent: name }));
      const row = el(
        "li",
        { className: "track" },
        pick,
        this.slider(`Level of ${name}`, track.level, (level) =>
          // Muting is for silence: a level of none would lose the notes' own.
          host.project.drag(setTrackLevel(sound, i, Math.max(0.0004, level)))
        ),
        toggle("M", "muted", "Mute"),
        toggle("S", "solo", "Only this one")
      );
      row.setAttribute("aria-current", String(i === host.track));
      return row;
    });
    const add = button("+ Track", "Add a track", () => {
      const next = addTrack(host.project.sound);
      this.edit("Add a track", next);
      host.setTrack(tracksOf(next).length - 1);
    });
    const remove = button("Remove track", "Remove the chosen track and its notes", () => {
      const at = host.track;
      host.trackRemoved(at);
      this.edit("Remove a track", removeTrack(host.project.sound, at));
    });
    remove.disabled = tracks.length < 2;
    return section(
      "Mixer",
      el("ul", { className: "tracks" }, ...rows),
      el("div", { className: "button-row" }, add, remove)
    );
  }

  private change(label: string, to: (track: SoundSequenceTrack) => SoundSequenceTrack): void {
    this.edit(label, changeTrack(this.host.project.sound, this.host.track, to));
  }

  private trackSection(): HTMLElement {
    const track = tracksOf(this.host.project.sound)[this.host.track];
    const noise = track.kind === "noise";
    const move = (text: string, title: string, semitones: number) =>
      button(text, title, () =>
        this.change("Move a track's pitch", (t) => ({
          ...t,
          events: t.events.map((e) => transpose(e, 2 ** (semitones / 12))),
        }))
      );
    const extract = button("Extract…", "Go on with this track alone, as a new sound", () =>
      this.host.extractTrack()
    );
    extract.disabled = !track.events.length || tracksOf(this.host.project.sound).length < 2;
    return section(
      "Track",
      textField("Name", track.name ?? track.id, (name) =>
        this.change("Rename a track", (t) => ({ ...t, name }))
      ),
      choiceField(
        "Plays",
        noise ? "noise" : "tone",
        [
          ["tone", "Tones"],
          ["noise", "Noise"],
        ],
        (kind) =>
          this.change("Change what a track plays", ({ kind: _, noise: old, ...rest }) =>
            kind === "noise" ? { ...rest, kind, noise: old ?? { centerHz: 1800, q: 1.1 } } : rest
          )
      ),
      ...(noise
        ? [
            numberField(
              "Around (Hz)",
              track.noise?.centerHz ?? 1800,
              {
                min: 80,
                max: 20_000,
                step: 10,
                title: "The noise's pitch: low rumbles, high hisses",
              },
              (centerHz) =>
                this.change("Change the noise", (t) => ({ ...t, noise: { ...t.noise, centerHz } }))
            ),
            numberField(
              "Narrow",
              track.noise?.q ?? 1.1,
              { min: 0.4, max: 50, step: 0.1, title: "Higher sounds more like a tone" },
              (q) => this.change("Change the noise", (t) => ({ ...t, noise: { ...t.noise, q } }))
            ),
          ]
        : [
            el(
              "div",
              { className: "field" },
              el("span", { className: "label", textContent: "Move by semitones" }),
              el(
                "div",
                { className: "button-row" },
                move("−12", "All its notes an octave lower", -12),
                move("−1", "All its notes a semitone lower", -1),
                move("+1", "All its notes a semitone higher", 1),
                move("+12", "All its notes an octave higher", 12)
              )
            ),
          ]),
      el("div", { className: "button-row" }, extract)
    );
  }

  // ------------------------------------------------------------------ waves

  private waveSection(): HTMLElement {
    const { host } = this;
    const { sound } = host.project;
    const siren = sound.kind === "loop" && sound.loopMode === "lfo" ? sound : null;
    const track = tracksOf(sound)[host.track];
    if (track?.kind === "noise") return el("div", { hidden: true });
    const current = siren ? siren.wave : track.wave;
    const use = (wave: string, label = "Change the wave", to = host.project.sound) =>
      this.edit(
        label,
        siren
          ? { ...(to as SoundLoopAsset), wave }
          : changeTrack(to, host.track, (t) => ({ ...t, wave }))
      );
    const waves: [string, readonly number[] | null][] = [
      ...Object.entries({ ...BUILTIN_WAVES, ...sound.customWaves }),
      ...Object.keys(sound.harmonicWaves ?? {}).map((name): [string, null] => [name, null]),
    ];
    const tiles = waves.map(([name, steps]) => {
      const made = button("", `The wave "${name}"`, () => use(name), "wave");
      made.append(waveIcon(steps), el("span", { textContent: name }));
      made.setAttribute("aria-label", `Wave ${name}`);
      made.setAttribute("aria-pressed", String(name === current));
      return made;
    });
    const own = sound.customWaves?.[current];
    const draw = button("Draw your own…", "A new wave to draw, starting from this one", () => {
      let number = 1;
      while (sound.customWaves?.[`own-${number}`]) number++;
      const steps = waves.find(([name]) => name === current)?.[1] ?? BUILTIN_WAVES.soft;
      const name = `own-${number}`;
      use(name, "Draw a wave", setCustomWave(sound, name, steps));
    });
    return section(
      "Wave",
      el("div", { className: "waves" }, ...tiles),
      ...(own ? [this.waveEditor(current, own)] : []),
      draw
    );
  }

  /** A wave to draw on: its steps from left to right, levels 0 to 15. */
  private waveEditor(name: string, steps: readonly number[]): HTMLElement {
    const canvas = el("canvas", { className: "wave-editor", width: 256, height: 128 });
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `The steps of ${name}, to draw on`);
    canvas.title = "Draw the wave";
    const context = canvas.getContext("2d")!;
    const levels = [...steps];
    const paint = () => {
      const wide = canvas.width / levels.length;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "#3b82f6";
      levels.forEach((level, i) => {
        const top = canvas.height - (level + 1) * 8;
        context.fillRect(i * wide, top, wide - 1, canvas.height - top);
      });
    };
    paint();
    let last: [number, number] | null = null;
    const put = (ev: PointerEvent) => {
      const step = Math.floor((ev.offsetX / canvas.clientWidth) * levels.length);
      const at = Math.min(levels.length - 1, Math.max(0, step));
      const level = Math.round(15.5 - (ev.offsetY / canvas.clientHeight) * 16);
      const to = Math.min(15, Math.max(0, level));
      // A quick stroke jumps over steps: they get what lies between.
      const [from, was] = last ?? [at, to];
      const count = Math.max(1, Math.abs(at - from));
      for (let i = 0; i <= count; i++) {
        const part = i / count;
        levels[Math.round(from + (at - from) * part)] = Math.round(was + (to - was) * part);
      }
      last = [at, to];
      paint();
      this.host.project.drag(setCustomWave(this.host.project.sound, name, [...levels]));
    };
    canvas.addEventListener("pointerdown", (ev) => {
      canvas.setPointerCapture(ev.pointerId);
      put(ev);
    });
    canvas.addEventListener("pointermove", (ev) => last && put(ev));
    canvas.addEventListener("pointerup", () => {
      last = null;
      this.host.project.endDrag("Draw a wave");
    });
    return canvas;
  }

  // ------------------------------------------------------------------ the chosen note

  private noteSection(): HTMLElement {
    const { host } = this;
    const { selection, project } = host;
    const { sound } = project;
    const [ref] = selection;
    const event = ref && noteAt(sound, ref);
    const hint = (textContent: string) => el("p", { className: "hint", textContent });
    if (!event) return section("Note", hint("Click a note to change it here."));
    const track = tracksOf(sound)[ref.track];
    const basis = basisOf(sound);
    type Change = Parameters<typeof changeNotes>[2];
    const change = (label: string, to: Change) =>
      this.edit(label, changeNotes(project.sound, selection, to));
    const level = numberField(
      "Level",
      event.level ?? track.level,
      { min: 0, max: 1, title: "From 0 to 1; the track's own until you change it" },
      (value) => change("Change the level", (e) => ({ ...e, level: value }))
    );
    const release = numberField(
      "Fade out (s)",
      event.releaseSec ?? 0.01,
      { min: 0, step: 0.005, title: "How long its end takes to go silent" },
      (releaseSec) => change("Change the fade", (e) => ({ ...e, releaseSec }))
    );
    const even = button(
      "Smooth the bend",
      "Evens out small jumps in the pitch; again for more",
      () => change("Smooth a bend", smooth)
    );
    even.disabled = !selection.some((s) => (noteAt(sound, s)?.sweep.length ?? 0) > 2);
    const smoothing = el("div", { className: "button-row" }, even);
    if (selection.length > 1) {
      const chosen = hint(`${selection.length} notes are chosen.`);
      return section("Notes", chosen, level, release, smoothing);
    }
    const { sweep } = event;
    const end = sweep.length - 1;
    const hz = (label: string, point: number) =>
      numberField(
        label,
        sweep[point][1],
        { min: 20, max: 20_000, title: nameOf(semitoneOf(sweep[point][1])) },
        (value) =>
          change("Change the pitch", (e) => ({
            ...e,
            sweep: e.sweep.map((p, i) => (i === point ? [p[0], pitch(value)] : p)),
          }))
      );
    const length = lengthOf(event);
    const shapeOf = (points: readonly (readonly [number, number])[] | undefined | null) =>
      JSON.stringify((points ?? []).map(([at, v]) => [Math.round((at / (length || 1)) * 100), v]));
    const named = Object.keys(ENVELOPES).find(
      (name) =>
        shapeOf(event.envelope) === shapeOf(ENVELOPES[name]?.map(([at, v]) => [at * length, v]))
    );
    return section(
      `Note ${nameOf(semitoneOf(sweep[0][1]))}`,
      numberField("Starts at (s)", Number(startOf(event, basis).toFixed(4)), { min: 0 }, (value) =>
        change("Move a note", (e) => setStart(e, value, basis))
      ),
      numberField("Lasts (s)", length, { min: 0.01 }, (value) =>
        change("Change a note's length", (e) => setLength(e, value))
      ),
      hz(end ? "From (Hz)" : "Pitch (Hz)", 0),
      ...(end ? [hz("To (Hz)", end)] : []),
      level,
      release,
      choiceField(
        "Loudness",
        named ?? "own",
        [
          ...Object.keys(ENVELOPES).map((n) => [n, n[0].toUpperCase() + n.slice(1)] as const),
          ...(named ? [] : [["own", "Its own"] as const]),
        ],
        (name) =>
          change("Change how a note swells", ({ envelope: _, ...e }) => {
            const points = ENVELOPES[name];
            return points ? { ...e, envelope: points.map(([at, v]) => [at * length, v]) } : e;
          }),
        "How loud the note is from its start to its end"
      ),
      smoothing
    );
  }

  // ------------------------------------------------------------------ the sound

  private sirenSection(sound: SoundLoopAsset): HTMLElement {
    const { shape, loHz, hiHz } = sound.lfo!;
    const change = (part: Partial<NonNullable<SoundLoopAsset["lfo"]>>) =>
      this.edit("Change the siren", { ...sound, lfo: { ...sound.lfo!, ...part } });
    const slider = el(
      "div",
      { className: "field inline" },
      el("span", { className: "label", textContent: "Level" }),
      this.slider("Level", sound.level, (level) =>
        this.host.project.drag({ ...sound, level: Number(level.toFixed(4)) })
      )
    );
    return section(
      "Siren",
      choiceField("Swings", shape, SHAPES, (value) => change({ shape: value as typeof shape })),
      numberField("Lowest (Hz)", loHz, { min: 20, max: 20_000, step: 1 }, (value) =>
        change({ loHz: value, hiHz: Math.max(value, hiHz) })
      ),
      numberField("Highest (Hz)", hiHz, { min: 20, max: 20_000, step: 1 }, (value) =>
        change({ hiHz: value, loHz: Math.min(value, loHz) })
      ),
      slider
    );
  }

  private soundSection(): HTMLElement {
    const { sound } = this.host.project;
    const kind = kindOf(sound);
    const length =
      kind === "once"
        ? "Length (s)"
        : kind === "loop"
          ? "Repeats every (s)"
          : "Once up and down (s)";
    const shown = sound.kind === "loop" && kind === "siren" ? lfoPeriod(sound) : durationOf(sound);
    return section(
      "Sound",
      textField(
        "File name",
        sound.id,
        (id) => this.edit("Change the file name", { ...sound, id }),
        "The sound's id, which names its files in the game"
      ),
      choiceField("Kind", kind, KINDS, (to) =>
        this.edit("Change the sound's kind", convert(sound, to as SoundKind))
      ),
      numberField(length, Number(shown.toFixed(4)), { min: 0.01 }, (value) =>
        this.edit("Change the length", setDuration(sound, value))
      ),
      ...this.frameFields(shown),
      ...soundMistakes(sound)
        .slice(0, 3)
        .map((textContent) => el("p", { className: "hint", textContent })),
      el(
        "div",
        { className: "button-row" },
        button(
          "Show as text…",
          "The sound as its .sound.json has it, and whether it is right",
          () => this.host.showText()
        ),
        button(
          "Mix…",
          "Put it in a lane, to blend other sounds with it",
          () => void this.host.startMix()
        )
      )
    );
  }

  /** A game counts its time in frames; a sound can follow them. */
  private frameFields(seconds: number): HTMLElement[] {
    const { sound } = this.host.project;
    const fps = framesOf(sound);
    const follow = (to: number | null) => this.edit("Change the frames", setFrames(sound, to));
    const known = fps === null || RATES.some(([value]) => value === String(fps));
    const choice = choiceField(
      "Follows",
      fps === null ? "" : known ? String(fps) : "other",
      RATES,
      (value) => follow(value === "" ? null : value === "other" ? 50 : Number(value)),
      "A sound that has to end with a game's animation can count in its frames"
    );
    if (fps === null) return [choice];
    const frames = seconds * fps;
    const off = ((Math.round(frames) - frames) / fps) * 1000;
    return [
      choice,
      ...(known
        ? []
        : [numberField("Frames a second", fps, { min: 1, max: 1000 }, (value) => follow(value))]),
      el("p", {
        className: "hint",
        textContent: `${Math.round(frames)} frames${Math.abs(off) < 0.05 ? "." : `, ${Math.abs(off).toFixed(1)} ms ${off > 0 ? "longer" : "shorter"} than it is now.`}`,
      }),
      el(
        "div",
        { className: "button-row" },
        button("Fit to frames", "Moves every start and end to a whole frame", () =>
          this.edit("Fit to frames", toWholeFrames(sound))
        )
      ),
    ];
  }

  private exportSection(): HTMLElement {
    const { project, gameReads, sets } = this.host;
    const names: Record<(typeof FORMATS)[number], string> = {
      json: "Notes (.sound.json)",
      wav: "Audio (.wav)",
      ogg: "Small audio (.ogg)",
      mp3: "Small audio (.mp3)",
    };
    return section(
      "For the game",
      choiceField(
        "Written as",
        project.output,
        [["game", "What it reads"], ...FORMATS.map((f) => [f, names[f]] as const)],
        (output) => project.setOutput(output as SoundOutput),
        "Notes are played by the game's own sound engine; audio plays in any engine"
      ),
      ...(sets || project.set !== undefined
        ? [
            suggestField(
              "Set",
              project.set ?? "",
              sets ?? [],
              {
                placeholder: "The game's own",
                title:
                  "The sound set it belongs to: pick one, or type a new one's name. Empty: the game's own sound.",
              },
              (set) => this.host.setSet(set)
            ),
          ]
        : []),
      el("p", { className: "hint", textContent: gameReads ?? "No game is open." })
    );
  }
}

function waveIcon(steps: readonly number[] | null): HTMLCanvasElement {
  const canvas = el("canvas", { width: 48, height: 22 });
  const context = canvas.getContext("2d")!;
  context.strokeStyle = "#dbe6ff";
  context.lineWidth = 1.5;
  context.beginPath();
  const shown = steps ?? Array.from({ length: 32 }, (_, i) => 7.5 + 7 * Math.sin(i / 5));
  shown.forEach((level, i) => {
    context.lineTo(1 + (i / (shown.length - 1)) * 46, 20 - (level / 15) * 18);
  });
  context.stroke();
  return canvas;
}

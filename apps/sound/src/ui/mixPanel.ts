import { el } from "@gs2d/ui";
import {
  changeLane,
  copyLane,
  heardFor,
  LOUDEST,
  MOST_TIMES,
  removeLane,
  SPEEDS,
  TONE,
  type Lane,
  type Mix,
} from "../model/mix";
import type { SoundProject } from "../model/SoundProject";
import { button, numberField, section, textField } from "./fields";
import { soundColour } from "./picture";

export interface MixPanelHost {
  readonly project: SoundProject;
  readonly lane: number;
  /** The only lanes that are heard here; all of them when empty. */
  readonly soloLanes: ReadonlySet<number>;
  chooseLane(index: number): void;
  toggleSolo(index: number): void;
  /** Asks for files to add. */
  addFiles(): void;
  record(): void;
  laneRemoved(index: number): void;
  takeLaneApart(): void;
  editLane(): void;
  asRecording(): void;
}

/** Sliders go by the root of the level: ears tell quiet levels apart better than loud ones. */
const toSlider = (level: number) => Math.round(Math.sqrt(level / LOUDEST) * 200);
const fromSlider = (value: number) => (value / 200) ** 2 * LOUDEST;

/** The panel's sections for a mix. */
export function mixSections(host: MixPanelHost, mix: Mix): HTMLElement[] {
  const { project } = host;
  const { lanes } = mix;
  const change = (label: string, index: number, to: Partial<Lane>) =>
    project.editMix(label, changeLane(project.mix!, index, to));
  const slider = (
    label: string,
    index: number,
    [min, max, step]: readonly [number, number, number],
    value: number,
    to: (value: number) => Partial<Lane>,
    title: string
  ) => {
    const input = el("input", { type: "range", className: "level", title });
    [input.min, input.max, input.step] = [min, max, step].map(String);
    input.value = String(value);
    input.setAttribute("aria-label", label);
    input.addEventListener("input", () =>
      project.dragMix(changeLane(mix, index, to(input.valueAsNumber)))
    );
    input.addEventListener("change", () => project.endDrag(`Change ${label.toLowerCase()}`));
    return input;
  };
  const rows = lanes.map((lane, i) => {
    const { name } = lane;
    const pick = button("", `Work on ${name}`, () => host.chooseLane(i), "track-name");
    const colour = el("i", { className: "track-colour" });
    colour.style.background = soundColour(i);
    pick.append(colour, el("span", { textContent: name }));
    const toggle = (text: string, title: string, on: boolean, action: () => void) => {
      const made = button(text, title, action);
      made.setAttribute("aria-label", `${title}: ${name}`);
      made.setAttribute("aria-pressed", String(on));
      return made;
    };
    const row = el(
      "li",
      { className: "track" },
      pick,
      slider(
        `Level of ${name}`,
        i,
        [0, 200, 1],
        toSlider(lane.level),
        (v) => ({ level: fromSlider(v) }),
        `Level ${Math.round(lane.level * 100)}%`
      ),
      toggle("M", "Mute", lane.muted === true, () =>
        change("Mute a lane", i, { muted: !lane.muted })
      ),
      toggle("S", "Only this one", host.soloLanes.has(i), () => host.toggleSolo(i))
    );
    row.setAttribute("aria-current", String(i === host.lane));
    return row;
  });
  const asRecording = button(
    "As a recording…",
    "Blend it into one sound, to cut, clean or take apart",
    () => host.asRecording()
  );
  asRecording.disabled = !lanes.length;
  const list = section(
    `Lanes · ${lanes.length}`,
    el("ul", { className: "tracks" }, ...rows),
    ...(lanes.length
      ? []
      : [
          el("p", {
            className: "hint",
            textContent:
              "Add sounds: record one, drop files here, or press + beside one of the game's.",
          }),
        ]),
    el(
      "div",
      { className: "button-row" },
      button("+ Files…", "Add audio, notes or saved sounds, each in a lane", () => host.addFiles()),
      button("+ Record…", "Record another sound into a lane (R)", () => host.record()),
      asRecording
    )
  );
  const index = host.lane;
  const lane = lanes[index];
  if (!lane) return [list];
  const number = (
    label: string,
    value: number,
    options: Parameters<typeof numberField>[2],
    to: (value: number) => Partial<Lane>
  ) =>
    numberField(label, Number(value.toFixed(3)), options, (v) =>
      change("Change a lane", index, to(v))
    );
  const tone = (label: string, key: "low" | "middle" | "high", title: string) =>
    el(
      "label",
      { className: "field inline", title: `${title}; double-click for none` },
      el("span", { className: "label", textContent: `${label} ${signed(lane[key] ?? 0)} dB` }),
      reset(
        slider(label, index, [-TONE, TONE, 1], lane[key] ?? 0, (v) => ({ [key]: v }), title),
        () => change("Change the tone", index, { [key]: 0 })
      )
    );
  const apart = button("Take apart…", "Put the sounds heard in it into lanes of their own", () =>
    host.takeLaneApart()
  );
  apart.disabled = lane.end - lane.start > 60;
  return [
    list,
    section(
      "Lane",
      textField("Name", lane.name, (name) => change("Rename a lane", index, { name })),
      number("Starts at (s)", lane.at, { min: 0 }, (at) => ({ at })),
      number(
        "Times",
        lane.times ?? 1,
        { min: 1, max: MOST_TIMES, step: 1, title: "How often it is played in a row" },
        (times) => ({ times: Math.round(times) })
      ),
      number(
        "Speed",
        lane.speed ?? 1,
        { min: SPEEDS[0], max: SPEEDS[1], step: 0.05, title: "Faster is higher, too" },
        (speed) => ({ speed })
      ),
      number("Fade in (s)", lane.fadeIn ?? 0, { min: 0, max: heardFor(lane) }, (fadeIn) => ({
        fadeIn,
      })),
      number("Fade out (s)", lane.fadeOut ?? 0, { min: 0, max: heardFor(lane) }, (fadeOut) => ({
        fadeOut,
      })),
      el(
        "div",
        { className: "button-row" },
        button("Copy", "The same again, right after it (Ctrl+D)", () =>
          project.editMix("Copy a lane", copyLane(project.mix!, index))
        ),
        button("Remove", "Remove the lane (Delete)", () => {
          host.laneRemoved(index);
          project.editMix("Remove a lane", removeLane(project.mix!, index));
        }),
        apart,
        button("Edit…", "Go on with its sound alone, as a new one", () => host.editLane())
      )
    ),
    section(
      "Tone",
      el(
        "label",
        { className: "field inline", title: "Which ear hears it more; double-click for both" },
        el("span", { className: "label", textContent: sideName(lane.side ?? 0) }),
        reset(
          slider(
            "Side",
            index,
            [-100, 100, 5],
            Math.round((lane.side ?? 0) * 100),
            (v) => ({ side: v / 100 }),
            "Which ear hears it more"
          ),
          () => change("Change the side", index, { side: 0 })
        )
      ),
      tone("Low", "low", "Bass, below 220 Hz"),
      tone("Middle", "middle", "Around 1000 Hz"),
      tone("High", "high", "Treble, above 3500 Hz")
    ),
  ];
}

const signed = (value: number) => (value > 0 ? `+${value}` : String(value).replace("-", "−"));

const sideName = (side: number) =>
  side ? `${side < 0 ? "Left" : "Right"} ${Math.round(Math.abs(side) * 100)}%` : "Both ears";

function reset(input: HTMLInputElement, action: () => void): HTMLInputElement {
  input.addEventListener("dblclick", action);
  return input;
}

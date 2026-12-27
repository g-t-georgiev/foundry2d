import type { SoundAsset, SoundLoopAsset, SoundSequenceEvent } from "@gs2d/contracts";
import {
  addBend,
  addNotes,
  basisOf,
  changeNotes,
  durationOf,
  endOf,
  hzOf,
  kindOf,
  lengthOf,
  lfoPeriod,
  loudness,
  nameOf,
  note,
  noteAt,
  pitchAt,
  removeBend,
  semitoneOf,
  setBend,
  setLength,
  setStart,
  startOf,
  tracksOf,
  transpose,
  type NoteRef,
} from "../model/sound";
import type { SoundProject } from "../model/SoundProject";
import { colourOf, pitchRange, sirenLine } from "./picture";

export type TimelineTool = "select" | "draw" | "bend";

export interface TimelineHost {
  readonly project: SoundProject;
  readonly selection: readonly NoteRef[];
  /** The track new notes go to. */
  readonly track: number;
  readonly tool: TimelineTool;
  /** Whether pitches keep to the notes of a piano. */
  readonly snap: boolean;
  isSilent(track: number): boolean;
  select(notes: readonly NoteRef[]): void;
  /** Puts the playhead somewhere. */
  seek(seconds: number): void;
  /** Tells what the pointer is on. */
  describe(text: string): void;
}

const GUTTER = 44;
const RULER = 22;
const LEVELS = 84;
const PAD = 12;
/** How near the pointer must be, in pixels. */
const NEAR = 7;
const STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60];

type Hit = NoteRef & { part: "body" | "end" };

/** A drag that goes on: called with the pointer's place, and at its end. */
interface Drag {
  move(x: number, y: number, free: boolean): void;
  end(): void;
}

const same = (a: NoteRef, b: NoteRef) => a.track === b.track && a.note === b.note;
/** Levels are drawn by their root, so that quiet ones can be told apart. */
const heightOf = (level: number) => Math.sqrt(level);

/** The notes over time and pitch, with their levels below. */
export class Timeline {
  private from = 0;
  /** Pixels per second. */
  private scale = 100;
  private range = { low: 7, high: 9 };
  private drag: Drag | null = null;
  private frame = 0;
  private fitted = false;
  /** Where the playhead is, in seconds. */
  private head = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly host: TimelineHost
  ) {
    new ResizeObserver(() => {
      if (!this.fitted) this.fit();
      this.draw();
    }).observe(canvas);
    canvas.addEventListener("pointerdown", (ev) => this.down(ev));
    canvas.addEventListener("pointermove", (ev) => this.move(ev));
    canvas.addEventListener("pointerup", () => this.up());
    canvas.addEventListener("pointercancel", () => this.cancel());
    canvas.addEventListener("pointerleave", () => host.describe(""));
    canvas.addEventListener("dblclick", (ev) => this.doubleClick(ev));
    canvas.addEventListener("wheel", (ev) => this.wheel(ev), { passive: false });
  }

  // ------------------------------------------------------------------ places

  private get size() {
    return { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
  }
  /** Where the notes end and the levels begin. */
  private get floor(): number {
    return this.size.height - (this.isSiren ? 0 : LEVELS);
  }
  private get sound(): SoundAsset {
    return this.host.project.sound;
  }
  private get isSiren(): boolean {
    return kindOf(this.sound) === "siren";
  }

  readonly xOf = (seconds: number) => GUTTER + (seconds - this.from) * this.scale;
  private readonly timeAt = (x: number) => Math.max(0, this.from + (x - GUTTER) / this.scale);
  readonly yOf = (hz: number) => {
    const { low, high } = this.range;
    return this.floor - PAD - ((Math.log2(hz) - low) / (high - low)) * this.space;
  };
  private readonly hzAt = (y: number) => {
    const { low, high } = this.range;
    return 2 ** (low + ((this.floor - PAD - y) / this.space) * (high - low));
  };
  /** The height the pitches have. */
  private get space(): number {
    return Math.max(20, this.floor - RULER - 2 * PAD);
  }
  private readonly levelY = (level: number) =>
    this.size.height - 6 - heightOf(level) * (LEVELS - 26);
  private readonly levelAt = (y: number) =>
    loudness(Math.max(0, (this.size.height - 6 - y) / (LEVELS - 26)) ** 2);

  // ------------------------------------------------------------------ the view

  /** Shows the whole sound. */
  fit(): void {
    const { width } = this.size;
    if (width <= GUTTER) return;
    this.fitted = true;
    const length = this.isSiren
      ? lfoPeriod(this.sound as SoundLoopAsset) * 4
      : durationOf(this.sound);
    this.from = 0;
    this.scale = (width - GUTTER - 24) / Math.max(0.02, length);
    this.range = pitchRange(this.sound);
    this.draw();
  }

  zoom(by: number, x = GUTTER + (this.size.width - GUTTER) / 2): void {
    const at = this.from + (x - GUTTER) / this.scale;
    this.scale = Math.min(20_000, Math.max(4, this.scale * by));
    this.from = Math.max(0, at - (x - GUTTER) / this.scale);
    this.draw();
  }

  private wheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) this.zoom(Math.exp(-ev.deltaY / 400), ev.offsetX);
    else {
      this.from = Math.max(0, this.from + (ev.deltaX + ev.deltaY) / this.scale);
      this.draw();
    }
  }

  setHead(seconds: number): void {
    if (seconds === this.head) return;
    this.head = seconds;
    this.draw();
  }

  /** The sound changed: notes outside the picture make it larger. */
  update(): void {
    if (!this.drag) {
      const { low, high } = pitchRange(this.sound);
      if (low < this.range.low - 0.01 || high > this.range.high + 0.01) {
        this.range = {
          low: Math.min(low, this.range.low),
          high: Math.max(high, this.range.high),
        };
      }
    }
    this.draw();
  }

  // ------------------------------------------------------------------ the pointer

  private hit(x: number, y: number): Hit | null {
    if (y >= this.floor || y < RULER) return null;
    const basis = basisOf(this.sound);
    let best: (Hit & { far: number }) | null = null;
    const chosen = (ref: NoteRef) => this.host.selection.some((s) => same(s, ref));
    tracksOf(this.sound).forEach((track, t) =>
      track.events.forEach((event, n) => {
        const start = this.xOf(startOf(event, basis));
        const end = Math.max(start + 4, this.xOf(endOf(event, basis)));
        if (x < start - NEAR || x > end + NEAR) return;
        const at = Math.min(lengthOf(event), Math.max(0, (x - start) / this.scale));
        let far = Math.abs(this.yOf(pitchAt(event, at)) - y);
        if (far > NEAR + 2) return;
        if (chosen({ track: t, note: n })) far -= 3; // the chosen one is on top
        if (best && best.far <= far) return;
        // The end takes at most a third of a short note.
        const grip = Math.min(NEAR, (end - start) / 3);
        best = { track: t, note: n, part: x > end - grip ? "end" : "body", far };
      })
    );
    return best;
  }

  /** The bend's point under the pointer, on a note whose points are shown. */
  private pointAt(x: number, y: number): (NoteRef & { point: number }) | null {
    const basis = basisOf(this.sound);
    for (const ref of this.host.selection) {
      const event = noteAt(this.sound, ref);
      const point = event?.sweep.findIndex(
        ([at, hz]) =>
          Math.hypot(this.xOf(startOf(event, basis) + at) - x, this.yOf(hz) - y) <= NEAR + 1
      );
      if (point !== undefined && point >= 0) return { ...ref, point };
    }
    return null;
  }

  private snapped(hz: number, free: boolean): number {
    return this.host.snap && !free ? hzOf(semitoneOf(hz)) : hz;
  }

  private down(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    this.canvas.setPointerCapture(ev.pointerId);
    const { offsetX: x, offsetY: y } = ev;
    if (y < RULER || this.isSiren) {
      this.drag = {
        move: (to) => this.host.seek(this.timeAt(to)),
        end: () => undefined,
      };
      if (y < RULER) this.host.seek(this.timeAt(x));
      return;
    }
    if (y >= this.floor) return this.startLevel(x, y);
    if (this.host.tool === "draw") return this.startNote(x, y, ev.altKey);
    if (this.host.tool === "bend" && this.startBend(x, y)) return;
    const hit = this.hit(x, y);
    if (!hit) {
      if (!ev.shiftKey) this.host.select([]);
      return;
    }
    const chosen = this.host.selection.some((s) => same(s, hit));
    if (ev.shiftKey) {
      this.host.select(
        chosen
          ? this.host.selection.filter((s) => !same(s, hit))
          : [...this.host.selection, { track: hit.track, note: hit.note }]
      );
      return;
    }
    if (!chosen) this.host.select([{ track: hit.track, note: hit.note }]);
    if (hit.part === "end") this.startResize(hit, x);
    else this.startMove(hit, x, y);
  }

  /** Follows a change through `apply`, which gives the sound at a pointer's place. */
  private follow(label: string, apply: (x: number, y: number, free: boolean) => SoundAsset): void {
    const { project } = this.host;
    this.drag = {
      move: (x, y, free) => project.drag(apply(x, y, free)),
      end: () => project.endDrag(label),
    };
  }

  private startMove(hit: NoteRef, x: number, y: number): void {
    const { sound } = this;
    const { selection } = this.host;
    const basis = basisOf(sound);
    const grabbed = noteAt(sound, hit);
    const earliest = Math.min(...selection.map((s) => startOf(noteAt(sound, s), basis)));
    const hz = grabbed.sweep[0][1];
    this.follow("Move notes", (toX, toY, free) => {
      // A few pixels are no move, so that a click doesn't change anything.
      const far = Math.hypot(toX - x, toY - y) > 3;
      const by = far ? Math.max(-earliest, (toX - x) / this.scale) : 0;
      const wanted = hz * (this.hzAt(toY) / this.hzAt(y));
      const steps = Math.round(12 * Math.log2(wanted / hz));
      const ratio = !far ? 1 : this.host.snap && !free ? 2 ** (steps / 12) : wanted / hz;
      return changeNotes(sound, selection, (event) => {
        const moved = by === 0 ? event : setStart(event, startOf(event, basis) + by, basis);
        return ratio === 1 ? moved : transpose(moved, ratio);
      });
    });
  }

  private startResize(hit: NoteRef, x: number): void {
    const { sound } = this;
    const length = lengthOf(noteAt(sound, hit));
    this.follow("Change a note's length", (toX) =>
      Math.abs(toX - x) < 2
        ? sound
        : changeNotes(sound, [hit], (event) => setLength(event, length + (toX - x) / this.scale))
    );
  }

  private startNote(x: number, y: number, free: boolean): void {
    const { sound } = this;
    const { track } = this.host;
    const start = this.timeAt(x);
    const hz = this.snapped(this.hzAt(y), free);
    // A click alone makes a note that can be seen and heard.
    const least = Math.min(0.1, 40 / this.scale);
    const made = (toX: number) =>
      addNotes(sound, [
        { track, event: note(start, Math.max(least, this.timeAt(toX) - start), hz) },
      ]);
    this.host.select([]);
    this.follow("Draw a note", (toX) => made(toX).sound);
    this.drag!.move(x, y, free);
    this.host.select(made(x).added);
  }

  private startBend(x: number, y: number): boolean {
    const basis = basisOf(this.sound);
    let found = this.pointAt(x, y);
    let { sound } = this;
    if (!found) {
      const hit = this.hit(x, y);
      if (!hit) return false;
      const event = noteAt(sound, hit);
      const at = this.timeAt(x) - startOf(event, basis);
      const chosen = this.host.selection.some((s) => same(s, hit));
      // The first click shows a note's points; the next ones add to them.
      if (!chosen || at <= 0 || at >= lengthOf(event)) {
        this.host.select([{ track: hit.track, note: hit.note }]);
        return true;
      }
      const bent = addBend(event, at, pitchAt(event, at));
      sound = changeNotes(sound, [hit], () => bent.event);
      found = { track: hit.track, note: hit.note, point: bent.point };
    }
    const { point } = found;
    const start = startOf(noteAt(sound, found), basis);
    const added = sound !== this.sound;
    if (added) this.host.project.drag(sound);
    this.follow(added ? "Add a bend" : "Bend a note", (toX, toY, free) =>
      changeNotes(sound, [found], (event) =>
        setBend(event, point, this.timeAt(toX) - start, this.snapped(this.hzAt(toY), free))
      )
    );
    return true;
  }

  private startLevel(x: number, y: number): void {
    const { sound } = this;
    const basis = basisOf(sound);
    let best: { ref: NoteRef; far: number } | null = null;
    tracksOf(sound).forEach((track, t) =>
      track.events.forEach((event, n) => {
        const ref = { track: t, note: n };
        const chosen = this.host.selection.some((s) => same(s, ref));
        const top = this.levelY(event.level ?? track.level);
        const aside = Math.abs(this.xOf(startOf(event, basis)) - x);
        // Notes at the same time are told apart by their height.
        const far = aside + Math.abs(top - y) / 10 - (chosen ? 4 : 0);
        if (aside <= NEAR && (!best || far < best.far)) best = { ref, far };
      })
    );
    if (!best) return;
    const { ref } = best as { ref: NoteRef };
    if (!this.host.selection.some((s) => same(s, ref))) this.host.select([ref]);
    const { selection } = this.host;
    this.follow("Change a note's level", (_, toY) => {
      const level = this.levelAt(toY);
      return changeNotes(sound, selection, (event) => ({ ...event, level }));
    });
  }

  private move(ev: PointerEvent): void {
    const { offsetX: x, offsetY: y } = ev;
    if (this.drag) this.drag.move(x, y, ev.altKey);
    else {
      const hit = this.isSiren ? null : this.hit(x, y);
      const { tool } = this.host;
      this.canvas.style.cursor =
        y < RULER || this.isSiren
          ? "text"
          : y >= this.floor
            ? "ns-resize"
            : tool !== "select"
              ? "crosshair"
              : hit?.part === "end"
                ? "ew-resize"
                : hit
                  ? "move"
                  : "default";
    }
    const hz = this.hzAt(y);
    this.host.describe(
      x < GUTTER || y >= this.floor || y < RULER
        ? ""
        : `${this.timeAt(x).toFixed(3)} s · ${Math.round(hz)} Hz · ${nameOf(semitoneOf(hz))}`
    );
  }

  private up(): void {
    const { drag } = this;
    this.drag = null;
    drag?.end();
    this.update();
  }

  /** Takes back the drag that goes on; says whether there was one. */
  cancel(): boolean {
    if (!this.drag) return false;
    this.drag = null;
    this.host.project.endDrag(null);
    return true;
  }

  /** A double click takes a point out of a bend. */
  private doubleClick(ev: MouseEvent): void {
    if (this.host.tool !== "bend") return;
    const found = this.pointAt(ev.offsetX, ev.offsetY);
    if (!found) return;
    this.host.project.edit(
      "Remove a bend",
      changeNotes(this.sound, [found], (event) => removeBend(event, found.point))
    );
  }

  // ------------------------------------------------------------------ drawing

  /** Draws soon; several changes at once draw once. */
  draw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  private paint(): void {
    const { width, height } = this.size;
    if (!width || !height) return;
    const density = devicePixelRatio || 1;
    this.canvas.width = Math.round(width * density);
    this.canvas.height = Math.round(height * density);
    const context = this.canvas.getContext("2d")!;
    context.scale(density, density);
    context.font = '11px "Segoe UI", system-ui, sans-serif';
    this.paintGrid(context, width);
    context.save();
    context.beginPath();
    context.rect(GUTTER - 6, RULER, width, height);
    context.clip();
    context.lineCap = "round";
    context.lineJoin = "round";
    if (this.isSiren) this.paintSiren(context, width);
    else this.paintNotes(context);
    context.restore();
    const x = this.xOf(this.head);
    if (x >= GUTTER) {
      context.fillStyle = "#ff7b7b";
      context.fillRect(x - 0.75, 0, 1.5, height);
    }
  }

  private paintGrid(context: CanvasRenderingContext2D, width: number): void {
    const { height } = this.size;
    const { floor } = this;
    const muted = "#8a8a95";
    const line = (x: number, y: number, w: number, h: number, colour: string) => {
      context.fillStyle = colour;
      context.fillRect(x, y, w, h);
    };
    // Pitches: a line for every C, and for every note when there is room.
    const first = Math.ceil(69 + 12 * (this.range.low - Math.log2(440)));
    const last = Math.floor(69 + 12 * (this.range.high - Math.log2(440)));
    const room = this.space / Math.max(1, last - first);
    for (let semitone = first; semitone <= last; semitone++) {
      const isC = semitone % 12 === 0;
      if (!isC && room < 9) continue;
      const y = Math.round(this.yOf(hzOf(semitone)));
      line(GUTTER, y, width, 1, isC ? "#33333d" : "#19191f");
      if (!isC && room < 13) continue;
      context.fillStyle = isC ? "#c4c4cf" : "#6d6d78";
      context.fillText(nameOf(semitone), 10, y + 4);
    }
    const step = STEPS.find((s) => s * this.scale >= 56) ?? 60;
    const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
    const from = Math.ceil(this.from / step);
    for (let i = from; this.xOf(i * step) < width; i++) {
      const x = Math.round(this.xOf(i * step));
      line(x, RULER, 1, floor - RULER, "#1f1f26");
      context.fillStyle = muted;
      context.fillText(`${(i * step).toFixed(digits)} s`, x + 4, 15);
    }
    line(0, RULER, width, 1, "#2a2a32");
    // What comes after the end is not played.
    const end = this.isSiren ? Infinity : this.xOf(durationOf(this.sound));
    if (end < width) {
      line(Math.max(GUTTER, end), RULER + 1, width, height, "rgba(0, 0, 0, 0.35)");
      if (end >= GUTTER) line(Math.round(end), 0, 1, floor, "#55555f");
    }
    if (!this.isSiren) {
      line(0, floor, width, 1, "#2a2a32");
      context.fillStyle = muted;
      context.fillText("Level", 8, floor + 16);
    }
  }

  private paintNotes(context: CanvasRenderingContext2D): void {
    const basis = basisOf(this.sound);
    const { selection, tool } = this.host;
    const stroke = (event: SoundSequenceEvent, colour: string, size: number) => {
      const start = startOf(event, basis);
      context.strokeStyle = colour;
      context.lineWidth = size;
      context.beginPath();
      for (const [at, hz] of event.sweep) context.lineTo(this.xOf(start + at), this.yOf(hz));
      // A single pitch is a dot.
      if (event.sweep.length === 1)
        context.lineTo(this.xOf(start) + 0.1, this.yOf(event.sweep[0][1]));
      context.stroke();
    };
    tracksOf(this.sound).forEach((track, t) => {
      const alpha = this.host.isSilent(t) ? 0.25 : 1;
      context.globalAlpha = alpha;
      track.events.forEach((event, n) => {
        const chosen = selection.some((s) => same(s, { track: t, note: n }));
        if (chosen) stroke(event, "#ffffff", 10);
        stroke(event, colourOf(t), 6);
        const top = this.levelY(event.level ?? track.level);
        const x = this.xOf(startOf(event, basis));
        context.fillStyle = chosen ? "#ffffff" : colourOf(t);
        context.fillRect(x - 1, top, chosen ? 3 : 2, this.size.height - 6 - top);
        context.beginPath();
        context.arc(x, top, 3.5, 0, 7);
        context.fill();
      });
      context.globalAlpha = 1;
    });
    if (tool !== "bend") return;
    for (const ref of selection) {
      const event = noteAt(this.sound, ref);
      if (!event) continue;
      for (const [at, hz] of event.sweep) {
        context.beginPath();
        context.arc(this.xOf(startOf(event, basis) + at), this.yOf(hz), 5, 0, 7);
        context.fillStyle = "#ffffff";
        context.fill();
        context.lineWidth = 2;
        context.strokeStyle = colourOf(ref.track);
        context.stroke();
      }
    }
  }

  private paintSiren(context: CanvasRenderingContext2D, width: number): void {
    context.strokeStyle = colourOf(0);
    context.lineWidth = 4;
    context.beginPath();
    const until = this.timeAt(width) + 0.01;
    for (const [at, hz] of sirenLine(this.sound as SoundLoopAsset, until)) {
      context.lineTo(this.xOf(at), this.yOf(hz));
    }
    context.stroke();
  }
}

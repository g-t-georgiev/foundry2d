import { unlike, type Area, type Part, type Piece, type SoundMap } from "../analysis/apart";

/*
 * What of a recording belongs to which sound. The studio makes a first
 * guess; the user picks pieces and moves them to where their ear says.
 */

export interface PickedSound {
  id: number;
  name: string;
  /** Whether the user gave it its name. */
  named?: boolean;
  kind: Part["kind"];
  /** Whether it is used in the end. */
  keep: boolean;
  /** Stretches of time and pitch that are all its own. */
  areas: readonly Area[];
}

interface State {
  sounds: readonly PickedSound[];
  /** The sound of every piece, by its id; -1 for none. */
  of: readonly number[];
}

const NAMES: Readonly<Record<Part["kind"], string>> = {
  loop: "Underneath",
  tune: "Tune",
  hit: "Noise",
};
/** Notes less alike than this don't sound the same. */
const ALIKE = 0.3;

export class Picking {
  private state: State;
  private readonly before: State[] = [];
  private readonly after: State[] = [];
  chosen: ReadonlySet<number> = new Set();
  /** A chosen stretch that is taken whole, whatever is heard in it. */
  area: Area | null = null;
  private next = 0;

  constructor(readonly map: SoundMap) {
    this.state = this.guess(map);
  }

  get sounds(): readonly PickedSound[] {
    return this.state.sounds;
  }

  get canUndo(): boolean {
    return this.before.length > 0;
  }

  get canRedo(): boolean {
    return this.after.length > 0;
  }

  soundOf(piece: number): number {
    return this.state.of[piece];
  }

  sound(id: number): PickedSound | undefined {
    return this.sounds.find((s) => s.id === id);
  }

  piecesOf(id: number): number[] {
    return this.state.of.flatMap((s, i) => (s === id ? [i] : []));
  }

  private guess({ pieces, kinds }: SoundMap): State {
    const from = this.next;
    this.next += kinds.length;
    const counts = new Map<string, number>();
    return {
      sounds: kinds.map((kind, i) => {
        const count = (counts.get(kind) ?? 0) + 1;
        counts.set(kind, count);
        const alone = kinds.filter((k) => k === kind).length === 1;
        return {
          id: from + i,
          name: alone ? NAMES[kind] : `${NAMES[kind]} ${count}`,
          kind,
          keep: true,
          areas: [],
        };
      }),
      of: pieces.map((p) => (p.sound < 0 ? -1 : from + p.sound)),
    };
  }

  /** Guesses anew; the pieces are the same, only what belongs together differs. */
  regroup(map: SoundMap): void {
    this.commit(this.guess(map));
  }

  private commit(state: State): void {
    this.before.push(this.state);
    this.after.length = 0;
    this.state = state;
  }

  undo(): void {
    this.go(this.before, this.after);
  }

  redo(): void {
    this.go(this.after, this.before);
  }

  private go(from: State[], to: State[]): void {
    const state = from.pop();
    if (!state) return;
    to.push(this.state);
    this.state = state;
  }

  // ------------------------------------------------------------------ choosing

  choose(pieces: Iterable<number>, add = false): void {
    if (!add) this.area = null;
    const now = [...pieces];
    // Added again, they are let go.
    if (add && now.length && now.every((i) => this.chosen.has(i))) {
      this.chosen = new Set([...this.chosen].filter((i) => !now.includes(i)));
    } else this.chosen = new Set(add ? [...this.chosen, ...now] : now);
  }

  chooseArea(area: Area): void {
    this.chosen = new Set();
    this.area = area;
  }

  /** Every piece of the note a piece is of. */
  noteOf(piece: number): number[] {
    const { note } = this.map.pieces[piece];
    return this.map.pieces.flatMap((p, i) => (p.note === note ? [i] : []));
  }

  /** The pieces that are heard mostly inside an area. */
  inside({ from, to, low, high }: Area): number[] {
    return this.map.pieces.flatMap((piece, i) => {
      const time = Math.min(to, piece.to) - Math.max(from, piece.from);
      const middle = middleOf(piece);
      return time >= (piece.to - piece.from) / 2 && middle >= low && middle <= high ? [i] : [];
    });
  }

  /** Adds every note that sounds like one of the chosen. */
  chooseAlike(): void {
    const { pieces, notes } = this.map;
    const voices = new Set([...this.chosen].map((i) => pieces[i].note));
    const alike = notes.map((voice) => [...voices].some((n) => unlike(notes[n], voice) < ALIKE));
    this.chosen = new Set(pieces.flatMap((p, i) => (alike[p.note] ? [i] : [])));
  }

  // ------------------------------------------------------------------ belonging

  /** Gives what is chosen to a sound, a new one, or to none; says which one has it now. */
  give(to: number | "new" | "none"): number {
    const { chosen, area } = this;
    if (!chosen.size && !area) return -1;
    let { sounds } = this.state;
    let id = -1;
    if (to === "new") {
      id = this.next++;
      let number = sounds.length + 1;
      while (sounds.some((s) => s.name === `Sound ${number}`)) number++;
      const kind = [...chosen].some((i) => this.map.pieces[i].tone) || !chosen.size;
      const made: PickedSound = {
        id,
        name: `Sound ${number}`,
        kind: kind ? "tune" : "hit",
        keep: true,
        areas: [],
      };
      sounds = [...sounds, made];
    } else if (to !== "none") id = to;
    if (area) {
      // It is one sound's alone.
      sounds = sounds.map((s) => ({
        ...s,
        areas: [...s.areas.filter((a) => !sameArea(a, area)), ...(s.id === id ? [area] : [])],
      }));
    }
    const of = this.state.of.map((s, i) => (chosen.has(i) ? id : s));
    this.commit({ sounds: this.used(sounds, of, id), of });
    return id;
  }

  /** Makes one sound of two. */
  join(from: number, into: number): void {
    const gone = this.sound(from);
    if (!gone || from === into) return;
    this.commit({
      sounds: this.sounds
        .filter((s) => s.id !== from)
        .map((s) => (s.id === into ? { ...s, areas: [...s.areas, ...gone.areas] } : s)),
      of: this.state.of.map((s) => (s === from ? into : s)),
    });
  }

  change(id: number, change: Partial<Pick<PickedSound, "name" | "keep">>): void {
    this.commit({
      ...this.state,
      sounds: this.sounds.map((s) =>
        s.id === id ? { ...s, ...change, ...(change.name ? { named: true } : {}) } : s
      ),
    });
  }

  /** A sound that lost all it had is gone. */
  private used(sounds: readonly PickedSound[], of: readonly number[], keep: number) {
    const has = new Set(of);
    return sounds.filter((s) => s.id === keep || has.has(s.id) || s.areas.length);
  }
}

const sameArea = (a: Area, b: Area) =>
  a.from === b.from && a.to === b.to && a.low === b.low && a.high === b.high;

/** The pitch a piece is mostly heard at. */
export function middleOf({ tone, low, high }: Piece): number {
  return tone ? tone.hz[tone.hz.length >> 1] : Math.sqrt(low * high);
}

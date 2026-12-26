import { blendPixel, isBlendMode, mul } from "./asepriteBlend";

/**
 * Reads Aseprite's drawings (`.aseprite`, `.ase`), from its published file
 * description (docs/ase-file-specs.md in its repository). Each frame is
 * flattened as Aseprite shows it (`readAseprite`), or comes layer by layer
 * for editing (`readAsepriteLayers`; `writeAseprite` is its inverse).
 */

/** The file can't be read; the message is safe to show. */
export class AsepriteError extends Error {}

export interface AsepriteFrame {
  /** Straight RGBA, the canvas' size. */
  data: Uint8ClampedArray;
  /** Milliseconds. */
  duration: number;
}

export interface AsepriteTag {
  name: string;
  /** First and last frame, from 0. */
  from: number;
  to: number;
}

export interface AsepriteDrawing {
  width: number;
  height: number;
  frames: AsepriteFrame[];
  tags: AsepriteTag[];
}

/** A tag with all the file says about it. */
export interface AsepriteLayersTag extends AsepriteTag {
  /** 0 forward, 1 backward, 2 there and back, 3 there and back from the end. */
  direction: number;
  /** How often it plays; 0 is without end. */
  repeat: number;
  /** RGB. */
  color: [number, number, number];
}

/** A drawing for editing: plain layers that every frame has. */
export interface AsepriteLayers {
  width: number;
  height: number;
  /** Bottom to top. */
  layers: {
    name: string;
    visible: boolean;
    locked: boolean;
    /** 0 to 255. */
    opacity: number;
  }[];
  frames: {
    /** Milliseconds. */
    duration: number;
    /** Straight RGBA of the canvas' size per layer; `null` where there is nothing. */
    cels: (Uint8ClampedArray | null)[];
  }[];
  tags: AsepriteLayersTag[];
  /** RGBA. */
  palette: (readonly number[])[];
  /** Aseprite's own grid: x, y, width, height. */
  grid: [number, number, number, number];
}

/** All frames together; past this the browser would run out of memory. */
const MAX_PIXELS = 1 << 26;

interface Layer {
  visible: boolean;
  locked: boolean;
  background: boolean;
  reference: boolean;
  kind: "image" | "group" | "tilemap";
  name: string;
  blend: number;
  opacity: number;
  parent: Layer | null;
  /** Of a tilemap layer. */
  tileset: number;
}

interface Tileset {
  width: number;
  height: number;
  count: number;
  /** Tile after tile, in the drawing's colour mode; `null` when they are in another file. */
  pixels: Uint8Array | null;
  /** Tile 0 means nothing is there (every version since 1.3's betas). */
  emptyFirst: boolean;
}

/** What reading a cel needs besides its bytes. */
interface CelContext {
  /** The frames read so far. */
  cels: readonly Map<Layer, Cel>[];
  tilesets: ReadonlyMap<number, Tileset>;
  bytesPerPixel: number;
  /** The index that means nothing is there, in indexed drawings. */
  transparent: number;
}

interface Cel {
  x: number;
  y: number;
  opacity: number;
  z: number;
  /** Another frame's, shown here too. */
  linked?: boolean;
  width: number;
  height: number;
  /** In the drawing's colour mode. */
  pixels: Uint8Array;
}

type Palette = readonly (readonly number[])[];

class Reader {
  at = 0;
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private step(size: number): number {
    const { at } = this;
    this.at += size;
    return at;
  }

  byte = () => this.view.getUint8(this.step(1));
  word = () => this.view.getUint16(this.step(2), true);
  short = () => this.view.getInt16(this.step(2), true);
  dword = () => this.view.getUint32(this.step(4), true);
  skip = (size: number) => void this.step(size);

  take(size: number): Uint8Array {
    const from = this.step(size);
    if (size < 0 || this.at > this.bytes.length) throw new RangeError();
    return this.bytes.subarray(from, this.at);
  }

  text = () => new TextDecoder().decode(this.take(this.word()));
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads a drawing. Throws an `AsepriteError` that says what is wrong. */
export async function readAseprite(bytes: Uint8Array): Promise<AsepriteDrawing> {
  try {
    return await read(bytes);
  } catch (error) {
    if (error instanceof AsepriteError) throw error;
    throw new AsepriteError("The drawing is damaged or only partly saved.", { cause: error });
  }
}

/** A file as it is, before it is flattened or taken apart. */
interface Parsed {
  width: number;
  height: number;
  depth: number;
  transparent: number;
  /** Groups are drawn on their own first, then with their opacity and blend mode. */
  groupsFirst: boolean;
  layers: Layer[];
  frames: { duration: number; cels: Map<Layer, Cel>; palette: Palette }[];
  tags: AsepriteLayersTag[];
  grid: [number, number, number, number];
  /** What `readAsepriteLayers` leaves out, as far as the chunks tell. */
  extras: Set<string>;
}

async function read(bytes: Uint8Array): Promise<AsepriteDrawing> {
  const file = await parse(bytes);
  return {
    width: file.width,
    height: file.height,
    frames: file.frames.map(({ duration, cels, palette }) => ({
      data: flatten(file.layers, cels, { ...file, palette }, file.groupsFirst),
      duration,
    })),
    tags: file.tags.map(({ name, from, to }) => ({ name, from, to })),
  };
}

async function parse(bytes: Uint8Array): Promise<Parsed> {
  const file = new Reader(bytes);
  if (bytes.length < 128) throw new AsepriteError("Not an Aseprite drawing.");
  const size = file.dword();
  if (file.word() !== 0xa5e0) throw new AsepriteError("Not an Aseprite drawing.");
  if (size > bytes.length) throw new RangeError(); // still being written
  const frameCount = file.word();
  const width = file.word();
  const height = file.word();
  const depth = file.word();
  const flags = file.dword();
  file.at = 28;
  const transparent = file.byte();
  file.skip(5);
  const ratio = [file.byte(), file.byte()];
  const grid: Parsed["grid"] = [file.short(), file.short(), file.word(), file.word()];
  if (!width || !height || !frameCount || ![8, 16, 32].includes(depth)) throw new RangeError();
  if (width * height * frameCount > MAX_PIXELS) {
    throw new AsepriteError(`The drawing is too big: ${frameCount} frames of ${width}×${height}.`);
  }

  const extras = new Set<string>();
  if (ratio[0] && ratio[1] && ratio[0] !== ratio[1]) extras.add(LOST.ratio);
  const layers: Layer[] = [];
  const parents: Layer[] = [];
  const tags: AsepriteLayersTag[] = [];
  const cels: Map<Layer, Cel>[] = [];
  const tilesets = new Map<number, Tileset>();
  const bytesPerPixel = depth / 8;
  const context: CelContext = { cels, tilesets, bytesPerPixel, transparent };
  const frames: Parsed["frames"] = [];
  let palette: Palette = [];
  /** The tags whose user data (their colour, since 1.3) comes next. */
  let untold: AsepriteLayersTag[] = [];

  file.at = 128;
  for (let f = 0; f < frameCount; f++) {
    const start = file.at;
    const frameEnd = start + file.dword();
    if (file.word() !== 0xf1fa) throw new RangeError();
    const oldCount = file.word();
    const duration = file.word();
    file.skip(2);
    const chunks = file.dword() || oldCount;
    const frameCels = new Map<Layer, Cel>();
    cels.push(frameCels);
    let oldPalette: Palette | null = null;
    let newPalette = false;
    for (let c = 0; c < chunks; c++) {
      const chunkStart = file.at;
      const end = chunkStart + file.dword();
      if (end < chunkStart + 6 || end > bytes.length) throw new RangeError();
      const type = file.word();
      if (type !== 0x2020) untold = [];
      switch (type) {
        case 0x2004:
          readLayer(file, layers, parents, flags);
          break;
        case 0x2005: {
          const layer = layers[file.word()];
          if (!layer) throw new RangeError();
          const cel = await readCel(file, end, layer, context);
          if (cel) frameCels.set(layer, cel);
          break;
        }
        case 0x2006:
          if (file.dword() & 1) extras.add(LOST.bounds);
          break;
        case 0x2007: {
          const profile = file.word();
          // An ICC profile, or a gamma of its own.
          if (profile === 2 || file.word() & 1) extras.add(LOST.profile);
          break;
        }
        case 0x2008:
          if (file.dword() > 0) extras.add(LOST.files);
          break;
        case 0x2018:
          for (let n = file.word(), i = (file.skip(8), 0); i < n; i++) {
            const from = file.word();
            const to = Math.min(file.word(), frameCount - 1);
            const direction = file.byte();
            const repeat = file.word();
            file.skip(6);
            const color: AsepriteLayersTag["color"] = [file.byte(), file.byte(), file.byte()];
            file.skip(1);
            tags.push({ name: file.text(), from, to, direction, repeat, color });
          }
          untold = [...tags];
          break;
        case 0x2020: {
          const tag = untold.shift();
          const has = file.dword();
          if (has & 5 || (has & 2 && !tag)) extras.add(LOST.notes);
          if (has & 1) file.text();
          if (has & 2 && tag) tag.color = [file.byte(), file.byte(), file.byte()];
          break;
        }
        case 0x2022:
          extras.add(LOST.slices);
          break;
        case 0x2023: {
          const id = file.dword();
          tilesets.set(id, await readTileset(file, bytesPerPixel));
          extras.add(LOST.tilemaps);
          break;
        }
        case 0x2019: {
          const { colors, named } = readPalette(file, palette);
          palette = colors;
          newPalette = true;
          if (named) extras.add(LOST.colorNames);
          break;
        }
        case 0x0004:
          oldPalette = readOldPalette(file, palette, 1);
          break;
        case 0x0011:
          oldPalette ??= readOldPalette(file, palette, 255 / 63);
          break;
        case 0x2016:
        case 0x2017:
          break; // written by no version that is still around
        default:
          extras.add(LOST.unknown);
      }
      file.at = end;
    }
    if (oldPalette && !newPalette) palette = oldPalette;
    file.at = Math.max(file.at, frameEnd);
    frames.push({ duration, cels: frameCels, palette });
  }
  return {
    width,
    height,
    depth,
    transparent,
    groupsFirst: (flags & 2) !== 0,
    layers,
    frames,
    tags,
    grid,
    extras,
  };
}

function readLayer(file: Reader, layers: Layer[], parents: Layer[], flags: number): void {
  const bits = file.word();
  const type = file.word();
  const level = file.word();
  file.skip(4);
  const blend = file.word();
  const opacity = file.byte();
  file.skip(3);
  const kind = type === 0 ? "image" : type === 1 ? "group" : "tilemap";
  // Older files don't keep the opacity of layers, and most don't keep the groups'.
  const counts = kind === "group" ? (flags & 2) !== 0 : (flags & 1) !== 0;
  const layer: Layer = {
    visible: (bits & 1) !== 0,
    locked: (bits & 2) === 0,
    background: (bits & 8) !== 0,
    reference: (bits & 64) !== 0,
    kind,
    name: file.text(),
    blend: kind === "group" && !counts ? 0 : blend,
    opacity: counts ? opacity : 255,
    parent: level > 0 ? (parents[level - 1] ?? null) : null,
    tileset: kind === "tilemap" ? file.dword() : -1,
  };
  if (!isBlendMode(layer.blend)) {
    throw new AsepriteError(`The layer "${layer.name}" has a blend mode this reader doesn't know.`);
  }
  parents.length = level;
  parents[level] = layer;
  layers.push(layer);
}

async function readCel(
  file: Reader,
  end: number,
  layer: Layer,
  context: CelContext
): Promise<Cel | null> {
  const x = file.short();
  const y = file.short();
  const opacity = file.byte();
  const type = file.word();
  const z = file.short();
  file.skip(5);
  if (type === 1) {
    // A linked cel is the other frame's, with its own place in the order.
    const source = context.cels[file.word()]?.get(layer);
    return source ? { ...source, z, linked: true } : null;
  }
  if (type !== 0 && type !== 2 && type !== 3)
    throw new AsepriteError(`Unknown kind of cel (${type}).`);
  const width = file.word();
  const height = file.word();
  if (type === 3) {
    const tiles = await readTiles(file, end, layer, width, height, context);
    return tiles && { x, y, opacity, z, ...tiles };
  }
  const raw = file.take(end - file.at);
  const pixels = type === 2 ? await inflate(raw) : raw;
  if (pixels.length < width * height * context.bytesPerPixel) throw new RangeError();
  return { x, y, opacity, z, width, height, pixels };
}

async function readTileset(file: Reader, bytesPerPixel: number): Promise<Tileset> {
  const flags = file.dword();
  const count = file.dword();
  const width = file.word();
  const height = file.word();
  file.skip(16);
  file.text();
  if (flags & 1) file.skip(8);
  const tileset = { width, height, count, emptyFirst: (flags & 4) !== 0 };
  if (!(flags & 2)) return { ...tileset, pixels: null };
  const pixels = await inflate(file.take(file.dword()));
  if (pixels.length < width * height * count * bytesPerPixel) throw new RangeError();
  return { ...tileset, pixels };
}

/** A tilemap's cel drawn out: its tiles, turned as the map says, as one image. */
async function readTiles(
  file: Reader,
  end: number,
  layer: Layer,
  columns: number,
  rows: number,
  { tilesets, bytesPerPixel, transparent }: CelContext
): Promise<Pick<Cel, "width" | "height" | "pixels"> | null> {
  if (file.word() !== 32) throw new RangeError();
  const [idMask, flipX, flipY, turn] = [file.dword(), file.dword(), file.dword(), file.dword()];
  file.skip(10);
  const map = await inflate(file.take(end - file.at));
  if (map.length < columns * rows * 4) throw new RangeError();
  const cells = new DataView(map.buffer, map.byteOffset, map.byteLength);
  const tileset = tilesets.get(layer.tileset);
  if (!tileset) throw new RangeError();
  if (!tileset.pixels) {
    if (!isShown(layer)) return null;
    throw new AsepriteError(
      `The tiles of the layer "${layer.name}" are in another file, which can't be read from here.`
    );
  }
  const { width: tw, height: th, count, pixels: tiles } = tileset;
  const width = columns * tw;
  const height = rows * th;
  if (width * height > MAX_PIXELS) throw new RangeError();
  const pixels = new Uint8Array(width * height * bytesPerPixel);
  if (bytesPerPixel === 1) pixels.fill(transparent);
  for (let cell = 0; cell < columns * rows; cell++) {
    const tile = cells.getUint32(cell * 4, true);
    const id = (tile & idMask) >>> 0;
    if (id >= count || (id === 0 && tileset.emptyFirst)) continue;
    const left = (cell % columns) * tw;
    const top = Math.floor(cell / columns) * th;
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        let u = tile & flipX ? tw - 1 - x : x;
        let v = tile & flipY ? th - 1 - y : y;
        if (tile & turn) [u, v] = [v, u];
        if (u >= tw || v >= th) continue; // a turned tile that isn't square
        const from = ((id * th + v) * tw + u) * bytesPerPixel;
        const to = ((top + y) * width + left + x) * bytesPerPixel;
        for (let b = 0; b < bytesPerPixel; b++) pixels[to + b] = tiles[from + b];
      }
    }
  }
  return { width, height, pixels };
}

function readPalette(file: Reader, before: Palette): { colors: Palette; named: boolean } {
  const size = file.dword();
  const first = file.dword();
  const last = file.dword();
  file.skip(8);
  if (size > 65536 || last >= size) throw new RangeError();
  const palette = Array.from({ length: size }, (_, i) => before[i] ?? [0, 0, 0, 255]);
  let anyNamed = false;
  for (let i = first; i <= last; i++) {
    const named = (file.word() & 1) !== 0;
    palette[i] = [file.byte(), file.byte(), file.byte(), file.byte()];
    if (named) anyNamed = file.text() !== "" || anyNamed;
  }
  return { colors: palette, named: anyNamed };
}

function readOldPalette(file: Reader, before: Palette, scale: number): Palette {
  const palette = [...before];
  let at = 0;
  for (let packets = file.word(); packets > 0; packets--) {
    at += file.byte();
    const count = file.byte() || 256;
    const value = () => Math.round(file.byte() * scale);
    for (let i = 0; i < count; i++) palette[at++] = [value(), value(), value(), 255];
  }
  return palette;
}

/** Whether a layer is drawn: it and every group around it are visible. */
function isShown(layer: Layer): boolean {
  for (let l: Layer | null = layer; l; l = l.parent) if (!l.visible) return false;
  return !layer.reference;
}

interface Canvas {
  width: number;
  height: number;
  depth: number;
  palette: Palette;
  transparent: number;
}

function flatten(
  layers: readonly Layer[],
  cels: ReadonlyMap<Layer, Cel>,
  canvas: Canvas,
  /** Groups are drawn on their own first, then with their opacity and blend mode. */
  groupsFirst: boolean
): Uint8ClampedArray {
  const drawGroup = (parent: Layer | null): Uint8ClampedArray => {
    const out = new Uint8ClampedArray(canvas.width * canvas.height * 4);
    // On their own, a group's layers are ordered among themselves; otherwise all together.
    const items = (groupsFirst ? layers.filter((l) => l.parent === parent) : layers)
      .map((layer, index) => ({ layer, index, z: cels.get(layer)?.z ?? 0 }))
      .filter(({ layer }) => isShown(layer) && (groupsFirst || layer.kind !== "group"))
      // Aseprite's rule: the layer's place plus the cel's z-index; of two alike, the lower z-index first.
      .sort((a, b) => a.index + a.z - (b.index + b.z) || a.z - b.z);
    for (const { layer } of items) {
      if (layer.kind === "group") {
        const group = drawGroup(layer);
        const gray = canvas.depth === 16;
        for (let at = 0; at < out.length; at += 4) {
          if (group[at + 3] === 0) continue;
          const pixel = [group[at], group[at + 1], group[at + 2], group[at + 3]];
          blendPixel(out, at, pixel, layer.opacity, layer.blend, !gray);
        }
      } else {
        const cel = cels.get(layer);
        if (cel) drawCel(out, layer, cel, canvas);
      }
    }
    return out;
  };
  return drawGroup(null);
}

function drawCel(out: Uint8ClampedArray, layer: Layer, cel: Cel, canvas: Canvas): void {
  const { depth } = canvas;
  const opacity = mul(cel.opacity, layer.opacity);
  const pixel = pixelsOf(cel, layer, canvas);
  const left = Math.max(0, cel.x);
  const right = Math.min(canvas.width, cel.x + cel.width);
  const bottom = Math.min(canvas.height, cel.y + cel.height);
  for (let y = Math.max(0, cel.y); y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const front = pixel((y - cel.y) * cel.width + x - cel.x);
      if (!front || front[3] === 0) continue;
      blendPixel(out, (y * canvas.width + x) * 4, front, opacity, layer.blend, depth !== 16);
    }
  }
}

/** A cel's pixels as RGBA, by their place in it; `null` where there is nothing. */
function pixelsOf({ pixels }: Cel, layer: Layer, canvas: Canvas) {
  const { depth, palette } = canvas;
  return (i: number): readonly number[] | null => {
    if (depth === 32) return pixels.subarray(i * 4, i * 4 + 4) as unknown as number[];
    if (depth === 16) {
      const v = pixels[i * 2];
      return [v, v, v, pixels[i * 2 + 1]];
    }
    const index = pixels[i];
    // The transparent index is a colour like the others on the background.
    if (index === canvas.transparent && !layer.background) return null;
    return palette[index] ?? null;
  };
}

// ------------------------------------------------------------------ layer by layer

/** What `readAsepriteLayers` can't give, as text for a list. */
const LOST = {
  groups: "Layer groups (their layers stay)",
  blend: "Blend modes (drawn as Normal)",
  tilemaps: "Tilemap layers and tilesets (become plain layers)",
  slices: "Slices",
  reference: "Reference layers (left out)",
  background: "The background layer (becomes a plain layer)",
  linked: "Links between cels (every frame gets its own copy)",
  celOpacity: "The opacity of single cels (drawn into the pixels)",
  order: "The order of single cels (z-index)",
  outside: "Pixels outside the canvas",
  indexed: "Indexed colours (saved as RGB)",
  gray: "Grayscale (saved as RGB)",
  notes: "Notes, colours and properties given to layers, cels or tags",
  palettes: "Palettes that change between frames",
  colorNames: "Names of palette colours",
  ratio: "Pixels that aren't square",
  bounds: "Cels placed between pixels",
  profile: "A colour profile of its own",
  files: "Links to other files",
  unknown: "Something this version doesn't know",
} as const;

/**
 * Reads a drawing for editing: plain layers shared by all frames. `lost`
 * names what it has beyond that, so writing it back wouldn't be the same
 * drawing; it is empty when nothing gets lost.
 */
export async function readAsepriteLayers(
  bytes: Uint8Array
): Promise<{ drawing: AsepriteLayers; lost: string[] }> {
  let file: Parsed;
  try {
    file = await parse(bytes);
  } catch (error) {
    if (error instanceof AsepriteError) throw error;
    throw new AsepriteError("The drawing is damaged or only partly saved.", { cause: error });
  }
  const { width, height, depth } = file;
  const lost = new Set(file.extras);
  if (depth === 8) lost.add(LOST.indexed);
  if (depth === 16) lost.add(LOST.gray);
  for (const layer of file.layers) {
    if (layer.kind === "group") lost.add(LOST.groups);
    if (layer.kind === "tilemap") lost.add(LOST.tilemaps);
    if (layer.reference) lost.add(LOST.reference);
    if (layer.background) lost.add(LOST.background);
    if (layer.blend !== 0) lost.add(LOST.blend);
  }
  const plain = file.layers.filter((l) => l.kind !== "group" && !l.reference);
  if (width * height * file.frames.length * plain.length > MAX_PIXELS) {
    throw new AsepriteError(
      `The drawing is too big: ${file.frames.length} frames of ${width}×${height} with ${plain.length} layers.`
    );
  }
  const same = (a: Palette, b: Palette) =>
    a === b || (a.length === b.length && a.every((c, i) => c.join() === b[i].join()));
  const palette = file.frames[0].palette;
  if (file.frames.some((f) => !same(f.palette, palette))) lost.add(LOST.palettes);

  const frames = file.frames.map((frame) => ({
    duration: frame.duration,
    cels: plain.map((layer) => {
      const cel = frame.cels.get(layer);
      if (!cel) return null;
      if (cel.linked) lost.add(LOST.linked);
      if (cel.opacity !== 255) lost.add(LOST.celOpacity);
      if (cel.z !== 0) lost.add(LOST.order);
      const { data, outside } = placeCel(cel, layer, { ...file, palette: frame.palette });
      if (outside) lost.add(LOST.outside);
      return data;
    }),
  }));
  const layers = plain.map((layer) => {
    let { visible, locked, opacity } = layer;
    for (let l = layer.parent; l; l = l.parent) {
      visible &&= l.visible;
      locked ||= l.locked;
      opacity = mul(opacity, l.opacity);
    }
    return { name: layer.name, visible, locked, opacity };
  });
  if (layers.length === 0) {
    layers.push({ name: "Layer 1", visible: true, locked: false, opacity: 255 });
    for (const frame of frames) frame.cels.push(null);
  }
  const { tags, grid } = file;
  return {
    drawing: { width, height, layers, frames, tags, palette: [...palette], grid },
    lost: Object.values(LOST).filter((text) => lost.has(text)),
  };
}

/** A cel on a canvas of its own, and whether something of it is outside. */
function placeCel(cel: Cel, layer: Layer, canvas: Canvas) {
  const data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
  const pixel = pixelsOf(cel, layer, canvas);
  let outside = false;
  for (let i = 0; i < cel.width * cel.height; i++) {
    const color = pixel(i);
    if (!color) continue;
    const x = cel.x + (i % cel.width);
    const y = cel.y + Math.floor(i / cel.width);
    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) {
      outside ||= color[3] > 0;
      continue;
    }
    const at = (y * canvas.width + x) * 4;
    for (let c = 0; c < 3; c++) data[at + c] = color[c];
    data[at + 3] = cel.opacity === 255 ? color[3] : mul(color[3], cel.opacity);
  }
  return { data, outside };
}

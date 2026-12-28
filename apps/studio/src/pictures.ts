import { assetPlace, levelsFromLdtk, type GameManifest } from "@gs2d/contracts";
import { dataUrlToBytes } from "@gs2d/core";
import { placePath, type DirectoryHandleLike, type FileHandleLike } from "@gs2d/workspace";
import { isDrawingPath, readDrawing } from "../../packer/src/io/drawings";
import { fromSoundFile } from "../../sound/src/io/soundFile";
import { decodeAudio, mixed } from "../../sound/src/audio/audioFile";
import { drawMix, drawPicture, drawRecording } from "../../sound/src/ui/picture";

/*
 * What the work files look like, for the hub's lists and details: a
 * drawing's frames and clips, an LDtk project's first level, the sheet
 * a pack writes, and a sound's notes or recording. Files that can't be read have no picture.
 */

export type Canvas = HTMLCanvasElement;

export interface ClipFrame {
  image: Canvas;
  /** Milliseconds. */
  duration: number;
}

export interface Clip {
  /** The tag's name; empty for a drawing without tags. */
  name: string;
  frames: ClipFrame[];
}

/** A level of an LDtk project, its size in cells. */
export interface LevelFacts {
  name: string;
  width: number;
  height: number;
}

export type FileKind = "drawing" | "level" | "pack" | "sound" | "other";

export function kindOf(path: string): FileKind {
  if (isDrawingPath(path) || /\.(gs2d|f2d)(sprite|\.json)$/i.test(path)) return "drawing";
  if (/\.ldtk$/i.test(path) || /\.(gs2d|f2d)level(\.json)?$/i.test(path)) return "level";
  if (/\.gs2dsound$/i.test(path)) return "sound";
  return /\.(gs2d|f2d)pack$/i.test(path) ? "pack" : "other";
}

/** The longest side a kept picture has; larger ones are drawn smaller. */
const LONGEST = 512;

function canvas(width: number, height: number): [Canvas, CanvasRenderingContext2D] {
  const made = document.createElement("canvas");
  made.width = Math.max(1, Math.round(width));
  made.height = Math.max(1, Math.round(height));
  const context = made.getContext("2d")!;
  context.imageSmoothingEnabled = false;
  return [made, context];
}

function shrunk(image: CanvasImageSource, width: number, height: number): Canvas {
  const scale = Math.min(1, LONGEST / Math.max(width, height));
  const [made, context] = canvas(width * scale, height * scale);
  context.drawImage(image, 0, 0, made.width, made.height);
  return made;
}

function frameImage(data: Uint8ClampedArray, width: number, height: number): Canvas {
  const [made, context] = canvas(width, height);
  context.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  return width > LONGEST || height > LONGEST ? shrunk(made, width, height) : made;
}

/** A file inside a folder, from its path there. */
async function fileAt(dir: DirectoryHandleLike, path: string): Promise<File> {
  const parts = path.split("/");
  const name = parts.pop()!;
  let folder = dir;
  for (const part of parts) folder = await folder.getDirectoryHandle(part);
  return (await folder.getFileHandle(name)).getFile();
}

/** "a/b/c.ldtk" and "../x.png" give "a/x.png"; `null` when it leads outside the game. */
export function besidePath(path: string, relative: string): string | null {
  const parts = path.split("/").slice(0, -1);
  for (const part of relative.split(/[\\/]/)) {
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

async function imageOf(file: Blob): Promise<Canvas> {
  const bitmap = await createImageBitmap(file);
  const made = shrunk(bitmap, bitmap.width, bitmap.height);
  bitmap.close();
  return made;
}

// ------------------------------------------------------------------ LDtk

interface LdtkTile {
  px: [number, number];
  src: [number, number];
}

interface LdtkLayer {
  __type: string;
  __gridSize: number;
  __cWid: number;
  layerDefUid: number;
  visible: boolean;
  __tilesetRelPath: string | null;
  intGridCsv: number[];
  gridTiles: LdtkTile[];
  autoLayerTiles: LdtkTile[];
  entityInstances: {
    __smartColor: string;
    __pivot: [number, number];
    px: [number, number];
    width: number;
    height: number;
  }[];
}

interface LdtkFile {
  defs: {
    layers: { uid: number; intGridValues: { value: number; color: string }[] }[];
  };
  levels: {
    pxWid: number;
    pxHei: number;
    __bgColor: string;
    layerInstances: LdtkLayer[] | null;
  }[];
}

/** The project's first level: its tiles, its values' colours, and a dot per entity. */
async function levelPicture(
  project: LdtkFile,
  imageAt: (relative: string) => Promise<ImageBitmap | null>
): Promise<Canvas | null> {
  const level = project.levels[0];
  if (!level?.layerInstances) return null;
  const scale = Math.min(1, LONGEST / Math.max(level.pxWid, level.pxHei));
  const [made, context] = canvas(level.pxWid * scale, level.pxHei * scale);
  context.scale(scale, scale);
  context.fillStyle = level.__bgColor;
  context.fillRect(0, 0, level.pxWid, level.pxHei);
  // The layer on top comes first in the file.
  for (const layer of [...level.layerInstances].reverse()) {
    if (!layer.visible) continue;
    const size = layer.__gridSize;
    const tiles = [...layer.autoLayerTiles, ...layer.gridTiles];
    const image = tiles.length && layer.__tilesetRelPath && (await imageAt(layer.__tilesetRelPath));
    if (image) {
      for (const { px, src } of tiles)
        context.drawImage(image, ...src, size, size, ...px, size, size);
    } else {
      const colors = new Map(
        project.defs.layers
          .find((d) => d.uid === layer.layerDefUid)
          ?.intGridValues.map((v) => [v.value, v.color])
      );
      layer.intGridCsv.forEach((value, i) => {
        const color = colors.get(value);
        if (!color) return;
        context.fillStyle = color;
        context.fillRect(
          (i % layer.__cWid) * size,
          Math.floor(i / layer.__cWid) * size,
          size,
          size
        );
      });
    }
    for (const entity of layer.entityInstances) {
      const x = entity.px[0] + (0.5 - entity.__pivot[0]) * entity.width;
      const y = entity.px[1] + (0.5 - entity.__pivot[1]) * entity.height;
      context.fillStyle = entity.__smartColor;
      context.beginPath();
      context.arc(x, y, Math.max(1, Math.min(entity.width, entity.height) / 4), 0, Math.PI * 2);
      context.fill();
    }
  }
  return made;
}

/** The levels of an LDtk project; none when it can't be read (the check says why). */
export function levelFacts(text: string): LevelFacts[] {
  try {
    const project = JSON.parse(text) as {
      levels?: { identifier: string; pxWid: number; pxHei: number }[];
      defaultGridSize?: number;
    };
    const cell = project.defaultGridSize || 1;
    return levelsFromLdtk(project).levels.map(({ id }) => {
      const level = project.levels?.find((l) => l.identifier === id);
      return {
        name: id,
        width: Math.round((level?.pxWid ?? 0) / cell),
        height: Math.round((level?.pxHei ?? 0) / cell),
      };
    });
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------ the pictures

export class Pictures {
  /** The pictures made, by path, each with the file it was made from. */
  private readonly made = new Map<string, { stamp: string; picture: Promise<Canvas | null> }>();

  constructor(
    private readonly dir: DirectoryHandleLike,
    private readonly manifest: GameManifest | null
  ) {}

  /** A picture of a work file, the same one while the file stays as it is. */
  async still(path: string, handle: FileHandleLike): Promise<Canvas | null> {
    try {
      const source = kindOf(path) === "pack" ? await this.sheetOf(path) : await handle.getFile();
      if (!source) return null;
      const stamp = `${source.lastModified} ${source.size}`;
      const kept = this.made.get(path);
      if (kept?.stamp === stamp) return await kept.picture;
      const picture = this.make(path, source).catch(() => null);
      this.made.set(path, { stamp, picture });
      return await picture;
    } catch {
      return null; // gone, or not readable: the check says so
    }
  }

  private async make(path: string, file: File): Promise<Canvas | null> {
    if (isDrawingPath(path)) {
      const { width, height, frames } = await readDrawing(
        new Uint8Array(await file.arrayBuffer()),
        path
      );
      return frames[0] ? frameImage(frames[0].data, width, height) : null;
    }
    if (/\.ldtk$/i.test(path)) {
      return levelPicture(JSON.parse(await file.text()) as LdtkFile, async (relative) => {
        const at = besidePath(path, relative);
        if (!at) return null;
        return createImageBitmap(await fileAt(this.dir, at)).catch(() => null);
      });
    }
    if (kindOf(path) === "sound") {
      const { sound, recording, mix } = fromSoundFile(JSON.parse(await file.text()));
      if (mix) return drawMix(mix, 320, 200);
      if (!recording) return drawPicture(sound, 320, 200);
      const heard = await decodeAudio(dataUrlToBytes(recording.audio).bytes);
      return drawRecording(recording, mixed(heard), 320, 200);
    }
    return kindOf(path) === "pack" ? imageOf(file) : null;
  }

  /** The image a pack wrote into the game, named after it. */
  private async sheetOf(path: string): Promise<File | null> {
    const { manifest } = this;
    const place = manifest && assetPlace(manifest, "spritesheet");
    if (!place) return null;
    const id = path.slice(path.lastIndexOf("/") + 1).replace(/\.\w+$/, "");
    const sheet = placePath(manifest, "spritesheet", place.file.replace("{id}", id))!;
    const { image } = JSON.parse(await (await fileAt(this.dir, sheet)).text()) as { image: string };
    const at = besidePath(sheet, image);
    return at ? fileAt(this.dir, at) : null;
  }

  /** A drawing's clips, to play them; all its frames when it has no tags. */
  async clips(path: string, handle: FileHandleLike): Promise<Clip[]> {
    const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    const { width, height, frames, tags } = await readDrawing(bytes, path);
    const images = new Map<number, Canvas>();
    const image = (i: number) => {
      if (!images.has(i)) images.set(i, frameImage(frames[i].data, width, height));
      return images.get(i)!;
    };
    const ranges = tags.length ? tags : [{ name: "", from: 0, to: frames.length - 1 }];
    return ranges.map(({ name, from, to }) => ({
      name,
      frames: frames.slice(from, to + 1).map(({ duration }, i) => ({
        duration,
        // Drawn when it is first shown: a long drawing doesn't hold every frame twice.
        get image() {
          return image(from + i);
        },
      })),
    }));
  }
}

/** Shows a picture on a canvas of the page, in whole steps when it is enlarged. */
export function show(place: Canvas, image: Canvas, width: number, height: number): void {
  const fit = Math.min(width / image.width, height / image.height);
  const scale = fit >= 1 ? Math.floor(fit) : fit;
  place.width = image.width;
  place.height = image.height;
  place.style.width = `${image.width * scale}px`;
  place.style.height = `${image.height * scale}px`;
  place.style.imageRendering = scale >= 1 ? "pixelated" : "auto";
  place.getContext("2d")!.drawImage(image, 0, 0);
}

import { scaleSheet } from "@gs2d/atlas";
import { scaledFile } from "@gs2d/contracts";
import type { Storage } from "@gs2d/core";
import { downloadBlob, gameExportNote } from "@gs2d/workspace";
import type { Sprite } from "../model/Sprite";
import {
  compositeFrame,
  flattenOnto,
  opaqueBounds,
  cropImage,
  parseHexColor,
  scaleImage,
  type RgbaImage,
} from "./raster";
import { createZip, encodeBmp, encodeGif, type ZipEntry } from "./encoders";
import { sheetDataFiles, sheetFormat, type FrameTag, type SheetFormatId } from "@gs2d/formats";
import { buildSpritesheet, sheetData, type SheetLayout, type Spritesheet } from "./spritesheet";

export type ImageFormat = "png" | "webp" | "webp-lossy" | "jpeg" | "bmp";
export type ExportSource = "flattened" | "layer";

export interface ImageExportOptions {
  format: ImageFormat;
  /** 0..1, for lossy WebP and JPEG. */
  quality: number;
  /** Background for JPEG (no alpha). */
  background: string;
  scale: number;
  source: ExportSource;
  frames: "current" | "all";
  trim: boolean;
  /** Placeholders: {name} {frame} {w} {h}. */
  pattern: string;
}

export interface SheetExportOptions {
  layout: SheetLayout;
  columns: number | null;
  padding: number;
  extrude: number;
  trim: boolean;
  scale: number;
  source: ExportSource;
  /** Data file format (`@gs2d/formats`), or the image only. */
  data: SheetFormatId | "none";
  /** One ZIP, or the image and data file as separate downloads. */
  output: "zip" | "files";
}

export interface GifExportOptions {
  scale: number;
  source: ExportSource;
  /** Loop forever (otherwise play once). */
  loop: boolean;
  /** Dither when the sprite has more than 255 colours. */
  dither: boolean;
}

const MIME: Record<Exclude<ImageFormat, "bmp">, string> = {
  png: "image/png",
  webp: "image/webp",
  "webp-lossy": "image/webp",
  jpeg: "image/jpeg",
};

const EXTENSION: Record<ImageFormat, string> = {
  png: "png",
  webp: "webp",
  "webp-lossy": "webp",
  jpeg: "jpg",
  bmp: "bmp",
};

/** Keeps file names portable. */
const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "sprite";

export function applyPattern(
  pattern: string,
  values: { name: string; frame: number; w: number; h: number }
): string {
  return safeName(
    (pattern || "{name}")
      .replaceAll("{name}", values.name)
      .replaceAll("{frame}", String(values.frame))
      .replaceAll("{w}", String(values.w))
      .replaceAll("{h}", String(values.h))
  );
}

/**
 * Turns the sprite into files: single images in several formats, image
 * sequences, TexturePacker-style spritesheets and animated GIFs.
 * Pixels are composited in software (see `compositeFrame`); only PNG, WebP
 * and JPEG encoding uses the browser's canvas encoder.
 */
export class ExportController {
  constructor(
    private readonly sprite: Sprite,
    private readonly getName: () => string,
    private readonly getActiveLayerId: () => string | null,
    /** Where the current game is kept, to check Game Studio 2D exports against it. */
    private readonly storage?: Storage
  ) {}

  /** What the current game says about Game Studio 2D data files, after what was exported, or "". */
  private async gameNote(
    data: readonly { text: string }[],
    format: SheetFormatId
  ): Promise<string> {
    if (format !== "gs2d" || !this.storage) return "";
    const assets = data.map(
      (f) => JSON.parse(f.text) as Parameters<typeof gameExportNote>[1][number]
    );
    const note = await gameExportNote(this.storage, assets, "pixel");
    return note ? `. ${note}` : "";
  }

  get frameCount(): number {
    return this.sprite.frames.length;
  }

  get spriteWidth(): number {
    return this.sprite.width;
  }

  get spriteHeight(): number {
    return this.sprite.height;
  }

  /** A frame's pixels at `scale`, flattened or the active layer only. */
  renderFrame(index: number, source: ExportSource, scale: number): RgbaImage {
    const layerId = source === "layer" ? (this.getActiveLayerId() ?? undefined) : undefined;
    return scaleImage(compositeFrame(this.sprite.frames[index], layerId), scale);
  }

  async encode(
    image: RgbaImage,
    format: ImageFormat,
    quality: number,
    background: string
  ): Promise<Blob> {
    if (format === "bmp")
      return new Blob([encodeBmp(image) as Uint8Array<ArrayBuffer>], { type: "image/bmp" });
    const pixels = format === "jpeg" ? flattenOnto(image, parseHexColor(background)) : image;
    const canvas = document.createElement("canvas");
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is not available");
    ctx.putImageData(
      new ImageData(pixels.data as Uint8ClampedArray<ArrayBuffer>, pixels.width, pixels.height),
      0,
      0
    );
    const mime = MIME[format];
    // Lossless WebP: quality 1 makes Chromium use its lossless encoder.
    const q = format === "webp" ? 1 : Math.min(1, Math.max(0, quality));
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, q));
    if (!blob) throw new Error("Image encoding failed.");
    if (blob.type !== mime) {
      throw new Error(`${format.toUpperCase()} images can't be written on this computer.`);
    }
    return blob;
  }

  /** Output size of a single exported image. */
  imageSize(options: ImageExportOptions): { width: number; height: number } {
    const image = this.prepareImage(this.sprite.currentIndex, options);
    return { width: image.width, height: image.height };
  }

  private prepareImage(index: number, options: ImageExportOptions): RgbaImage {
    let image = compositeFrame(
      this.sprite.frames[index],
      options.source === "layer" ? (this.getActiveLayerId() ?? undefined) : undefined
    );
    if (options.trim) {
      const bounds = opaqueBounds(image);
      if (bounds) image = cropImage(image, bounds);
    }
    return scaleImage(image, options.scale);
  }

  /** Exports the current frame, or every frame as a ZIP of images. Returns the file name. */
  async exportImages(options: ImageExportOptions): Promise<string> {
    const name = this.getName();
    const ext = EXTENSION[options.format];
    const indices =
      options.frames === "all" ? this.sprite.frames.map((_, i) => i) : [this.sprite.currentIndex];

    const files: { name: string; blob: Blob }[] = [];
    for (const index of indices) {
      const image = this.prepareImage(index, options);
      const blob = await this.encode(image, options.format, options.quality, options.background);
      const base = applyPattern(options.pattern, {
        name,
        frame: index,
        w: image.width,
        h: image.height,
      });
      files.push({ name: `${base}.${ext}`, blob });
    }

    if (files.length === 1) {
      downloadBlob(files[0].blob, files[0].name);
      return files[0].name;
    }
    const entries: ZipEntry[] = await Promise.all(
      files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.blob.arrayBuffer()) }))
    );
    const zipName = `${safeName(name)}-frames.zip`;
    downloadBlob(
      new Blob([createZip(entries) as Uint8Array<ArrayBuffer>], { type: "application/zip" }),
      zipName
    );
    return zipName;
  }

  buildSheet(options: SheetExportOptions): Spritesheet {
    const name = safeName(this.getName());
    return buildSpritesheet(
      this.sprite.frames.map((_, i) => ({
        name: `${name}_${i}.png`,
        image: this.renderFrame(i, options.source, options.scale),
        duration: this.sprite.frameDuration(i),
      })),
      {
        layout: options.layout,
        columns: options.columns ?? undefined,
        padding: options.padding,
        extrude: options.extrude,
        trim: options.trim,
      }
    );
  }

  /**
   * The sprite as Game Studio 2D files for a game (export on save, 12.3):
   * a horizontal strip of every frame, flattened at 1×, its sheet and one
   * clip of every frame named after the sprite; and the strip in the other
   * resolutions the game asks for.
   */
  async contractFiles(
    scales: readonly number[] = [1]
  ): Promise<{ name: string; data: Blob | string }[]> {
    const base = safeName(this.getName());
    const sheet = this.buildSheet({
      layout: "horizontal",
      columns: null,
      padding: 0,
      extrude: 0,
      trim: false,
      scale: 1,
      source: "flattened",
      data: "gs2d",
      output: "files",
    });
    const files: { name: string; data: Blob | string }[] = [];
    for (const scale of scales) {
      const scaled = scaleSheet(sheet, scale);
      const image = scaledFile(`${base}.png`, scale);
      files.push({ name: image, data: await this.encode(scaled.image, "png", 1, "#000000") });
      const data = sheetDataFiles(sheetFormat("gs2d"), base, sheetData(scaled), {
        id: base,
        image,
        scale,
        // The clips are the same in every resolution.
        frameTags: scale === 1 ? this.frameTags(base) : [],
      });
      files.push(...data.map((f) => ({ name: f.name, data: f.text })));
    }
    return files;
  }

  /** The clips of the sheet: the sprite's tags, or all of it under its own name. */
  private frameTags(name: string): FrameTag[] {
    const { tags, frames } = this.sprite;
    if (!tags.length) return [{ name, from: 0, to: frames.length - 1, direction: "forward" }];
    const directions = ["forward", "reverse", "pingpong", "pingpong"] as const;
    return tags.map(({ name, from, to, direction }) => ({
      name,
      from,
      to,
      direction: directions[direction] ?? "forward",
    }));
  }

  /** Exports the spritesheet PNG plus its data file in the chosen format. Returns a summary. */
  async exportSpritesheet(options: SheetExportOptions): Promise<string> {
    const base = safeName(this.getName());
    const sheet = this.buildSheet(options);
    const png = await this.encode(sheet.image, "png", 1, "#000000");
    const imageName = `${base}.png`;
    const format = options.data === "none" ? null : sheetFormat(options.data);
    const data = format
      ? sheetDataFiles(format, base, sheetData(sheet), {
          image: imageName,
          scale: options.scale,
          frameTags: this.frameTags(base),
        })
      : [];

    const note = options.data === "none" ? "" : await this.gameNote(data, options.data);
    if (options.output === "files" || !data.length) {
      downloadBlob(png, imageName);
      for (const f of data) downloadBlob(new Blob([f.text], { type: f.mime }), f.name);
      return [imageName, ...data.map((f) => f.name)].join(" + ") + note;
    }
    const zip = createZip([
      { name: imageName, data: new Uint8Array(await png.arrayBuffer()) },
      ...data.map((f) => ({ name: f.name, data: new TextEncoder().encode(f.text) })),
    ]);
    const zipName = `${base}-spritesheet.zip`;
    downloadBlob(new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" }), zipName);
    return zipName + note;
  }

  /** Animated GIF using each frame's duration. */
  exportGif(options: GifExportOptions): string {
    const frames = this.sprite.frames.map((_, i) =>
      this.renderFrame(i, options.source, options.scale)
    );
    const delays = this.sprite.frames.map((_, i) => this.sprite.frameDuration(i));
    const gif = encodeGif(frames, delays, {
      loop: options.loop ? 0 : null,
      dither: options.dither,
    });
    const fileName = `${safeName(this.getName())}.gif`;
    downloadBlob(new Blob([gif as Uint8Array<ArrayBuffer>], { type: "image/gif" }), fileName);
    return fileName;
  }
}

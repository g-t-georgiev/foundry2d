import {
  levelsFromLdtk,
  scaledFile,
  scaleFor,
  validateAsset,
  type AnimationAsset,
  type LevelAsset,
  type SpriteSheetAsset,
} from "@gs2d/contracts";

/** The game's files by path ("/assets/…"), with the addresses Vite gives them. */
export type Files = Record<string, string>;

export interface SheetFiles {
  asset: SpriteSheetAsset;
  image: HTMLImageElement;
  animation?: AnimationAsset;
}

export interface Assets {
  sheet: SheetFiles;
  /** Every level, with the file it is in, from the game's folder. */
  levels: { file: string; level: LevelAsset }[];
}

async function read(url: string): Promise<unknown> {
  const answer = await fetch(url, { cache: "no-store" });
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
  return answer.json();
}

async function asset<T>(url: string): Promise<T> {
  const raw = await read(url);
  const { errors } = validateAsset(raw);
  if (errors.length) throw new Error(`${url}: ${errors.join(" ")}`);
  return raw as T;
}

/** Fetched, as an <img> with the same address would show the picture from before a save. */
async function picture(url: string): Promise<HTMLImageElement> {
  const answer = await fetch(url, { cache: "no-store" });
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
  const image = new Image();
  image.src = URL.createObjectURL(await answer.blob());
  try {
    await image.decode();
  } finally {
    URL.revokeObjectURL(image.src);
  }
  return image;
}

/** Reads everything the game draws and plays, as the studio wrote it. */
export async function loadAssets(files: Files): Promise<Assets> {
  const ending = (end: string) => Object.keys(files).filter((path) => path.endsWith(end));
  // The sheet's sharpest version for this screen; both draw at the same size.
  const all = ending(".sheet.json");
  const base = all.find((path) => !/@\d+x\./.test(path))!;
  const scales = [1, 2, 3, 4].filter((s) => all.includes(scaledFile(base, s)));
  const sheetPath = scaledFile(base, scaleFor(scales, devicePixelRatio));
  const [animationPath] = ending(".animation.json");
  const sheet = await asset<SpriteSheetAsset>(files[sheetPath]);
  const image = await picture(files[sheetPath.replace(/[^/]+$/, sheet.image)]);
  const levels: Assets["levels"] = [];
  for (const path of ending(".ldtk")) {
    const found = levelsFromLdtk(await read(files[path]));
    if (found.errors.length) throw new Error(`${path}: ${found.errors.join(" ")}`);
    levels.push(...found.levels.map((level) => ({ file: path.slice(1), level })));
  }
  return {
    sheet: {
      asset: sheet,
      image,
      animation: animationPath ? await asset<AnimationAsset>(files[animationPath]) : undefined,
    },
    levels,
  };
}

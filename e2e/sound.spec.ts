import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import { drag, expectFirstRunTour, expectOneCopyPerFile, openApp, runOption } from "./helpers";

/** What the tests read of Sound's `Application`. */
interface SoundApp {
  project: {
    name: string;
    sound: {
      id: string;
      durationSec?: number;
      customWaves?: Record<string, number[]>;
      tracks: {
        id: string;
        wave: string;
        level: number;
        events: { delaySec?: number; level?: number; sweep: [number, number][] }[];
      }[];
    };
  };
  selection: { track: number; note: number }[];
  player: { playing: boolean; position: number | null };
  timeline: { xOf(seconds: number): number; yOf(hz: number): number };
}

const app = <T>(page: Page, read: (app: SoundApp) => T): Promise<T> =>
  page.evaluate(`(${read.toString()})(window.foundry)`);

const sound = (page: Page) => app(page, (a) => a.project.sound);

/** The first track's notes, as start, length and pitch. */
const notes = async (page: Page) =>
  (await sound(page)).tracks[0].events.map(({ delaySec = 0, sweep }) => ({
    start: delaySec,
    length: sweep.at(-1)![0],
    hz: Math.round(sweep[0][1]),
  }));

/** Screen position of a time and pitch on the timeline. */
async function at(page: Page, seconds: number, hz: number) {
  const place = await page.evaluate(
    ([seconds, hz]) => {
      const { timeline } = window.foundry as unknown as SoundApp;
      return { x: timeline.xOf(seconds), y: timeline.yOf(hz) };
    },
    [seconds, hz]
  );
  const box = (await page.locator("#timeline").boundingBox())!;
  return { x: box.x + place.x, y: box.y + place.y };
}

/** A new sound from one of the templates. */
async function start(page: Page, template: string) {
  await openApp(page, `./?new=${template}`);
  await expect.poll(async () => (await sound(page)).id).toBe(template);
}

async function drawNote(page: Page, from: number, to: number, hz: number) {
  await page.keyboard.press("d");
  await drag(page, await at(page, from, hz), await at(page, to, hz));
  await page.keyboard.press("v");
}

const exported = async (page: Page, format: string): Promise<Download> => {
  const download = page.waitForEvent("download");
  await runOption(page, "#exportButton", format);
  return download;
};

/** The loudest sample of a 16-bit WAV file, 0 to 1. */
function loudest(wav: Buffer): number {
  expect(wav.toString("latin1", 0, 4)).toBe("RIFF");
  const from = wav.indexOf("data") + 8;
  let peak = 0;
  for (let i = from; i + 1 < wav.length; i += 2)
    peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  return peak / 32768;
}

test("notes are drawn, moved, lengthened, bent and removed, each an undo step", async ({
  page,
}) => {
  await start(page, "tune");
  await expect(page.locator("#emptyHint")).toBeVisible();
  await drawNote(page, 1, 2, 440);
  await expect(page.locator("#emptyHint")).toBeHidden();
  let [note] = await notes(page);
  expect(note.start).toBeCloseTo(1, 1);
  expect(note.length).toBeCloseTo(1, 1);
  expect(note.hz).toBe(440);

  // Moved by its body: later and an octave down, keeping to the semitones.
  await drag(page, await at(page, 1.5, 440), await at(page, 2, 220));
  [note] = await notes(page);
  expect(note.start).toBeCloseTo(1.5, 1);
  expect(note.hz).toBe(220);

  // Lengthened by its end.
  const end = note.start + note.length;
  await drag(page, await at(page, end, 220), await at(page, end + 0.5, 220));
  [note] = await notes(page);
  expect(note.length).toBeCloseTo(1.5, 1);

  // Bent in its middle: a chosen note gets a point.
  await page.keyboard.press("b");
  const middle = note.start + 0.7;
  await drag(page, await at(page, middle, 220), await at(page, middle, 330));
  let sweep = (await sound(page)).tracks[0].events[0].sweep;
  expect(sweep).toHaveLength(3);
  expect(Math.round(sweep[1][1])).toBe(330);
  const point = await at(page, note.start + sweep[1][0], sweep[1][1]);
  await page.mouse.dblclick(point.x, point.y);
  sweep = (await sound(page)).tracks[0].events[0].sweep;
  expect(sweep).toHaveLength(2);

  await page.keyboard.press("Delete");
  expect(await notes(page)).toEqual([]);
  // Remove, point out, point in, length, move, draw.
  for (let i = 0; i < 5; i++) await page.keyboard.press("Control+z");
  expect((await notes(page))[0].hz).toBe(440);
  await page.keyboard.press("Control+z");
  expect(await notes(page)).toEqual([]);
  await expect(page.locator('[data-command="undo"]')).toBeDisabled();
});

test("the keyboard alone changes notes", async ({ page }) => {
  await start(page, "effect");
  const [before] = await notes(page);
  await page.locator("#timeline").focus();
  await page.keyboard.press(".");
  expect(await app(page, (a) => a.selection)).toEqual([{ track: 0, note: 0 }]);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowUp");
  const [moved] = await notes(page);
  expect(moved.start).toBeCloseTo(before.start + 0.01, 3);
  expect(moved.hz / before.hz).toBeCloseTo(2, 1);
  await page.keyboard.press("Control+d");
  const both = await notes(page);
  expect(both).toHaveLength(2);
  expect(both[1].start).toBeCloseTo(moved.start + moved.length, 3);
});

test("it plays, repeats and stops, with the playhead going along", async ({ page }) => {
  await start(page, "effect");
  await page.keyboard.press("l");
  await expect(page.locator("#loopButton")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Space");
  await expect(page.locator("#playButton")).toHaveText("Stop");
  await expect.poll(() => app(page, (a) => a.player.position)).toBeGreaterThan(0);
  // Past its end, since it repeats; a change goes on playing.
  await page.waitForTimeout(500);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(300);
  expect(await app(page, (a) => a.player.playing)).toBe(true);
  await page.keyboard.press("Space");
  await expect(page.locator("#playButton")).toHaveText("Play");
  // Without repeating, it stops by itself.
  await page.keyboard.press("l");
  await page.keyboard.press("Space");
  await expect(page.locator("#playButton")).toHaveText("Stop");
  await expect(page.locator("#playButton")).toHaveText("Play");
});

test("the panel: levels, waves of one's own, tracks and the chosen note", async ({ page }) => {
  await start(page, "effect");
  const panel = page.locator("#panel");
  await panel.getByRole("button", { name: "Wave rasp" }).click();
  expect((await sound(page)).tracks[0].wave).toBe("rasp");

  await panel.getByRole("button", { name: "Draw your own…" }).click();
  const editor = page.locator(".wave-editor");
  const box = (await editor.boundingBox())!;
  await drag(
    page,
    { x: box.x + 2, y: box.y + box.height - 3 },
    { x: box.x + box.width - 2, y: box.y + 3 }
  );
  const drawn = await sound(page);
  expect(drawn.tracks[0].wave).toBe("own-1");
  const steps = drawn.customWaves!["own-1"];
  expect([steps[0], steps.at(-1)]).toEqual([0, 15]);
  expect(steps.every((v, i) => !i || v >= steps[i - 1])).toBe(true);
  await page.keyboard.press("Control+z");
  expect((await sound(page)).customWaves!["own-1"]).not.toEqual(steps);

  await panel.getByRole("button", { name: "+ Track" }).click();
  expect((await sound(page)).tracks).toHaveLength(2);
  await panel.getByLabel("Plays", { exact: true }).selectOption("noise");
  await expect(panel.getByLabel("Around (Hz)", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Remove track" }).click();
  expect((await sound(page)).tracks).toHaveLength(1);

  await page.locator("#timeline").focus();
  await page.keyboard.press(".");
  const starts = panel.getByLabel("Starts at (s)", { exact: true });
  await starts.fill("0.05");
  await starts.press("Enter");
  expect((await notes(page))[0].start).toBe(0.05);
  // Tab goes on to the next field, though the change made the fields anew.
  await starts.fill("0.06");
  await starts.press("Tab");
  expect((await notes(page))[0].start).toBe(0.06);
  await expect(panel.getByLabel("Lasts (s)", { exact: true })).toBeFocused();

  // One drag of a level is one undo step.
  const slider = panel.getByRole("slider");
  const line = (await slider.boundingBox())!;
  const y = line.y + line.height / 2;
  const { level } = (await sound(page)).tracks[0];
  await drag(page, { x: line.x + line.width / 2, y }, { x: line.x + line.width - 9, y });
  expect((await sound(page)).tracks[0].level).toBeGreaterThan(level);
  await page.keyboard.press("Control+z");
  expect((await sound(page)).tracks[0].level).toBe(level);

  await panel.getByLabel("Kind", { exact: true }).selectOption("siren");
  await expect(panel.getByLabel("Swings", { exact: true })).toBeVisible();
  await panel.getByLabel("Highest (Hz)", { exact: true }).fill("990");
  await panel.getByLabel("Highest (Hz)", { exact: true }).press("Enter");
  expect(await sound(page)).toMatchObject({ kind: "loop", lfo: { hiHz: 990 } });
});

test("export writes notes for a game, or audio that isn't silent", async ({ page }) => {
  await start(page, "effect");
  const file = await exported(page, "json");
  expect(file.suggestedFilename()).toBe("effect.sound.json");
  expect(JSON.parse(await readFile(await file.path(), "utf8"))).toMatchObject({
    version: 1,
    id: "effect",
    kind: "sequence",
  });
  const audio = await exported(page, "wav");
  expect(audio.suggestedFilename()).toBe("effect.wav");
  const wav = await readFile(await audio.path());
  expect(loudest(wav)).toBeGreaterThan(0.05);
  expect(loudest(wav)).toBeLessThan(1);
});

test("unsaved work comes back, and a file has one copy in the browser", async ({ page }) => {
  await start(page, "tune");
  await drawNote(page, 0.5, 1, 330);
  await page.evaluate(async () => {
    const { session } = window.foundry as unknown as {
      session: { flushRecovery(): Promise<void> };
    };
    await session.flushRecovery();
  });
  await page.goto("./");
  await page.waitForFunction(() => window.foundry !== undefined);
  await expect.poll(async () => (await notes(page)).map((n) => n.hz)).toEqual([330]);
  await expectOneCopyPerFile(page);
});

test("a game's sounds: listed, played, opened, and written back on save", async ({ page }) => {
  const manifest = {
    version: 1,
    game: "bells",
    contracts: { sound: { version: 1, features: [], formats: ["json", "wav"] } },
    assets: { sound: "sounds" },
    workFiles: "art",
  };
  const coin = {
    version: 1,
    id: "coin",
    name: "Coin",
    kind: "sequence",
    durationSec: 0.2,
    scalable: false,
    tracks: [
      {
        id: "t",
        wave: "soft",
        level: 0.2,
        events: [
          {
            sweep: [
              [0, 440],
              [0.1, 880],
            ],
          },
        ],
      },
    ],
  };
  // The browser's private file system stands in for the game's folder and the pickers.
  await page.addInitScript(() => {
    for (const app of ["studio", "sound"]) {
      localStorage.setItem(`gs2d.tours.${app}`, JSON.stringify(["intro", "workbench"]));
    }
    const game = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle("bells", { create: true });
    Object.assign(window, {
      showDirectoryPicker: game,
      showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) =>
        (await (await game()).getDirectoryHandle("art", { create: true })).getFileHandle(
          suggestedName,
          { create: true }
        ),
    });
  });
  const read = (path: string) =>
    page.evaluate(async (path) => {
      let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("bells");
      const parts = path.split("/");
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      const file = await (await dir.getFileHandle(parts.at(-1)!)).getFile();
      return file.text();
    }, path);

  await page.goto("/");
  await page.waitForFunction(() => "studio" in window);
  await page.evaluate(
    async (files) => {
      const root = await navigator.storage.getDirectory();
      const game = await root.getDirectoryHandle("bells", { create: true });
      const sounds = await game.getDirectoryHandle("sounds", { create: true });
      for (const [name, text] of Object.entries(files)) {
        const dir = name === "gs2d.json" ? game : sounds;
        const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await out.write(text);
        await out.close();
      }
    },
    {
      "gs2d.json": JSON.stringify(manifest),
      "coin.sound.json": JSON.stringify(coin),
      "bell.wav": "not audio",
    }
  );
  await page.getByRole("button", { name: "Open game folder…" }).click();
  await expect(page.locator(".game-name")).toHaveText("bells");
  await page.locator("#toolLinks").getByRole("link", { name: "Sound" }).click();
  await page.waitForFunction(() => window.foundry !== undefined);

  const list = page.locator("#gameSounds li");
  await expect(list).toHaveText([/bell.*audio/, /coin.*0\.2 s/]);
  await expect(page.locator("#panel")).toContainText("bells reads .sound.json, .wav");
  await page.getByRole("button", { name: "Play bell" }).click();
  await expect(page.locator("#statMessage")).toContainText("bell can't be played");
  await page.getByRole("button", { name: "Play coin" }).click();
  await expect(page.locator("#playButton")).toHaveText("Stop");
  await expect(page.locator("#playButton")).toHaveText("Play");

  await list.nth(1).locator(".sound-open").click();
  await expect(page.locator("#projectName")).toHaveValue("Coin");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Shift+ArrowUp");
  // The first save makes the work file, which writes the game's file.
  await page.keyboard.press("Control+s");
  await expect(page.locator("#statMessage")).toContainText(
    "Exported to bells: sounds/coin.sound.json"
  );
  type Written = { tracks: { events: { sweep: number[][] }[] }[] };
  expect(
    (JSON.parse(await read("sounds/coin.sound.json")) as Written).tracks[0].events[0].sweep
  ).toEqual([
    [0, 880],
    [0.1, 1760],
  ]);
  const work = await app(
    page,
    (a) => (a as unknown as { session: { state: { fileName: string } } }).session.state.fileName
  );
  expect(JSON.parse(await read(`art/${work}`))).toMatchObject({
    format: "gs2d.sound",
    output: "game",
  });
  await expect(list).toHaveCount(2);
  await expect(list.nth(1).locator(".sound-open")).toHaveAttribute("title", `art/${work}`);

  // Audio instead: the game reads both.
  await page.locator("#panel").getByLabel("Written as").selectOption("wav");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#statMessage")).toContainText("sounds/coin.wav");
  expect((await read("sounds/coin.wav")).slice(0, 4)).toBe("RIFF");
});

test("the first-run tour, and the Help menu", async ({ page }) => {
  await expectFirstRunTour(page);
});

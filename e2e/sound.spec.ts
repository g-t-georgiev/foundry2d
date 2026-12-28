import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { shareModel } from "./onnx";
import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import { drag, expectFirstRunTour, expectOneCopyPerFile, openApp, runOption } from "./helpers";
import { encodeWav } from "../apps/sound/src/audio/wav";

/** What the tests read of Sound's `Application`. */
interface SoundApp {
  project: {
    name: string;
    recording: {
      seconds: number;
      cuts: { name: string; start: number; end: number; on: boolean; fadeOut?: number }[];
      noise?: { strength: number; from: number; to: number };
    } | null;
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
  waveform: { xOf(seconds: number): number };
}

interface MixApp {
  project: {
    mix: {
      lanes: { name: string; at: number; level: number; muted?: boolean; seconds: number }[];
    } | null;
  };
}

const lanes = (page: Page) =>
  page.evaluate(() => (window.foundry as unknown as MixApp).project.mix?.lanes ?? null);

/** A tone as a WAV file. */
const toneFile = (name: string, hz: number, seconds: number) => ({
  name: `${name}.wav`,
  mimeType: "audio/wav",
  buffer: Buffer.from(
    encodeWav(
      [
        Float32Array.from(
          { length: Math.round(48_000 * seconds) },
          (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / 48_000)
        ),
      ],
      48_000
    )
  ),
});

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

/** A 16-bit WAV file of tones, each given as its pitch and seconds; 0 Hz is silence. */
function wavOf(...parts: [hz: number, seconds: number][]): Buffer {
  const rate = 48_000;
  const samples = parts.flatMap(([hz, seconds]) =>
    Array.from({ length: Math.round(seconds * rate) }, (_, i) =>
      Math.round(hz ? 12_000 * Math.sin((2 * Math.PI * hz * i) / rate) : 0)
    )
  );
  const file = Buffer.alloc(44 + samples.length * 2);
  file.write("RIFF", 0);
  file.writeUInt32LE(36 + samples.length * 2, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => file.writeInt16LE(v, 44 + i * 2));
  return file;
}

const take = wavOf([0, 0.3], [440, 0.5], [0, 0.4], [880, 0.5], [0, 0.3]);

const cuts = async (page: Page) =>
  (await app(page, (a) => a.project.recording?.cuts ?? [])).map(({ name, start, end, on }) => ({
    name,
    start: Math.round(start * 10) / 10,
    end: Math.round(end * 10) / 10,
    on,
  }));

async function openTake(page: Page) {
  await openApp(page, "./?new=effect");
  await page
    .locator("#soundInput")
    .setInputFiles({ name: "take.wav", mimeType: "audio/wav", buffer: take });
  await expect(page.locator("#statMessage")).toContainText("take.wav: 2 sounds found");
}

/** A place in the picture of the recording. */
async function inWave(page: Page, seconds: number) {
  const x = await page.evaluate(
    (seconds) => (window.foundry as unknown as SoundApp).waveform.xOf(seconds),
    seconds
  );
  const box = (await page.locator("#waveform").boundingBox())!;
  return { x: box.x + x, y: box.y + box.height / 2 };
}

/** How the browser hears an audio file: its length and its loudest sample. */
const hears = (page: Page, file: Buffer) =>
  page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const audio = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes.buffer);
    return {
      length: audio.length,
      peak: audio.getChannelData(0).reduce((a, v) => Math.max(a, Math.abs(v)), 0),
    };
  }, file.toString("base64"));

test("a recording is cut up, trimmed and exported", async ({ page }) => {
  await openTake(page);
  expect(await cuts(page)).toEqual([
    { name: "take 1", start: 0.3, end: 0.8, on: true },
    { name: "take 2", start: 1.2, end: 1.7, on: true },
  ]);
  await expect(page.locator("#timelineBox")).toBeHidden();

  // An edge is dragged, as one undo step.
  await drag(page, await inWave(page, 1.7), await inWave(page, 1.5));
  expect((await cuts(page))[1].end).toBe(1.5);
  await page.keyboard.press("Control+z");
  expect((await cuts(page))[1].end).toBe(1.7);

  // Cut in two at the red line, joined again; a drag over silence cuts out a new one.
  const middle = await inWave(page, 1.4);
  await page.mouse.click(middle.x, middle.y);
  await page.keyboard.press("s");
  expect(await cuts(page)).toHaveLength(3);
  await page.keyboard.press(",");
  await page.keyboard.press("j");
  expect(await cuts(page)).toHaveLength(2);
  await drag(page, await inWave(page, 0.9), await inWave(page, 1.1));
  expect((await cuts(page))[1]).toMatchObject({ start: 0.9, end: 1.1 });
  await page.keyboard.press("Delete");
  expect(await cuts(page)).toHaveLength(2);

  const panel = page.locator("#panel");
  await panel.getByRole("button", { name: "take 2 0.5" }).click();
  await panel.getByLabel("Name", { exact: true }).fill("Big hit");
  await panel.getByLabel("Name", { exact: true }).press("Enter");
  await panel.getByRole("checkbox", { name: "Export take 1" }).uncheck();
  const file = await exported(page, "ogg");
  expect(file.suggestedFilename()).toBe("big-hit.ogg");
  const ogg = await readFile(await file.path());
  const { start, end } = (await app(page, (a) => a.project.recording!.cuts))[1];
  const heard = await hears(page, ogg);
  expect(Math.abs(heard.length - (end - start) * 48_000)).toBeLessThan(10);
  expect(heard.peak).toBeGreaterThan(0.3);
  expect(ogg.length).toBeLessThan((end - start) * 48_000 * 0.4);

  // An MP3 is as small, and as exactly long; LAME runs without the network.
  const mp3 = await exported(page, "mp3");
  expect(mp3.suggestedFilename()).toBe("big-hit.mp3");
  const small = await readFile(await mp3.path());
  const loud3 = await hears(page, small);
  expect(loud3.length).toBe(heard.length);
  expect(loud3.peak).toBeGreaterThan(0.3);
  expect(small.length).toBeLessThan((end - start) * 48_000 * 0.6);

  await panel.getByRole("checkbox", { name: "Export take 1" }).check();
  expect((await exported(page, "wav")).suggestedFilename()).toBe("take.zip");

  // Untouched, it is exported as it came.
  await panel.getByRole("button", { name: "One sound" }).click();
  expect(await cuts(page)).toEqual([{ name: "take", start: 0, end: 2, on: true }]);
  const same = await readFile(await (await exported(page, "wav")).path());
  expect(same.equals(take)).toBe(true);
  await panel.getByRole("button", { name: "Find sounds" }).click();
  await expect.poll(async () => (await cuts(page)).length).toBe(2);
});

test("a noisy recording is cleaned, evened out, faded and trimmed", async ({ page }) => {
  // Two tones over a steady hiss.
  const clean = wavOf([0, 0.4], [440, 0.4], [0, 0.4], [880, 0.4], [0, 0.4]);
  const noisy = Buffer.from(clean);
  for (let at = 44, seed = 1; at + 1 < noisy.length; at += 2) {
    seed = (seed * 16807) % 2147483647;
    noisy.writeInt16LE(
      Math.round(noisy.readInt16LE(at) * 0.5 + ((seed / 2147483647) * 2 - 1) * 400),
      at
    );
  }
  await openApp(page, "./?new=effect");
  await page
    .locator("#soundInput")
    .setInputFiles({ name: "hiss.wav", mimeType: "audio/wav", buffer: noisy });
  await expect(page.locator("#projectName")).toHaveValue("hiss");
  const panel = page.locator("#panel");
  const recording = () => app(page, (a) => ({ ...a.project.recording!, audio: "" }));
  await panel.getByRole("button", { name: "One sound" }).click();
  await expect.poll(async () => (await cuts(page)).length).toBe(1);

  await panel.getByRole("checkbox", { name: "Remove noise" }).check();
  await expect(panel).toContainText("Learned from");
  expect((await recording()).noise).toMatchObject({ strength: 0.6 });
  /** How loud the pause between the tones is in the exported file. */
  const pause = async () => {
    const file = await readFile(await (await exported(page, "wav")).path());
    const at = (seconds: number) => 44 + Math.round(seconds * 48_000) * 2;
    let sum = 0;
    for (let i = at(0.95); i < at(1.05); i += 2) sum += file.readInt16LE(i) ** 2;
    return Math.sqrt(sum / 4800);
  };
  const cleaned = await pause();
  await panel.getByRole("checkbox", { name: "Remove noise" }).uncheck();
  expect((await recording()).noise).toBeUndefined();
  expect(cleaned).toBeLessThan((await pause()) / 5);
  await page.keyboard.press("Control+z");
  await expect(panel.getByRole("checkbox", { name: "Remove noise" })).toBeChecked();

  // The noise can be learned from a part one points at.
  await panel.getByRole("checkbox", { name: "Remove noise" }).uncheck();
  await panel.getByRole("button", { name: "Find sounds" }).click();
  await expect.poll(async () => (await cuts(page)).length).toBe(2);
  await drag(page, await inWave(page, 0.95), await inWave(page, 1.1));
  await panel.getByRole("button", { name: "Learn noise from the chosen part" }).click();
  await expect.poll(async () => (await recording()).noise?.from).toBeCloseTo(0.95, 1);
  await panel.getByRole("button", { name: "One sound" }).click();
  expect((await recording()).noise).toBeDefined();

  // The silence around it goes, and what is left is as loud as it can be.
  await panel.getByRole("button", { name: "Trim silence" }).click();
  await expect.poll(async () => (await cuts(page))[0].start).toBeGreaterThan(0.35);
  const [{ start, end }] = await cuts(page);
  expect(start).toBeLessThan(0.41);
  expect(end).toBeGreaterThan(1.59);
  expect(end).toBeLessThan(1.7);
  await panel.getByLabel("Loudness").selectOption("full");
  await panel.getByLabel("Fade out (s)").fill("0.2");
  await panel.getByLabel("Fade out (s)").press("Enter");
  expect((await recording()).cuts[0]).toMatchObject({ fadeOut: 0.2 });
  const made = await readFile(await (await exported(page, "wav")).path());
  expect((await hears(page, made)).peak).toBeCloseTo(0.891, 1);

  // Both can be compared by ear.
  await panel.getByRole("button", { name: "Play the original" }).click();
  await expect(page.locator("#playButton")).toHaveText("Stop");
  await page.keyboard.press("Space");
  await expect(page.locator("#playButton")).toHaveText("Play");
});

test("what the computer plays is recorded by sharing it", async ({ page }) => {
  await openApp(page, "./?new=effect");
  // In place of the browser's own window, which a test can't answer.
  await page.evaluate(() => {
    const shared = window as unknown as { share: "sound" | "picture" | "no"; stream: MediaStream };
    shared.share = "no";
    navigator.mediaDevices.getDisplayMedia = () => {
      if (shared.share === "no") return Promise.reject(new DOMException("no", "NotAllowedError"));
      const stream = document.createElement("canvas").captureStream();
      if (shared.share === "sound") {
        const context = new AudioContext();
        const tone = new OscillatorNode(context, { frequency: 440 });
        const out = context.createMediaStreamDestination();
        tone.connect(out);
        tone.start();
        stream.addTrack(out.stream.getAudioTracks()[0]);
      }
      shared.stream = stream;
      return Promise.resolve(stream);
    };
  });
  const share = (what: string) =>
    page.evaluate((w) => void ((window as unknown as { share: string }).share = w), what);
  const states = () =>
    page.evaluate(() =>
      (window as unknown as { stream: MediaStream }).stream.getTracks().map((t) => t.readyState)
    );
  const dialog = page.locator("#recordDialog");
  const button = dialog.locator("#recordButton");
  const message = dialog.locator("#recordMessage");
  await page.keyboard.press("r");
  await dialog.locator("#recordSource").selectOption({ label: "What this computer plays" });
  await expect(message).toContainText("The browser asks what to share");

  await button.click();
  await expect(message).toHaveText("Nothing was shared.");
  await share("picture");
  await button.click();
  await expect(message).toContainText("It was shared without its sound.");
  expect(await states()).toEqual(["ended"]);

  await share("sound");
  await button.click();
  await expect(dialog.locator("#recordTime")).toHaveText(/^1\.\d s$/);
  await button.click();
  await expect(page.locator("#statMessage")).toContainText(/^Recorded \d\.\d s/);
  // Neither the sound nor the picture is shared any longer.
  expect(await states()).toEqual(["ended", "ended"]);

  // Ended with the browser's "Stop sharing", what was heard so far is kept.
  await page.keyboard.press("r");
  await expect(message).toContainText("The browser asks what to share");
  await button.click();
  await expect(dialog.locator("#recordTime")).toHaveText(/^1\.\d s$/);
  await page.evaluate(() => {
    const [track] = (window as unknown as { stream: MediaStream }).stream.getAudioTracks();
    track.stop();
    track.dispatchEvent(new Event("ended")); // only the browser's own end tells of itself
  });
  await expect(dialog).toBeHidden();
  await expect(page.locator("#statMessage")).toContainText(/^Recorded 1\.\d s/);
});

test("sounds heard at the same time are taken apart, and followed closely", async ({ page }) => {
  await openApp(page, "./?new=effect");
  const rate = 48_000;
  const samples = new Float32Array(rate * 2);
  let phase = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    if (t > 0.2 && t < 1.2) {
      for (let h = 1; h < 6; h++)
        samples[i] += (0.15 / h) * Math.sin(2 * Math.PI * 300 * h * t) * Math.exp(-3 * (t - 0.2));
    }
    if (t > 0.6 && t < 1.1) {
      phase += (2 * Math.PI * (1700 + 3000 * (t - 0.6))) / rate;
      samples[i] += 0.2 * Math.sin(phase);
    }
  }
  await page.setInputFiles("#soundInput", {
    name: "both.wav",
    mimeType: "audio/wav",
    buffer: Buffer.from(encodeWav([samples], rate)),
  });
  const panel = page.locator("#panel");
  await expect(panel).toContainText(/sound \d+% like it/, { timeout: 30_000 });

  await panel.getByRole("button", { name: "Take apart…" }).click();
  const dialog = page.locator("#apartDialog");
  const names = dialog.getByLabel(/^Name of sound/);
  await expect(names.first()).toBeVisible({ timeout: 30_000 });
  const found = await names.count();
  expect(found).toBeGreaterThan(1);
  const name = (n: number) => names.nth(n).inputValue();
  await dialog.getByLabel(`Play ${await name(0)}`, { exact: true }).click();
  await expect.poll(() => app(page, (a) => a.player.playing)).toBe(true);

  // The user puts two together: one sound fewer, until it is undone.
  const [first, second] = [await name(0), await name(1)];
  await dialog.getByLabel(`Choose ${second}`, { exact: true }).click();
  await dialog.getByLabel(`Move what is chosen to ${first}`, { exact: true }).click();
  await expect(names).toHaveCount(found - 1);
  await page.keyboard.press("Control+z");
  await expect(names).toHaveCount(found);
  // Left out, a sound isn't added.
  await dialog.getByLabel(`Use ${second}`, { exact: true }).uncheck();
  await expect(dialog.locator("#apartUse")).toHaveText(
    found === 2 ? "Add 1 sound" : `Add ${found - 1} sounds`
  );
  await dialog.getByLabel(`Use ${second}`, { exact: true }).check();
  await names.first().fill("Bell");
  await names.first().press("Enter");
  await dialog.locator("#apartUse").click();
  await expect(dialog).toBeHidden();
  const cuts = () => app(page, (a) => a.project.recording!.cuts.map((c) => c.on));
  await expect.poll(cuts).toEqual([false, ...Array<boolean>(found).fill(true)]);
  expect(await app(page, (a) => a.project.recording!.cuts[1].name)).toBe("Bell");

  // Their notes are as close as is asked for.
  const like = async () =>
    Number(/sound (\d+)% like it/.exec(await panel.innerText())?.[1] ?? Number.NaN);
  await panel.getByLabel("Follow it").selectOption("melody");
  await expect.poll(like, { timeout: 30_000 }).toBeGreaterThan(0);
  await panel.getByLabel("Follow it").selectOption("closest");
  await expect(panel).toContainText("All its tones and noises", { timeout: 30_000 });
  expect(await like()).toBeGreaterThan(70);

  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(cuts).toEqual([true]);
});

test("music is split by a model that is downloaded once", async ({ page }) => {
  const model = shareModel([0.5, 0.25, 0.25, 0], 343_980);
  const url = "https://models.example/shares.onnx";
  let downloads = 0;
  let broken = true;
  await page.route(url, (route) => {
    downloads++;
    const body = Buffer.from(model);
    if (broken) body[body.length - 1] ^= 1;
    return route.fulfill({ body, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await openApp(page, "./?new=effect");
  const file = {
    name: "shares",
    url,
    bytes: model.length,
    sha256: createHash("sha256").update(model).digest("hex"),
  };
  await page.evaluate((file) => {
    (window.foundry as unknown as { musicModel: object }).musicModel = file;
  }, file);
  const rate = 48_000;
  const tone = Float32Array.from({ length: rate }, (_, i) => 0.4 * Math.sin(i * 0.05));
  await page.setInputFiles("#soundInput", {
    name: "tune.wav",
    mimeType: "audio/wav",
    buffer: Buffer.from(encodeWav([tone, tone.map((v) => v / 2)], rate)),
  });
  const panel = page.locator("#panel");
  await expect(panel).toContainText(/sound \d+% like it/, { timeout: 30_000 });
  await panel.getByRole("button", { name: "Take apart…" }).click();
  const dialog = page.locator("#apartDialog");
  const split = dialog.locator("#apartMusic");
  // The dialogs of these tests are accepted: that is the question whether to download it.
  await split.click();
  await expect(dialog.locator("#apartMessage")).toContainText("isn't the model");
  broken = false;
  await split.click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  expect(downloads).toBe(2);

  // A lane each, without the silent one, and together the recording again.
  const lanes = await app(page, async (a) => {
    const mixing = a as unknown as {
      project: { mix: { lanes: { name: string }[] } };
      maker: { mix(mix: object): Promise<{ channels: Float32Array[] }> };
    };
    const { mix } = mixing.project;
    const { channels } = await mixing.maker.mix(mix);
    return {
      names: mix.lanes.map((l) => l.name),
      heard: channels.map((ear) => Array.from(ear.slice(24_000, 24_100))),
    };
  });
  expect(lanes.names).toEqual([
    expect.stringContaining("Drums"),
    expect.stringContaining("Bass"),
    expect.stringContaining("The rest"),
  ]);
  lanes.heard[0].forEach((v, i) => expect(v).toBeCloseTo(tone[24_000 + i], 3));
  lanes.heard[1].forEach((v, i) => expect(v).toBeCloseTo(tone[24_000 + i] / 2, 3));
  expect(await page.evaluate(() => caches.has("gs2d-models"))).toBe(true);
});

test("several files are mixed, and a lane is taken apart again", async ({ page }) => {
  await openApp(page, "./?new=effect");
  await page.setInputFiles("#soundInput", [toneFile("low", 220, 1), toneFile("high", 2000, 0.5)]);
  await expect.poll(async () => (await lanes(page))?.map((l) => l.name)).toEqual(["low", "high"]);
  await expect(page.locator("#mixBox")).toBeVisible();
  const panel = page.locator("#panel");

  // The second starts later, and the first is turned down.
  const box = (await page.locator("#mixLanes").boundingBox())!;
  await page.mouse.click(box.x + 80, box.y + 190);
  // The panel shows the lane a moment after the click.
  await expect(panel.getByLabel("Name")).toHaveValue("high");
  await panel.getByLabel("Starts at (s)").fill("0.5");
  await panel.getByLabel("Starts at (s)").press("Enter");
  await expect.poll(async () => (await lanes(page))![1].at).toBe(0.5);
  await panel.getByRole("button", { name: /mute.*: low|low.*mute/i }).click();
  await expect.poll(async () => (await lanes(page))![0].muted).toBe(true);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await lanes(page))![0].muted ?? false).toBe(false);

  // A third file joins them; what is exported has them all.
  await page.setInputFiles("#soundInput", toneFile("end", 700, 0.25));
  await expect.poll(async () => (await lanes(page))?.length).toBe(3);
  const file = await readFile(await (await exported(page, "wav")).path());
  expect((file.length - 44) / 2 / 48_000).toBeCloseTo(1, 1);

  // As one recording it is taken apart, and its sounds get lanes of their own.
  await panel.getByRole("button", { name: "Blend into a recording…" }).click();
  await expect.poll(() => app(page, (a) => a.project.recording?.seconds ?? 0)).toBeGreaterThan(0.9);
  await expect(panel).toContainText(/sound \d+% like it/, { timeout: 30_000 });
  await panel.getByRole("button", { name: "Take apart…" }).click();
  const dialog = page.locator("#apartDialog");
  await expect(dialog.getByLabel(/^Name of sound/).first()).toBeVisible({ timeout: 30_000 });
  await dialog.locator("#apartMix").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await lanes(page))?.length ?? 0).toBeGreaterThan(1);
});

test("a recording's harmonics are shown, and its melody gets another wave", async ({ page }) => {
  await openApp(page, "./?new=effect");
  await page.setInputFiles("#soundInput", toneFile("tone", 440, 0.6));
  const panel = page.locator("#panel");
  await expect(panel.locator(".harmonics g")).toHaveCount(16, { timeout: 30_000 });
  await expect(panel.locator(".harmonics")).toHaveAttribute("aria-label", /1: 100%, 100%/);
  await panel.getByLabel("Melody on").selectOption("pulse");
  await expect(panel.locator(".harmonics-box")).toContainText('The wave "pulse"');
  const recording = () =>
    page.evaluate(
      () =>
        (window.foundry as unknown as { project: { recording: { wave?: string } } }).project
          .recording.wave
    );
  expect(await recording()).toBe("pulse");
  await page.keyboard.press("Control+z");
  await expect.poll(recording).toBeUndefined();
});

test("the recorder gets a small window above the others", async ({ page }) => {
  await openApp(page, "./?new=effect");
  await page.keyboard.press("r");
  await page.locator("#recordSmall").click();
  /** What the small window shows; `null` without one. */
  const small = () =>
    page.evaluate(
      () =>
        (
          window as unknown as { documentPictureInPicture: { window: Window | null } }
        ).documentPictureInPicture.window?.document.querySelector<HTMLElement>("#recordPart")
          ?.innerText ?? null
    );
  const press = () =>
    page.evaluate(() =>
      (
        window as unknown as { documentPictureInPicture: { window: Window } }
      ).documentPictureInPicture.window.document
        .querySelector<HTMLElement>("#recordButton")!
        .click()
    );
  await expect.poll(small).toContain("Large again");
  await expect(page.locator("#recordPart")).toHaveCount(0);
  await press();
  await expect.poll(small).toMatch(/1\.\d s/);
  await press();
  // The recording is back in the tool, and so is the recorder.
  await expect(page.locator("#statMessage")).toContainText(/^Recorded 1\.\d s/);
  await expect.poll(small).toBeNull();
  await expect(page.locator("#recordPart")).toHaveCount(1);
});

test("thousands of notes are rendered in seconds, and exported once", async ({ page }) => {
  await openApp(page, "./?new=effect");
  // As many as close notes of 20 seconds have: all at once they took minutes.
  const ms = await page.evaluate(async () => {
    const { maker } = window.foundry as unknown as {
      maker: { render(sound: object): Promise<{ channels: Float32Array[] }> };
    };
    const events = Array.from({ length: 8000 }, (_, i) => ({
      delaySec: i / 400,
      level: 0.02,
      sweep: [
        [0, 200 + (i % 50) * 40],
        [0.05, 220 + (i % 50) * 40],
      ],
    }));
    const tracks = [{ id: "a", wave: "soft", level: 0.02, events }];
    const start = performance.now();
    const { channels } = await maker.render({
      version: 1,
      id: "many",
      name: "Many",
      kind: "sequence",
      durationSec: 20.1,
      tracks,
    });
    const last = channels[0].subarray(19.9 * 48_000, 20 * 48_000);
    if (!last.some((v) => Math.abs(v) > 0.001)) throw new Error("The last notes are missing.");
    return performance.now() - start;
  });
  expect(ms).toBeLessThan(15_000);

  // Asked for twice, a recording's notes are exported once.
  await page.setInputFiles("#soundInput", toneFile("tone", 440, 2));
  await expect(page.locator("#panel")).toContainText(/sound \d+% like it/, { timeout: 30_000 });
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await page.evaluate(() => {
    const { foundry } = window as unknown as {
      foundry: { export(format: string): Promise<void> };
    };
    void foundry.export("json");
    void foundry.export("json");
  });
  await expect(page.locator("#statMessage")).toHaveText("It is still being exported…");
  await expect(page.locator("#statMessage")).toHaveText("Exported tone.sound.json", {
    timeout: 30_000,
  });
  expect(downloads).toEqual(["tone.sound.json"]);
});

test("the sound engine plays, pauses, stops and loops notes and files", async ({ page }) => {
  await openApp(page, "./?new=effect");
  const wav = toneFile("tone", 440, 0.5).buffer.toString("base64");
  const seen = await page.evaluate(async (wav) => {
    interface Playback {
      state: string;
      position: number | null;
      duration: number | null;
      finished: Promise<void>;
      pause(): void;
      resume(): void;
      stop(fadeOut?: number): void;
    }
    interface Engine {
      load(name: string, source: unknown): Promise<void>;
      play(source: unknown, options?: object): Playback;
      playing(channel?: string): Playback[];
      stop(channel?: string): void;
      close(): Promise<void>;
    }
    const { player, project } = window.foundry as unknown as {
      player: { engine: { constructor: new () => Engine } };
      project: { sound: object };
    };
    const engine = new player.engine.constructor();
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0)).buffer;
    await engine.load("file", bytes);
    await engine.load("notes", new Blob([JSON.stringify(project.sound)]));
    const file = engine.play("file");
    const atOnce = file.state;
    await wait(150);
    file.pause();
    const paused = file.position!;
    await wait(150);
    const still = file.position === paused && file.state === "paused";
    file.resume();
    await file.finished;
    const ended = file.state;
    const notes = engine.play("notes", { rate: 0.5 });
    await wait(100);
    const slow = notes.duration;
    const loop = engine.play("notes", { loop: true, channel: "music" });
    engine.play("notes", { channel: "music", replace: true });
    const music = engine.playing("music").length;
    const replaced = loop.state;
    engine.stop();
    const left = engine.playing().length;
    const missing = await engine.play("nothing-here.wav").finished.then(
      () => "played",
      () => "failed"
    );
    await engine.close();
    return { atOnce, paused, still, ended, slow, music, replaced, left, missing };
  }, wav);
  expect(seen).toMatchObject({
    atOnce: "playing",
    still: true,
    ended: "ended",
    music: 1,
    replaced: "ended",
    left: 0,
    missing: "failed",
  });
  expect(seen.paused).toBeGreaterThan(0.05);
  expect(seen.paused).toBeLessThan(0.45);
  // Twice as long as the 0.25 s it lasts.
  expect(seen.slow).toBeGreaterThan(0.45);
  expect(seen.slow).toBeLessThan(0.6);
});

test("a sound follows a game's frames, and is shown as text", async ({ page }) => {
  await start(page, "effect");
  const panel = page.locator("#panel");
  await panel.getByLabel("Follows").selectOption("60");
  await expect(panel).toContainText(/\d+ frames/);
  await panel.getByRole("button", { name: "Fit to frames" }).click();
  const { tracks, durationSec } = await sound(page);
  const [event] = tracks[0].events as { delayFrames?: number }[];
  expect(Number.isInteger(event.delayFrames)).toBe(true);
  expect(Math.abs(durationSec! * 60 - Math.round(durationSec! * 60))).toBeLessThan(0.01);
  await panel.getByRole("button", { name: "Show as text…" }).click();
  await expect(page.locator("#textMessage")).toContainText("Nothing is wrong with it.");
  await expect(page.locator("#soundText")).toContainText('"fpsBasis": 60');
  await page.keyboard.press("Escape");

  // Paused, it goes on from there.
  await page.locator("#loopButton").click();
  await page.locator("#playButton").click();
  await expect.poll(() => app(page, (a) => a.player.position ?? 0)).toBeGreaterThan(0.05);
  await page.locator("#pauseButton").click();
  expect(await app(page, (a) => a.player.playing)).toBe(false);
  await expect(page.locator("#time")).not.toHaveText(/^0\.00/);
});

test("looping is turned off while a sound plays, and it plays to its end", async ({ page }) => {
  await start(page, "effect");
  await page.keyboard.press("l");
  await page.keyboard.press("Space");
  await expect.poll(() => app(page, (a) => a.player.position ?? 0)).toBeGreaterThan(0);
  await page.waitForTimeout(700);
  expect(await app(page, (a) => a.player.playing)).toBe(true);
  await page.keyboard.press("l");
  await expect(page.locator("#playButton")).toHaveText("Play");
});

test("a sound is recorded from the microphone", async ({ page }) => {
  await openApp(page, "./?new=effect");
  const dialog = page.locator("#recordDialog");
  const button = dialog.locator("#recordButton");
  await page.keyboard.press("r");
  await expect(dialog).toBeVisible();

  // Closed while it records, it listens no more and changes nothing.
  await button.click();
  await expect(button).toHaveText("Stop");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("#timelineBox")).toBeVisible();

  // The made-up microphone beeps once a second.
  await page.locator("#recordSound").click();
  await expect(dialog.locator("#recordTime")).toHaveText("0.0 s");
  await button.click();
  await expect(dialog.locator("#recordTime")).toHaveText(/^2\.\d s$/);
  await button.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#statMessage")).toContainText(/^Recorded 2\.\d s/);
  await expect(page.locator("#projectName")).toHaveValue("recording");
  const { seconds } = await app(page, (a) => ({ seconds: a.project.recording!.seconds }));
  expect(seconds).toBeGreaterThan(1.9);
  expect(seconds).toBeLessThan(3.2);

  // It is unsaved work: before another recording replaces it, the tool asks.
  const asked: string[] = [];
  page.removeAllListeners("dialog");
  page.on("dialog", (d) => {
    asked.push(d.message());
    void (asked.length > 1 ? d.accept() : d.dismiss());
  });
  await page.keyboard.press("r");
  await expect(dialog).toBeHidden();
  await page.keyboard.press("r");
  await button.click();
  await expect(dialog.locator("#recordTime")).toHaveText(/^1\.[2-9] s$/);

  // Paused, nothing is added.
  const pause = dialog.locator("#pauseRecording");
  await pause.click();
  await expect(pause).toHaveText("Go on");
  await page.waitForTimeout(300);
  const before = await dialog.locator("#recordTime").textContent();
  await page.waitForTimeout(700);
  await expect(dialog.locator("#recordTime")).toHaveText(before!);
  await button.click();
  await expect(page.locator("#statMessage")).toContainText(/^Recorded 1\.\d s/);
  expect(asked).toEqual(Array(2).fill("Record a new sound? Unsaved changes will be lost."));

  // Refused, or silent, it says so.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("no", "NotAllowedError"));
  });
  await page.keyboard.press("r");
  await button.click();
  await expect(dialog.locator("#recordMessage")).toContainText("The microphone isn't allowed.");
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.resolve(new AudioContext().createMediaStreamDestination().stream);
  });
  await button.click();
  await expect(dialog.locator("#recordTime")).toHaveText(/^0\.[3-9] s$/);
  await button.click();
  await expect(dialog.locator("#recordMessage")).toContainText("Nothing was heard.");
  await expect(dialog).toBeVisible();
});

test("the microphone chosen while they are still being listed stays chosen", async ({ page }) => {
  await openApp(page, "./?new=effect");
  const source = page.locator("#recordSource");
  await page.evaluate(() => {
    const device = (deviceId: string) => ({ kind: "audioinput", deviceId, label: deviceId });
    let listed = 0;
    Object.assign(window, { listed: () => listed });
    navigator.mediaDevices.enumerateDevices = async () => {
      await new Promise((done) => setTimeout(done, listed ? 700 : 0));
      listed++;
      return [device("desk"), device("headset")] as unknown as MediaDeviceInfo[];
    };
  });
  const listed = () => page.evaluate(() => (window as unknown as { listed(): number }).listed());
  await page.locator("#recordSound").click();
  await expect(source).toContainText("headset");
  await page.keyboard.press("Escape");
  await page.locator("#recordSound").click();
  await source.selectOption("headset");
  expect(await listed()).toBe(1); // the second list isn't there yet
  await expect.poll(listed).toBe(2);
  await expect(source).toHaveValue("headset");
});

test("a recording plays, becomes notes, and comes back after a crash", async ({ page }) => {
  await openTake(page);
  await page.keyboard.press("Space");
  await expect(page.locator("#playButton")).toHaveText("Stop");
  // The chosen part only.
  await expect(page.locator("#playButton")).toHaveText("Play");
  expect(await app(page, (a) => a.player.playing)).toBe(false);

  await page.evaluate(async () => {
    const { session } = window.foundry as unknown as {
      session: { markDirty(): void; flushRecovery(): Promise<void> };
    };
    session.markDirty();
    await session.flushRecovery();
  });
  await page.goto("./");
  await page.waitForFunction(() => window.foundry !== undefined);
  await expect.poll(async () => (await cuts(page)).length).toBe(2);

  const panel = page.locator("#panel");
  await page.keyboard.press(".");
  // Its melody alone isn't close enough: all that is heard is written down, until only the melody is asked for.
  await expect(panel).toContainText("All its tones and noises", { timeout: 15_000 });
  await panel.getByLabel("Follow it").selectOption("melody");
  await expect(panel).toContainText("Notes were heard in it.", { timeout: 15_000 });
  await panel.getByRole("button", { name: "Play as notes" }).click();
  await expect(page.locator("#playButton")).toHaveText("Stop");
  // Another recording cut at the same places has notes of its own.
  await page.locator("#soundInput").setInputFiles({
    name: "other.wav",
    mimeType: "audio/wav",
    buffer: wavOf([0, 0.3], [440, 0.5], [0, 0.4], [660, 0.5], [0, 0.3]),
  });
  await expect(page.locator("#projectName")).toHaveValue("other");
  await page.keyboard.press(".");
  await panel.getByLabel("Follow it").selectOption("melody");
  await expect(panel).toContainText("Notes were heard in it.", { timeout: 15_000 });
  await panel.getByRole("button", { name: "Edit its notes" }).click();
  await expect(page.locator("#timelineBox")).toBeVisible();
  await expect(page.locator("#projectName")).toHaveValue("other 2");
  // Its steady part: the pitch still settles where the tone sets in.
  const [{ sweep }] = (await sound(page)).tracks[0].events;
  const steady = sweep.find(([at], i) => sweep[i + 1]?.[0] - at > 0.2)!;
  expect(Math.abs(steady[1] - 660)).toBeLessThan(5);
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

  // A recording cut in two gives the game two files, from one work file.
  await page
    .locator("#soundInput")
    .setInputFiles({ name: "take.wav", mimeType: "audio/wav", buffer: take });
  await expect(page.locator("#statMessage")).toContainText("2 sounds found");
  await page.keyboard.press("Control+Shift+s");
  await expect(page.locator("#statMessage")).toContainText("sounds/take-2.wav");
  expect((await read("sounds/take-1.wav")).slice(0, 4)).toBe("RIFF");
  await expect(list).toHaveText([/bell/, /coin/, /take-1.*0\.5 s/, /take-2.*0\.5 s/]);
  await list.nth(0).locator(".sound-open").click();
  await expect(page.locator("#statMessage")).toContainText("can't read this audio");
  await list.nth(3).locator(".sound-open").click();
  await expect(page.locator("#statMessage")).toContainText("Opened take.gs2dsound");
  await expect(list.nth(3).locator(".sound-open")).toHaveAttribute("aria-current", "true");
});

test("a sound set replaces some of a game's sounds, and nothing else", async ({ page }) => {
  const sound = (id: string, name: string) => ({
    version: 1,
    id,
    name,
    kind: "sequence",
    durationSec: 0.2,
    tracks: [
      {
        id: "t",
        wave: "soft",
        level: 0.2,
        events: [
          {
            sweep: [
              [0, 440],
              [0.1, 440],
            ],
          },
        ],
      },
    ],
  });
  await page.addInitScript(() => {
    for (const app of ["studio", "sound"]) {
      localStorage.setItem(`gs2d.tours.${app}`, JSON.stringify(["intro", "workbench"]));
    }
    const game = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle("sets", { create: true });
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
      let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("sets");
      const parts = path.split("/");
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      return (await (await dir.getFileHandle(parts.at(-1)!)).getFile()).text();
    }, path);
  await page.goto("/");
  await page.waitForFunction(() => "studio" in window);
  const coin = JSON.stringify(sound("coin", "Coin"));
  await page.evaluate(
    async ({ manifest, files }) => {
      const root = await navigator.storage.getDirectory();
      const game = await root.getDirectoryHandle("sets", { create: true });
      const write = async (dir: FileSystemDirectoryHandle, name: string, text: string) => {
        const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await out.write(text);
        await out.close();
      };
      await write(game, "gs2d.json", manifest);
      const sounds = await game.getDirectoryHandle("sounds", { create: true });
      for (const [name, text] of Object.entries(files)) await write(sounds, name, text);
    },
    {
      manifest: JSON.stringify({
        version: 1,
        game: "sets",
        contracts: { sound: { version: 1, features: [], formats: ["json", "wav"] } },
        assets: { sound: { dir: "sounds", sets: "sounds/sets" } },
        workFiles: "art",
      }),
      files: {
        "coin.sound.json": coin,
        "jump.sound.json": JSON.stringify(sound("jump", "Jump")),
      },
    }
  );
  await page.getByRole("button", { name: "Open game folder…" }).click();
  await expect(page.locator(".game-name")).toHaveText("sets");
  await page.locator("#toolLinks").getByRole("link", { name: "Sound" }).click();
  await page.waitForFunction(() => window.foundry !== undefined);
  const list = page.locator("#gameSounds li");
  const choice = page.locator("#soundSet");
  const message = page.locator("#statMessage");
  const setField = page.locator("#panel").getByLabel("Set", { exact: true });
  await expect(list).toHaveText([/coin/, /jump/]);
  await expect(choice).toBeHidden(); // no sets yet

  // A new set starts with a version of one sound.
  await list.nth(0).locator(".sound-open").click();
  await setField.fill("no such/name");
  await setField.press("Enter");
  await expect(message).toContainText("only letters");
  await expect(setField).toHaveValue("");
  await setField.fill("arcade");
  await setField.press("Enter");
  await expect(choice).toHaveValue("arcade");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Control+s");
  await expect(message).toContainText("Exported to sets: sounds/sets/arcade/coin.sound.json");
  expect(JSON.parse(await read("sounds/sets/arcade/coin.sound.json"))).toMatchObject({
    id: "coin",
    tracks: [
      {
        events: [
          {
            sweep: [
              [0, 880],
              [0.1, 880],
            ],
          },
        ],
      },
    ],
  });
  expect(await read("sounds/coin.sound.json")).toBe(coin);
  expect(JSON.parse(await read("art/Coin (arcade).gs2dsound"))).toMatchObject({ set: "arcade" });

  // The set shows what the game plays with it; its own sounds are there too.
  await expect(list).toHaveText([/coin.*0\.2 s/, /jump.*the game's/]);
  await expect(list.nth(0).locator(".sound-open")).toHaveAttribute("aria-current", "true");
  await list.nth(1).locator(".sound-open").click();
  await expect(message).toContainText("A version of jump for the set arcade");
  await expect(setField).toHaveValue("arcade");
  await choice.selectOption("");
  await expect(list).toHaveText([/coin.*0\.2 s/, /jump.*0\.2 s/]);
  await list.nth(0).locator(".sound-open").click();
  await expect(setField).toHaveValue("");

  // A set's sound without a work file, as notes or as audio, stays the set's.
  const wav = [...encodeWav([new Float32Array(4410).fill(0.5)], 44_100)];
  await page.evaluate(async (wav) => {
    const root = await navigator.storage.getDirectory();
    const game = await root.getDirectoryHandle("sets");
    await (await game.getDirectoryHandle("art")).removeEntry("Coin (arcade).gs2dsound");
    const sets = await (await game.getDirectoryHandle("sounds")).getDirectoryHandle("sets");
    const jump = await (
      await sets.getDirectoryHandle("arcade")
    ).getFileHandle("jump.wav", {
      create: true,
    });
    const out = await jump.createWritable();
    await out.write(new Uint8Array(wav));
    await out.close();
    window.dispatchEvent(new Event("focus"));
  }, wav);
  await choice.selectOption("arcade");
  await expect(list).toHaveText([/coin.*0\.2 s/, /jump.*audio/]);
  await list.nth(1).locator(".sound-open").click();
  await expect(message).toContainText("Opened a copy of sounds/sets/arcade/jump.wav");
  await expect(setField).toHaveValue("arcade");
  await list.nth(0).locator(".sound-open").click();
  await expect(message).toContainText("Opened a copy of sounds/sets/arcade/coin.sound.json");
  await expect(setField).toHaveValue("arcade");
  await page.locator("#timeline").focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Control+s");
  await expect(message).toContainText("Exported to sets: sounds/sets/arcade/coin.sound.json");
  expect(await read("sounds/sets/arcade/coin.sound.json")).toContain("1760");
  expect(await read("sounds/coin.sound.json")).toBe(coin);
});

test("the first-run tour, and the Help menu", async ({ page }) => {
  await expectFirstRunTour(page);
});

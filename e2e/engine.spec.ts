import { resolve } from "node:path";
import process from "node:process";
import { expect, test, type Page } from "@playwright/test";
import type * as Engine from "../packages/sound-engine/src";
import type { SoundAsset } from "../packages/contracts/src";

/** The shared sound engine by itself, as a game uses it. */

const SOURCE = resolve(process.cwd(), "packages/sound-engine/src/index.ts");

/** One note for so many seconds. */
const tune = (seconds: number): SoundAsset => ({
  version: 1,
  id: "tune",
  name: "Tune",
  kind: "sequence",
  durationSec: seconds,
  tracks: [
    {
      id: "a",
      wave: "soft",
      level: 0.5,
      events: [
        {
          delaySec: 0,
          sweep: [
            [0, 440],
            [seconds, 440],
          ],
        },
      ],
    },
  ],
});

/** A short tick every tenth of a second, eight times, made at 60 frames a second. */
const ticking: SoundAsset = {
  version: 1,
  id: "ticks",
  name: "Ticks",
  kind: "sequence",
  durationSec: 0.8,
  timing: { fpsBasis: 60 },
  tracks: [
    {
      id: "a",
      wave: "soft",
      level: 0.8,
      events: Array.from({ length: 8 }, (_, i) => ({
        delaySec: i / 10,
        sweep: [
          [0, 1000],
          [0.03, 1000],
        ] as const,
      })),
    },
  ],
};

/** Opens a page of the site and gives the address of the engine's source there. */
async function engineAt(page: Page): Promise<string> {
  await page.goto("./");
  return `${new URL(page.url()).pathname}@fs/${SOURCE.replaceAll("\\", "/").replace(/^\//, "")}`;
}

test("a sound prepared at another speed is ready, and stays so", async ({ page }) => {
  const seen = await page.evaluate(
    async ([address, notes]) => {
      const { SoundEngine } = (await import(address)) as typeof Engine;
      const sounds = new SoundEngine();
      /** Whether it starts at once, how long it lasts, and what it is played from. */
      const stateAt = (options: Engine.PlayOptions) => {
        let samples = 0;
        const { start } = AudioBufferSourceNode.prototype;
        AudioBufferSourceNode.prototype.start = function (...args) {
          samples = this.buffer!.duration;
          start.apply(this, args);
        };
        const playback = sounds.play("tune", options);
        AudioBufferSourceNode.prototype.start = start;
        const { state, duration } = playback;
        playback.stop();
        const right = Math.abs(samples - duration!) < 0.05;
        return { state, duration: duration && Math.round(duration * 10) / 10, right };
      };

      await sounds.load("tune", notes);
      const normal = stateAt({});
      const unprepared = stateAt({ rate: 1.6 });
      const both = stateAt({ seconds: 4, rate: 2 });
      await sounds.prepare("tune", { rate: 2 });
      await sounds.prepare("tune", { seconds: 4 });
      const prepared = [stateAt({ rate: 2 }), stateAt({ seconds: 4 })];
      // More speeds than are kept unasked.
      for (const rate of [1.1, 1.2, 1.3, 1.4, 1.5, 1.7]) {
        stateAt({ rate });
        while (!stateAt({ rate }).right) await new Promise((done) => setTimeout(done, 5));
      }
      const later = [stateAt({}), stateAt({ rate: 2 }), stateAt({ seconds: 4 })];
      const forgotten = stateAt({ rate: 1.1 });
      const refused = await sounds.prepare("tune", { rate: 0 }).then(
        () => "",
        (error: Error) => error.message
      );
      await sounds.close();
      return { normal, unprepared, both, prepared, later, forgotten, refused };
    },
    [await engineAt(page), tune(1)] as const
  );
  const normal = { state: "playing", duration: 1, right: true };
  expect(seen.normal).toEqual(normal);
  // At once, from the samples of another speed.
  expect(seen.unprepared).toEqual({ state: "playing", duration: 0.6, right: false });
  expect(seen.both).toEqual({ state: "playing", duration: 2, right: false });
  const both = [
    { state: "playing", duration: 0.5, right: true },
    { state: "playing", duration: 4, right: true },
  ];
  expect(seen.prepared).toEqual(both);
  expect(seen.later).toEqual([normal, ...both]);
  expect(seen.forgotten.right).toBe(false);
  expect(seen.refused).toContain("above 0");
});

test("a sound is played until the one that replaces it is ready", async ({ page }) => {
  const seen = await page.evaluate(
    async ([address, one, two, three]) => {
      const { SoundEngine } = (await import(address)) as typeof Engine;
      const sounds = new SoundEngine();
      const now = () => {
        const playback = sounds.play("tune");
        const { state, duration } = playback;
        playback.stop();
        return `${state} ${duration && Math.round(duration)}`;
      };
      await sounds.load("tune", one);
      const going = sounds.play("tune", { loop: true });
      const second = sounds.load("tune", two);
      const meanwhile = now();
      await second;
      const after = now();
      const goesOn = `${going.state} ${Math.round(going.duration!)}`;

      const failed = await sounds.load("tune", new Blob(["{}"])).then(
        () => false,
        () => true
      );
      const afterFailed = now();

      // The same object, changed in place.
      Object.assign(two, structuredClone(three));
      const untouched = now();
      await sounds.load("tune", two);
      const changed = now();

      // The last one counts, however long the others take.
      let answer!: (bytes: Response) => void;
      const { fetch } = window;
      window.fetch = () => new Promise<Response>((done) => (answer = done));
      const slow = sounds.load("tune", "/slow.sound.json");
      window.fetch = fetch;
      await sounds.load("tune", one);
      answer(new Response(JSON.stringify(three)));
      await slow;
      const last = now();

      const forgotten = sounds.load("tune", three);
      sounds.unload("tune");
      await forgotten;
      const has = sounds.has("tune");
      await sounds.close();
      return {
        meanwhile,
        after,
        goesOn,
        failed,
        afterFailed,
        untouched,
        changed,
        last,
        has,
      };
    },
    [await engineAt(page), tune(1), tune(2), tune(3)] as const
  );
  expect(seen).toEqual({
    meanwhile: "playing 1",
    after: "playing 2",
    goesOn: "playing 1",
    failed: true,
    afterFailed: "playing 2",
    untouched: "playing 2",
    changed: "playing 3",
    last: "playing 1",
    has: false,
  });
});

test("the clock runs and stands still with the sound", async ({ page }) => {
  const seen = await page.evaluate(
    async ([address, notes]) => {
      const { SoundEngine } = (await import(address)) as typeof Engine;
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
      const unused = new SoundEngine().clock;
      const context = new AudioContext();
      await context.resume();
      const sounds = new SoundEngine({ context });
      await sounds.load("tune", notes);
      const before = sounds.clock;
      const playback = sounds.play("tune", { from: 1 });
      await wait(300);
      const { running, time } = sounds.clock;
      const drift = Math.abs(playback.position! - 1 - (time - before.time));
      await context.suspend();
      const held = sounds.clock;
      await wait(100);
      const later = sounds.clock;
      await sounds.close();
      return {
        unused,
        running,
        moved: time > before.time,
        drift,
        held: held.running,
        stood: later.time === held.time,
        closed: sounds.clock,
      };
    },
    [await engineAt(page), tune(3)] as const
  );
  const none = { time: 0, running: false };
  expect(seen.drift).toBeLessThan(0.05);
  expect(seen).toEqual({
    unused: none,
    running: true,
    moved: true,
    drift: seen.drift,
    held: false,
    stood: true,
    closed: none,
  });
});

test("sounds made in frames last as many of the game's", async ({ page }) => {
  const seen = await page.evaluate(
    async ([address, notes]) => {
      const { SoundEngine } = (await import(address)) as typeof Engine;
      const sounds = new SoundEngine({ frameRate: 30 });
      const at = (name: string, options?: Engine.PlayOptions) => {
        const playback = sounds.play(name, options);
        const { state, duration } = playback;
        playback.stop();
        return `${state} ${duration && Math.round(duration * 10) / 10}`;
      };
      await sounds.load("follows", { ...notes, timing: { fpsBasis: 60 } });
      await sounds.load("free", { ...notes, timing: { fpsBasis: 60, lockToFps: false } });
      await sounds.load("plain", notes);
      await sounds.load("audio", {
        channels: [new Float32Array(48000)],
        sampleRate: 48000,
        loops: false,
      });
      const slow = ["follows", "free", "plain", "audio"].map((name) => at(name));
      await sounds.prepare("follows", { rate: 4 });
      await sounds.prepare("follows", { seconds: 3 });
      await sounds.prepare("follows", { frameRate: 120 });
      const own = [{ rate: 4 }, { seconds: 3 }, { frameRate: 120 }].map((o) => at("follows", o));
      const going = sounds.play("follows", { loop: true });
      sounds.frameRate = 120;
      const changed = ["follows", "free", "plain", "audio"].map((name) => at(name));
      const goesOn = `${going.state} ${Math.round(going.duration! * 10) / 10}`;
      sounds.frameRate = 45;
      const later = at("follows");
      sounds.frameRate = undefined;
      const asMade = at("follows");
      let refused = "";
      try {
        sounds.frameRate = 0;
      } catch (error) {
        refused = (error as Error).message;
      }
      await sounds.close();
      return { slow, own, changed, goesOn, later, asMade, refused };
    },
    [await engineAt(page), tune(1)] as const
  );
  expect(seen).toEqual({
    slow: ["playing 2", "playing 1", "playing 1", "playing 1"],
    own: ["playing 0.5", "playing 3", "playing 0.5"],
    changed: ["playing 0.5", "playing 1", "playing 1", "playing 1"],
    goesOn: "playing 0.5",
    later: "playing 1.3",
    asMade: "playing 1",
    refused: "A frame rate is above 0.",
  });
});

test("looping changes while a sound plays, without a jump", async ({ page }) => {
  const seen = await page.evaluate(
    async ([address, notes]) => {
      const { SoundEngine } = (await import(address)) as typeof Engine;
      const RATE = 48_000;
      /** What is heard in 2.5 s when looping is changed at a moment. */
      const heard = async (options: Engine.PlayOptions, change?: [at: number, loop: boolean]) => {
        const context = new OfflineAudioContext(1, 2.5 * RATE, RATE);
        const sounds = new SoundEngine({ context: context as unknown as AudioContext });
        await sounds.load("tune", notes);
        const playback = sounds.play("tune", options);
        if (change) {
          void context.suspend(change[0]).then(() => {
            playback.loop = change[1];
            return context.resume();
          });
        }
        return (await context.startRendering()).getChannelData(0);
      };
      const difference = (a: Float32Array, b: Float32Array, from = 0, to = 2.5) => {
        let most = 0;
        for (let i = Math.round(from * RATE); i < to * RATE; i++)
          most = Math.max(most, Math.abs(a[i] - b[i]));
        return most;
      };
      const silence = new Float32Array(2.5 * RATE);
      const part = { start: 0.25, end: 0.75 };
      const round = await heard({ loop: true });
      const roundPart = await heard({ loop: true, ...part });
      const on = await heard({}, [0.5, true]);
      const onPart = await heard(part, [0.25, true]);
      const off = await heard({ loop: true }, [1.25, false]);
      const offPart = await heard({ loop: true, ...part }, [0.75, false]);
      return {
        loud: difference(round, silence, 2, 2.5),
        on: difference(on, round),
        onPart: difference(onPart, roundPart),
        off: difference(off, round, 0, 2),
        offPart: difference(offPart, roundPart, 0, 1),
        after: difference(off, silence, 2.05, 2.5),
        afterPart: difference(offPart, silence, 1.05, 2.5),
      };
    },
    [await engineAt(page), tune(1)] as const
  );
  expect(seen.loud).toBeGreaterThan(0.1);
  for (const key of ["on", "onPart", "off", "offPart", "after", "afterPart"] as const) {
    expect(seen[key], key).toBeLessThan(0.002);
  }
});

test("sounds share waves by name, their own first", async ({ page }) => {
  const seen = await page.evaluate(
    async ([address, notes]) => {
      const { SoundEngine } = (await import(address)) as typeof Engine;
      const context = new AudioContext();
      const shared = [0, 0, 0, 15, 15, 0, 15, 15];
      const own = [15, 0];
      const bell = { real: [0, 0, 0], imag: [0, 1, 0.5] };
      const using = (wave: string, waves: Partial<SoundAsset> = {}) =>
        ({
          ...notes,
          ...waves,
          tracks: (notes as Extract<SoundAsset, { kind: "sequence" }>).tracks.map((track) => ({
            ...track,
            wave,
          })),
        }) as SoundAsset;
      /** The samples a sound is played with, as a number. */
      const print = async (sounds: Engine.SoundEngine, sound: string) => {
        const made: AudioBuffer[] = [];
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
          if (this.context === context) made.push(this.buffer!);
          start.apply(this, args);
        };
        const playback = sounds.play(sound);
        const late = playback.state === "loading";
        while (playback.state === "loading") await new Promise((done) => setTimeout(done, 5));
        playback.stop();
        AudioBufferSourceNode.prototype.start = start;
        const sum = made[0]
          .getChannelData(0)
          .reduce((all, v, i) => all + Math.abs(v) * (1 + (i % 97)), 0);
        return { sum: Math.round(sum), late };
      };
      const alone = new SoundEngine({ context });
      await alone.load("shared", using("organ", { customWaves: { organ: shared } }));
      await alone.load("own", using("organ", { customWaves: { organ: own } }));
      await alone.load("bell", using("bell", { harmonicWaves: { bell } }));
      await alone.load("soft", using("soft"));
      const wanted = {
        shared: await print(alone, "shared"),
        own: await print(alone, "own"),
        bell: await print(alone, "bell"),
        soft: await print(alone, "soft"),
      };

      const sounds = new SoundEngine({ context });
      sounds.addWaves({ organ: shared });
      await sounds.load("shared", using("organ"));
      await sounds.load("own", using("organ", { customWaves: { organ: own } }));
      await sounds.load("bell", using("bell"));
      await sounds.load("soft", using("soft"));
      const before = await print(sounds, "bell");
      // Added late: only what uses it is made anew.
      sounds.addWaves({ bell });
      const untouched = await print(sounds, "shared");
      const got = {
        shared: untouched,
        own: await print(sounds, "own"),
        bell: { ...(await print(sounds, "bell")), late: false },
        soft: await print(sounds, "soft"),
      };
      let refused = "";
      try {
        sounds.addWaves({ loud: [0, 99] });
      } catch (error) {
        refused = (error as Error).message;
      }
      await context.close();
      return { wanted, before, got, refused };
    },
    [await engineAt(page), tune(0.5)] as const
  );
  const { wanted } = seen;
  expect(new Set(Object.values(wanted).map((w) => w.sum)).size).toBe(4);
  expect(seen.before).toEqual(wanted.soft);
  expect(seen.got).toEqual(wanted);
  expect(seen.refused).toContain('The wave "loud"');
});

test("what plays follows the frame rate from where it is", async ({ page }) => {
  const seen = await page.evaluate(
    async ([address, notes]) => {
      const { SoundEngine } = (await import(address)) as typeof Engine;
      const RATE = 48_000;
      const SECONDS = 2;
      /** When the ticks of the sound are heard, in hundredths of a second. */
      const ticks = async (
        frameRate: number,
        options: Engine.PlayOptions,
        ...changes: ((sounds: Engine.SoundEngine) => Promise<void> | void)[]
      ) => {
        const context = new OfflineAudioContext(1, SECONDS * RATE, RATE);
        const sounds = new SoundEngine({
          context: context as unknown as AudioContext,
          frameRate,
        });
        await sounds.load("ticks", notes);
        sounds.play("ticks", options);
        changes.forEach((change, i) => {
          void context
            .suspend(0.36 + i / 10)
            .then(() => change(sounds))
            .then(() => context.resume());
        });
        const samples = (await context.startRendering()).getChannelData(0);
        const found: number[] = [];
        for (let i = 0, quiet = RATE; i < samples.length; i++) {
          if (Math.abs(samples[i]) < 0.02) quiet++;
          else {
            if (quiet > RATE * 0.02) found.push(Math.round((i / RATE) * 100) / 100);
            quiet = 0;
          }
        }
        return found;
      };
      const settled = () => new Promise<void>((done) => setTimeout(done, 400));
      const slower = async (sounds: Engine.SoundEngine) => {
        sounds.frameRate = 30;
        await settled();
      };
      let renderings = 0;
      const { startRendering } = OfflineAudioContext.prototype;
      const slider = async (sounds: Engine.SoundEngine) => {
        OfflineAudioContext.prototype.startRendering = function () {
          renderings++;
          return startRendering.call(this);
        };
        for (let rate = 58; rate >= 30; rate--) sounds.frameRate = rate;
        await settled();
        OfflineAudioContext.prototype.startRendering = startRendering;
      };
      return {
        asMade: await ticks(60, {}),
        half: await ticks(60, {}, slower),
        looped: await ticks(60, { loop: true }, slower),
        slid: await ticks(60, {}, slider),
        twice: await ticks(60, {}, (sounds) => void (sounds.frameRate = 45), slower),
        renderings,
        own: await ticks(60, { frameRate: 60 }, slower),
        // Asked for at a speed there is no sample of yet.
        unready: await ticks(60, { rate: 0.5 }, settled),
      };
    },
    [await engineAt(page), ticking] as const
  );
  const near = (found: number[], wanted: number[]) => {
    expect(found, found.join()).toHaveLength(wanted.length);
    wanted.forEach((at, i) => expect(Math.abs(found[i] - at), found.join()).toBeLessThan(0.025));
  };
  const made = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7];
  near(seen.asMade, made);
  // From 0.36 on, every tick comes after twice the time.
  const half = [0, 0.1, 0.2, 0.3, 0.44, 0.64, 0.84, 1.04];
  near(seen.half, half);
  near(seen.slid, half);
  near(seen.looped, [...half, 1.24, 1.44, 1.64, 1.84]);
  // 0.1 s at three quarters, then half: it is where it should be, however late its samples were.
  near(seen.twice, [0, 0.1, 0.2, 0.3, 0.41, 0.59, 0.79, 0.99]);
  near(seen.own, made);
  expect(seen.renderings).toBeLessThan(8);
  near(
    seen.unready.filter((at) => at > 0.38),
    [0.4, 0.6, 0.8, 1, 1.2, 1.4]
  );
});

test("what was prepared is ready at a new frame rate too", async ({ page }) => {
  const seen = await page.evaluate(
    async ([address, notes]) => {
      const { SoundEngine } = (await import(address)) as typeof Engine;
      const context = new AudioContext();
      const sounds = new SoundEngine({ context, frameRate: 60 });
      await sounds.load("ticks", notes);
      await sounds.prepare("ticks", { rate: 3 });
      const { start } = AudioBufferSourceNode.prototype;
      /** The seconds of the samples a sound begins with. */
      const begins = (options: Engine.PlayOptions) => {
        let seconds = 0;
        AudioBufferSourceNode.prototype.start = function (...args) {
          seconds = this.buffer!.duration;
          start.apply(this, args);
        };
        sounds.play("ticks", options).stop();
        AudioBufferSourceNode.prototype.start = start;
        return Math.round(seconds * 100) / 100;
      };
      const before = [begins({}), begins({ rate: 3 })];
      let made = 0;
      const { startRendering } = OfflineAudioContext.prototype;
      OfflineAudioContext.prototype.startRendering = async function () {
        const samples = await startRendering.call(this);
        made++;
        return samples;
      };
      sounds.frameRate = 30;
      // At once, though nothing is ready yet.
      const changing = begins({}) > 0;
      const until = performance.now() + 5000;
      // Both are made without being played.
      while (made < 2 && performance.now() < until)
        await new Promise((done) => setTimeout(done, 20));
      await new Promise((done) => setTimeout(done, 50));
      const after = [begins({}), begins({ rate: 3 })];
      OfflineAudioContext.prototype.startRendering = startRendering;
      await context.close();
      return { before, changing, after };
    },
    [await engineAt(page), ticking] as const
  );
  expect(seen).toEqual({ before: [0.8, 0.27], changing: true, after: [1.6, 0.53] });
});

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

/** Opens a page of the site and gives the address of the engine's source there. */
async function engineAt(page: Page): Promise<string> {
  await page.goto("./");
  return `${new URL(page.url()).pathname}@fs/${SOURCE.replaceAll("\\", "/").replace(/^\//, "")}`;
}

test("a sound prepared at another speed starts at once, and stays ready", async ({ page }) => {
  const seen = await page.evaluate(
    async ([address, notes]) => {
      const { SoundEngine } = (await import(address)) as typeof Engine;
      const sounds = new SoundEngine();
      const stateAt = (options: Engine.PlayOptions) => {
        const playback = sounds.play("tune", options);
        const { state, duration } = playback;
        playback.stop();
        return { state, duration: duration && Math.round(duration * 10) / 10 };
      };
      await sounds.load("tune", notes);
      const normal = stateAt({});
      const unprepared = stateAt({ rate: 1.6 });
      await sounds.prepare("tune", { rate: 2 });
      await sounds.prepare("tune", { seconds: 4 });
      const prepared = [stateAt({ rate: 2 }), stateAt({ seconds: 4 })];
      // More speeds than are kept unasked.
      for (const rate of [1.1, 1.2, 1.3, 1.4, 1.5, 1.7]) {
        const playback = sounds.play("tune", { rate });
        while (playback.state === "loading") await new Promise((done) => setTimeout(done, 5));
        playback.stop();
      }
      const later = [stateAt({}), stateAt({ rate: 2 }), stateAt({ seconds: 4 })];
      const forgotten = stateAt({ rate: 1.1 });
      const refused = await sounds.prepare("tune", { rate: 0 }).then(
        () => "",
        (error: Error) => error.message
      );
      await sounds.close();
      return { normal, unprepared, prepared, later, forgotten, refused };
    },
    [await engineAt(page), tune(1)] as const
  );
  expect(seen.normal).toEqual({ state: "playing", duration: 1 });
  expect(seen.unprepared.state).toBe("loading");
  const both = [
    { state: "playing", duration: 0.5 },
    { state: "playing", duration: 4 },
  ];
  expect(seen.prepared).toEqual(both);
  expect(seen.later).toEqual([{ state: "playing", duration: 1 }, ...both]);
  expect(seen.forgotten.state).toBe("loading");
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

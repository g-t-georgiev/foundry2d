# The sound engine

Plays a game's sounds in the browser: notes (`.sound.json`, made in Game Studio 2D's Sound) and audio files (WAV, MP3, OGG and whatever else the browser reads), all through the same calls. The Sound tool plays with this very engine, so a game sounds as it did there. It has no dependencies, and knows nothing of recording, cleaning or taking sounds apart: those stay in the tool.

```ts
import { SoundEngine } from "@gs2d/sound-engine";
import coin from "./sounds/coin.sound.json";

const sounds = new SoundEngine({ volume: 0.5 });

// Read beforehand, a sound starts at once.
await sounds.load("coin", coin);
await sounds.load("music", "/sounds/music.ogg");

sounds.play("coin");
const music = sounds.play("music", { loop: true, channel: "music", fadeIn: 1 });

music.pause();
music.resume();
music.stop(0.5); // fades out for half a second
await music.finished;
```

## What it plays

`load` and `play` take the address of a file, its bytes (`ArrayBuffer` or `Blob`), notes as an object, or samples (`AudioBuffer`, or `channels` of `Float32Array`). Which one a file is, the engine sees by itself. Notes may use everything the sound contract has: `harmonicWaves`, `envelope` and `noise` (list them under `features` in `gs2d.json`).

Notes are rendered once and then played as samples. The first `play` of notes that weren't loaded therefore starts a moment later. At a new speed they start at once, at the closest speed there is, and move to the right one as soon as it is ready, a fraction of a second later. Prepare a speed to have it right from the start:

```ts
await sounds.prepare("music", { rate: 1.5 }); // or { seconds: 4 }
sounds.play("music", { rate: 1.5 }); // at once
```

Loading a name again replaces its sound. Until the new one is ready the old one is played, and it stays if the new one can't be read. What plays already goes on; start it anew if it should change. The new sound's speeds are prepared anew too.

`prepare`, and playing the old sound meanwhile, came with version 1.1.0.

## Playing

`play(sound, options)` returns the playback at once:

| Option         |                                                                 |
| -------------- | --------------------------------------------------------------- |
| `volume`       | 1, unless said                                                  |
| `loop`         | over and over; notes made as a loop are one anyway              |
| `from`         | seconds to begin at, as heard: at twice the rate, half as many  |
| `start`, `end` | the part that is heard                                          |
| `rate`         | how fast; notes keep their pitch, audio gets higher when faster |
| `frameRate`    | the game's frames a second, for this sound alone (see below)    |
| `seconds`      | how long the whole sound is to take, at rate 1                  |
| `channel`      | a name to stop, pause or resume it by                           |
| `replace`      | ends what else plays on the channel                             |
| `fadeIn`       | seconds                                                         |

A playback has `state` (`loading`, `playing`, `paused`, `ended`), `position`, `duration`, `volume`, `loop`, `pause()`, `resume()`, `stop(fadeOut)` and the promise `finished`, which fails if the sound couldn't be read.

The engine has `volume`, `muted`, `playing(channel)`, and `stop`, `pause` and `resume` for a channel or for everything. Browsers hold sound back until a key or button is pressed: call `unlock()` then. `close()` ends it.

Whether a sound is played over and over is in its notes, and `play` can say otherwise, both ways. From version 1.2.0 on a playback's `loop` can also be changed while it plays: it goes on from where it is, to its end or round again.

## Waves for several sounds

Notes bring the waves they use along. From version 1.2.0 on they can also share some by name, as levels from 0 to 15 or as harmonics:

```ts
sounds.addWaves({
  organ: [8, 12, 15, 12, 8, 4, 0, 4],
  bell: { real: [0, 0, 0], imag: [0, 1, 0.5] },
});
```

A sound's own wave of that name comes first, then the shared one, then the built-in one. Add them before loading the sounds that use them.

## Keeping in step with the game

The game's time leads, and the sounds follow it (from version 1.2.0).

**The frame rate.** Tell the engine how many frames the game runs a second, and sounds made in a game's frames last as many of the game's, at the same pitch:

```ts
const sounds = new SoundEngine({ frameRate: 60 });
sounds.frameRate = 30; // half speed: the sounds take twice as long from here on
sounds.play("siren", { frameRate: 120 }); // or for one sound
```

- **Which sounds follow:** notes with a `timing`, unless its `lockToFps` is `false`. In Sound, give the sound a game's frames. Other notes and audio files play as they are; use `rate` for those.
- **Change it whenever the game's speed changes,** as often as you like: a slider may. What plays goes on at the new speed from where it is, and the loaded sounds are made ready for it by themselves. That takes a moment; until then they are heard at the closest speed there is, and then go on where they should be. What was made for rates no longer used is dropped.
- **With the others:** `rate` multiplies it, so 2 is twice as fast at any frame rate. `seconds` goes before the frame rate, and `rate` multiplies that too. A sound's own `frameRate` or `seconds` stays when the engine's changes.
- Without a frame rate every sound plays as it was made.

**The clock.** `clock` has the seconds sound has run (`time`) and whether it is `running`; both stand still while the browser holds sound back. Start the sound where the scene is, and again when the two have drifted apart, as after a hidden tab or a pause:

```ts
let startedAt: number | null = null; // when the scene's first second was, on the sound's clock

function follow(sceneSeconds: number) {
  const { time, running } = sounds.clock;
  if (startedAt !== null && (!running || Math.abs(time - startedAt - sceneSeconds) < 0.15)) return;
  sounds.play("scene", { channel: "scene", replace: true, from: sceneSeconds });
  startedAt = time - sceneSeconds;
}
```

## Using it in another game

Every [release of Game Studio 2D](https://github.com/g-t-georgiev/game-studio-2d/releases) from 0.4.0 on has it as a `.tgz` file named after the engine's own version, which 0.4.1 has as 1.1.0. Give your package manager the file's address, or download it and give the file:

```bash
bun add https://github.com/g-t-georgiev/game-studio-2d/releases/download/v0.4.1/gs2d-sound-engine-1.1.0.tgz
```

npm, pnpm and Yarn take it the same way. Your lock file then keeps that very version; a newer one is a newer address.

To build it from the source instead, `vp run build:engine` writes `build/sound-engine`: one JavaScript file with its types.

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

Notes are rendered once and then played as samples. The first `play` of notes that weren't loaded therefore starts a moment later.

## Playing

`play(sound, options)` returns the playback at once:

| Option         |                                                                 |
| -------------- | --------------------------------------------------------------- |
| `volume`       | 1, unless said                                                  |
| `loop`         | over and over; notes made as a loop are one anyway              |
| `from`         | seconds into the sound to begin at                              |
| `start`, `end` | the part that is heard                                          |
| `rate`         | how fast; notes keep their pitch, audio gets higher when faster |
| `seconds`      | instead of `rate`: how long the whole sound is to take          |
| `channel`      | a name to stop, pause or resume it by                           |
| `replace`      | ends what else plays on the channel                             |
| `fadeIn`       | seconds                                                         |

A playback has `state` (`loading`, `playing`, `paused`, `ended`), `position`, `duration`, `volume`, `pause()`, `resume()`, `stop(fadeOut)` and the promise `finished`, which fails if the sound couldn't be read.

The engine has `volume`, `muted`, `playing(channel)`, and `stop`, `pause` and `resume` for a channel or for everything. Browsers hold sound back until a key or button is pressed: call `unlock()` then. `close()` ends it.

## Using it in another game

Every [release of Game Studio 2D](https://github.com/g-t-georgiev/game-studio-2d/releases) from 0.4.0 on has it as `gs2d-sound-engine-1.0.0.tgz` (with the engine's own version). Give your package manager the file's address, or download it and give the file:

```bash
bun add https://github.com/g-t-georgiev/game-studio-2d/releases/download/v0.4.0/gs2d-sound-engine-1.0.0.tgz
```

npm, pnpm and Yarn take it the same way. Your lock file then keeps that very version; a newer one is a newer address.

To build it from the source instead, `vp run build:engine` writes `build/sound-engine`: one JavaScript file with its types.

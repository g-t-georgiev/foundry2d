# Sounds in a game

## Notes or audio

A sound can go to a game in two ways:

- **Notes** (`.sound.json`): a small text file the game's own sound engine plays. The game can speed it up or change it while it runs. It needs an engine that reads these files.
- **Audio** (`.wav`, `.ogg` or `.mp3`): the finished sound, which every engine plays. OGG and MP3 files are about a tenth the size and sound alike; nearly everything plays MP3, while some older engines and Safari versions refuse OGG with Opus inside, which is what Sound writes. Loops are cut so that the end meets the start; use WAV for them, because the small ones change the sound a little at its ends.

**Export** in the toolbar writes either one to your disk. The work file (`.gs2dsound`) keeps the sound itself; games don't read it.

## A game's sounds

Open Sound from the game's window in the studio, and the list on the left shows the sounds the game has. **▶** plays one. A click opens it:

- A sound with a **work file** opens that.
- A sound the game only has as **notes** opens as a copy. The first **Save** asks where its work file goes; keep it in the game's work files folder.
- An **audio file** opens as a [recording](03-recordings.md), whole, to trim or cut. Its first **Save** asks for its work file too.
- The sounds cut out of one recording are listed each by itself, and open the same work file.

## Sound sets

A sound set is another version of a game's sounds, to switch to like a skin: an arcade one, a soft one, one for a holiday. A set holds only the sounds that are different in it; the rest stay the game's own.

The game says in its `gs2d.json` where its sets go, and its code decides when to use one:

```json
"assets": {
  "sound": { "dir": "assets/sounds", "sets": "assets/sounds/sets" }
}
```

To make one:

1. Open one of the game's sounds, and type the set's name in **Set**, at the bottom of the panel. The sound lets go of its file, so the game's own stays as it is.
2. Change it, and save it. The first **Save** asks where its work file goes; keep it in the game's work files folder. The game gets it as `assets/sounds/sets/arcade/coin.sound.json`.
3. Above the list on the left you can now choose what it shows: **The game's own** sounds, or a set. In a set, sounds marked **the game's** have no version of their own yet; a click makes one.

In the game, load its own sounds first, and then those of the chosen set over them by the same names.

## Saving into the game

When a work file inside the game's folder is saved, the game's file is written too, under the sound's **File name**. **Send to game**, in the menu of **Export**, does the same for a sound that isn't saved there.

A sound with a work file is changed there: every save writes the game's file anew, and a change made to it by hand is lost. The work file belongs to the sound with the same **File name**, whatever the work file itself is called. More in [Work files and game files](../01-getting-started/04-game-manifest.md#work-files-and-game-files).

The game says in its `gs2d.json` which files it reads, the one it likes best first:

```json
"contracts": {
  "sound": { "version": 1, "features": ["envelope"], "formats": ["json", "wav"] }
}
```

Without `formats` it reads notes. **Written as** in the panel picks one for this sound; **What it reads** takes the first that can hold it. A recording stays audio when the game reads any, and becomes notes when it reads only those. A sound may use things the game's engine can't play (a **Loudness** other than flat, or noise): the panel says so, and a game that also reads audio gets the audio file instead.

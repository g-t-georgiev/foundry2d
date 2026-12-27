# Sounds in a game

## Notes or audio

A sound can go to a game in two ways:

- **Notes** (`.sound.json`): a small text file the game's own sound engine plays. The game can speed it up or change it while it runs. It needs an engine that reads these files.
- **Audio** (`.wav`): the finished sound, which every engine plays. Loops are cut so that the end meets the start.

**Export** in the toolbar writes either one to your disk. The work file (`.gs2dsound`) keeps the sound itself; games don't read it.

## A game's sounds

Open Sound from the game's window in the studio, and the list on the left shows the sounds the game has. **▶** plays one. A click opens it:

- A sound with a **work file** opens that.
- A sound the game only has as **notes** opens as a copy. The first **Save** asks where its work file goes; keep it in the game's work files folder.
- **Audio files** only play for now.

## Saving into the game

When a work file inside the game's folder is saved, the game's file is written too, under the sound's **File name**. **Send to game**, in the menu of **Export**, does the same for a sound that isn't saved there.

The game says in its `gs2d.json` which files it reads, the one it likes best first:

```json
"contracts": {
  "sound": { "version": 1, "features": ["envelope"], "formats": ["json", "wav"] }
}
```

Without `formats` it reads notes. **Written as** in the panel picks one for this sound; **What it reads** takes the first that can hold it. A sound may use things the game's engine can't play (a **Loudness** other than flat, or noise): the panel says so, and a game that also reads audio gets the audio file instead.

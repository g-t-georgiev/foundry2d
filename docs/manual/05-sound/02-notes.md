# Notes, tracks and waves

## Notes

- **Select (V):** drag a note to move it in time and pitch, or its right end to make it longer or shorter. **Shift** and a click add a note to the chosen ones; they move together.
- **Draw (D):** drag from left to right to add a note to the chosen track.
- **Bend (B):** a note's pitch can slide. Click a note to choose it, then click on it to add a point and drag that up or down. A double-click removes a point.

With **Snap** on, pitches keep to the notes of a piano; hold **Alt** while you drag to go in between.

The strip at the bottom shows the loudness of each note: drag a line up or down. The keyboard does it all too: `,` and `.` choose a note, the arrow keys move it, **Ctrl+D** repeats it after itself (see [Keyboard shortcuts](06-shortcuts.md)).

The wheel goes along the sound, **Ctrl** and the wheel zoom, and **Fit** (F) shows all of it.

## The chosen note

The panel shows the note in numbers: when it starts, how long it lasts, its pitch (**From** and **To** when it slides) and its **Level**. **Fade out** is how long its end takes to go silent: a few hundredths of a second avoid a click. **Loudness** changes it along the way: **Fade out**, **Fade in**, or **Pluck**, loud at first and then soft.

**Smooth the bend** evens out small jumps in a note's pitch, which notes made from a recording often have; click it again for more.

With several notes chosen, level, fade and loudness change for all of them where they are shown.

## Tracks

Tracks play at the same time. Click one in the **Mixer** to work on it; its slider changes the level of the whole track. A track plays **Tones** or **Noise**: noise makes hits, wind and explosions. **Around** is the pitch the noise is centred on, and a higher **Narrow** makes it sound more like a tone.

Under **Track**, the buttons **−8ve**, **−1**, **+1** and **+8ve** move all its notes by an octave or a semitone. **On its own…** goes on with that track alone, as a new sound.

## Waves

The wave is what a tone sounds like: **soft**, **buzz**, **rasp** or **pulse**. **Draw your own…** starts a new one from the wave in use; draw on it with the pointer while the sound repeats to hear it change.

## Loops and sirens

- **Repeats its notes:** the notes start again after **Repeats every**. A note that is still going then is left to end, as in the game.
- **Siren:** one tone without notes. **Swings** says how it goes between **Lowest** and **Highest**, and **Once up and down** how long that takes.

## A game's frames

A sound that has to end together with an animation can count in the game's frames. **Follows**, under **Sound**, says how many there are in a second: 60, 60.6 as in the old arcade machines, 120, or another rate. The sound doesn't change by that; the panel shows how many frames it lasts, and by how much it misses a whole one. **Fit to frames** then moves every start and end to a whole frame.

## As text

**As text…**, under **Sound**, shows the sound as its `.sound.json` file has it, and says when something in it is wrong or most likely not meant, such as a wave that isn't there.

# Recordings

A recording is made in Sound or opened from a file. Either way it is cut up, cleaned and exported the same.

## Recording

**Record…** (bottom left, or **R**) opens a small window:

1. Choose what to record from: a **microphone**, or **what this computer plays** (in the desktop app on Windows): a video, another program, another game. Everything that plays is recorded, so close what you don't want to hear.
2. **Record** starts it. The bar shows how loud it is; when it reaches the end, the sound is cut off, so go further from the microphone or turn it down.
3. **Stop** ends it and opens what was heard, with its sounds found. After four minutes it stops by itself.

The first time, the system or the studio may ask whether it may use the microphone. If it stays silent on Windows, look in **Settings → Privacy & security → Microphone** whether desktop apps may use it. Nothing is recorded before you press **Record**, and closing the window throws the recording away.

Only record what you may use: sounds from films, music and other games usually belong to somebody.

## Opening a file

**From a file…** (bottom left) opens an audio file: WAV, OGG, MP3, FLAC and whatever else the system can play, up to ten minutes. A file dropped on the window does the same. You work on a copy: the file itself never changes.

![A recording with the sounds found in it](../../images/sound-recording.png)

## Cutting

When there is more than one sound in the recording, separated by silence, Sound finds them and marks each with a box. Each box becomes a sound of its own.

- **Drag an edge** of a box to change where the sound starts or ends. That is also how a single sound is trimmed.
- **Drag over an empty part** to cut out another sound.
- **Split here (S)** cuts the sound in two at the red line; click in the picture to put the line there.
- **Join with next (J)** makes one sound of the chosen one and the one after it.
- **Delete** removes the chosen box; the recording stays whole underneath.
- `,` and `.` choose a sound, the left and right arrows move its start, and with **Shift** its end.

**Play** plays the chosen sound from the red line to its end; outside the boxes it plays on to the end of the recording.

The list in the panel names the sounds: a sound's file in the game gets its name. Only ticked ones are exported.

## When it finds too many, or too few

Under **Finding sounds**:

- **Silence is** says how quiet silence is. **Found by itself** follows the recording's own hiss; pick a higher limit (−24 dB) for a noisy recording, a lower one (−54 dB) for a very quiet one.
- **Pause** is the shortest silence between two sounds. Raise it to keep a tune with gaps in one piece.
- **Find sounds** cuts the recording again that way. **One sound** takes all of it as one.

Both replace the boxes; **Undo** brings the old ones back.

## Cleaning up

Under **Clean up**. The recording itself stays as it is: everything here can be changed or taken back later, also after saving.

- **Remove noise** takes out hiss and hum that go on all the time. Sound learns what the noise is like from the quietest part, marked yellow below the picture. **Strength** says how much goes; too much makes a sound dull.
- **Learn noise from the chosen part** is for when it finds no such part, or the wrong one: drag over a stretch with nothing but noise in it, click the button, then delete that box.
- **Loudness: Evened out** makes the sounds of all your recordings about equally loud (−18 LUFS). **As loud as it goes** raises each sound to just below the limit.
- **Trim silence** moves the edges of every box to where its sound is heard.
- **Play the original** plays the chosen part as it was recorded, to compare.

**Fade in** and **Fade out**, under **Chosen**, let a sound swell or die away; yellow lines in its box show them.

## Turning it into notes

The lower picture shows the chosen sound's pitch as it was heard (grey) and the notes made from it (in colour). **Play as notes** lets you compare them. **Edit its notes** goes on with those notes as a new sound, which you can change like any other (see [Notes, tracks and waves](02-notes.md)); save the recording first if you want to keep it.

This works best with one voice at a time, such as chip sounds, whistles and beeps. Something that swings evenly becomes a siren, a hiss becomes noise. Parts longer than a minute show no notes. Speech and full music come out only roughly: keep those as audio.

## Saving and exporting

The work file (`.gs2dsound`) keeps the whole recording with its boxes, so you can cut it again later.

**Export OGG** and **Export MP3** make files about a tenth the size of WAV. Several sounds are exported together as a `.zip`. A recording that wasn't cut or cleaned is exported in its own format exactly as it came. A game gets a file for each ticked sound whenever the work file is saved in its folder (see [Sounds in a game](04-games.md)).

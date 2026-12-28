# Recordings

A recording is made in Sound or opened from a file. Either way it is cut up, cleaned and exported the same.

## Recording

**Record…** (bottom left, or **R**) opens a small window:

1. Choose what to record from: a **microphone**, or **what this computer plays**: a video, another program, another game. Everything that plays is recorded, so close what you don't want to hear, or record **one program alone**: the desktop app on Windows lists the programs that play something, or did since they started. A browser counts as one program, with all its tabs. A game that runs in the studio's window is listed as **Game Studio 2D**. A program that isn't there yet appears once it has played a sound and you come back to the studio.
2. **Record** starts it. The bar shows how loud it is; when it reaches the end, the sound is cut off, so go further from the microphone or turn it down.
3. **Pause** leaves out what comes until **Go on**, for example while a game loads. **Stop** ends it and opens what was heard, with its sounds found. After four minutes it stops by itself.

**What this computer plays** is there in the desktop app on Windows, which records at once, and in a browser that can share the screen, which first asks what to share:

- Pick a **tab** to hear only that one, or the **whole screen** to hear everything (on Windows), and turn on its audio in the same window. A single window mostly has no sound to share.
- Chrome and Edge can do this. Firefox and Safari share a picture without its sound, and Sound then says so.
- The browser insists on sharing a picture too; Sound doesn't record it. **Stop**, or the browser's own **Stop sharing**, ends both.

The first time, the system or the studio may ask whether it may use the microphone. If it stays silent on Windows, look in **Settings → Privacy & security → Microphone** whether desktop apps may use it. Nothing is recorded before you press **Record**, and closing the window throws the recording away.

**Small window** shrinks the recorder to a strip that stays above all other windows, so that you can start and stop it while a game or a video fills the screen. **Large again** brings Sound back, and so does stopping. In a browser, Chrome and Edge can do this.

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

**Play** plays the chosen sound from the red line to its end; outside the boxes it plays on to the end of the recording. **Pause (P)** stops and leaves the red line there, so that **Play** goes on from it.

The list in the panel names the sounds: a sound's file in the game gets its name. Only ticked ones are exported.

## When it finds too many, or too few

Under **Finding sounds**:

- **Silence is** says how quiet silence is. **Found by itself** follows the recording's own hiss; pick a higher limit (−24 dB) for a noisy recording, a lower one (−54 dB) for a very quiet one.
- **A pause** normally **joins what sounds alike**: the notes of a tune stay one sound over their short rests, while the same effect heard twice stays two. Choose a length instead, and every pause that long ends a sound, whatever it sounds like.
- **Find sounds** cuts the recording again that way. **One sound** takes all of it as one.

Both replace the boxes; **Undo** brings the old ones back.

## Sounds heard at the same time

**Take apart…** under **Finding sounds** shows the chosen box as a map of its tones and noises, on which you pick what belongs together (see [Taking sounds apart, and mixing them](04-mixing.md)).

## Cleaning up

Under **Clean up**. The recording itself stays as it is: everything here can be changed or taken back later, also after saving.

- **Remove noise** takes out hiss and hum that go on all the time. Sound learns what the noise is like from the quietest part, marked yellow below the picture. **Strength** says how much goes; too much makes a sound dull.
- **Cut below** and **Cut above** take out all pitches lower or higher than that: rumble below 100 Hz, hiss above 10,000 Hz, or everything around one sound. 0 leaves them in.
- **Learn noise from the chosen part** is for when it finds no such part, or the wrong one: drag over a stretch with nothing but noise in it, click the button, then delete that box.
- **Loudness: Evened out** makes the sounds of all your recordings about equally loud (−18 LUFS). **As loud as it goes** raises each sound to just below the limit.
- **Trim silence** moves the edges of every box to where its sound is heard.
- **Play the original** plays the chosen part as it was recorded, to compare.

**Fade in** and **Fade out**, under **Chosen**, let a sound swell or die away; yellow lines in its box show them.

## Turning it into notes

The lower picture shows the chosen sound's pitch as it was heard (grey) and the notes made from it (in colour). **Play as notes** lets you compare them. **Edit its notes** goes on with those notes as a new sound, which you can change like any other (see [Notes, tracks and waves](02-notes.md)); save the recording first if you want to keep it.

The panel says how much the notes sound like the recording, and how large they are. **Follow it** says how closely they should:

- **As needed** writes down the melody alone when that already sounds at least 90% like it (chip sounds, whistles, sirens), and otherwise follows closely.
- **Its melody only** is small and easy to change, but a rich sound loses its character.
- **Closely** writes down every tone that is heard, each with its own bends and swells, and noise for the rest. It takes 20 to 130 KB a second.
- **As closely as they can** comes closer still, at up to 400 KB a second. That is more than the audio itself: it is for when you want to change the sound, not for saving space.

**Harmonics** shows what the tones are made of: the first sixteen harmonics of the recording beside those of the wave its melody is played on. The nearer the pairs, the more alike they sound. **Melody on** picks another wave: one of the four every engine has, each with how alike it is, or the recording's own.

100% is never reached: two hisses that sound the same to you are about 88% alike. Close notes need an engine that plays `harmonicWaves`, `envelope` and `noise` (in the game's `gs2d.json`). A game without them gets the melody, and the panel says so; for the sound as it was recorded, give such a game audio. Parts longer than a minute get no notes; export them as audio.

## Saving and exporting

The work file (`.gs2dsound`) keeps the whole recording with its boxes, so you can cut it again later.

**Export OGG** and **Export MP3** make files about a tenth the size of WAV. Several sounds are exported together as a `.zip`. A recording that wasn't cut or cleaned is exported in its own format exactly as it came. A game gets a file for each ticked sound whenever the work file is saved in its folder (see [Sounds in a game](05-games.md)).

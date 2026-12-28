# Taking sounds apart, and mixing them

Silence can't tell sounds apart that overlap, such as effects over a siren or over music. Sound can take them apart, and it can put sounds together. The one is the other backwards: what you take apart gets lanes in a mix, and the lanes together are the recording again.

## The map

Open or record what you want to take apart, choose the box it is in, and click **Take apart…** under **Finding sounds**. A few seconds at a time work best; a minute is the most.

The map shows the recording over time (left to right) and pitch (bottom to top). The grey picture behind is everything that is heard. On it lie the **pieces** the studio found:

- **Lines** are tones. A rich sound has several above each other that move alike.
- **Boxes** are noise: hisses, clicks, explosions.

Each sound has a colour. The studio guesses what belongs together: what goes on **underneath** (a siren or music, also when it changes and comes back), what starts together, moves together, and sounds alike. It often guesses wrong, because it doesn't know the game. Your ear has the last word:

1. **Play** each sound in the list (▶), and listen for what doesn't belong in it.
2. **Click** a piece on the map to choose it; a **double-click** chooses its whole note. **Drag** over several. **Shift** adds more, or lets go of one.
3. **Choose alike** adds every note that sounds like the chosen ones, for an effect that is heard many times.
4. **Move here**, beside a sound, moves what is chosen into it. **New sound (N)** makes a sound of it, and **Leave out (Delete)** takes it out of all of them. The number keys 1 to 9 move it, too.

**Area (A)** chooses a stretch of time and pitch instead of pieces: everything heard in it goes to the one sound you move it to. Use it where the studio found no piece.

**Find** says whether the studio looks for fewer or more sounds; it guesses anew, and **Undo** brings your own work back. Name the sounds, and untick those you don't want.

- **Add** puts the sounds after the recording, each with a box of its own, to export or to turn into notes.
- **Mix…** gives each a lane. **The rest** is what no sound took, so nothing is lost.

A quiet sound at the same pitch as a loud one stays partly inside it: no way of listening can part the two entirely. When you can, record the sounds one at a time, for example with the game's music turned off.

### Music

**Split music…**, under the sounds, takes a piece of music apart into **Drums**, **Bass**, **Voice** and **The rest**, each in a lane of a mix, with a model that was trained on songs. All lanes together are the recording again, and a lane can be taken apart further on the map.

- The model (HT-Demucs, by Meta, MIT licence) isn't part of the studio. The first time, Sound asks whether to download it: 166 MB from huggingface.co. After that it works offline. Your recordings never leave your computer.
- It needs about 1.5 GB of free memory, and several times as long as the music lasts: four minutes for 36 seconds on a small laptop. **Stop** ends it.
- It knows instruments and singing, not a game's sounds. A siren over a tune comes out well, as **Voice**. Effects over a siren stay mixed: use the map for those.
- The studio's **Settings**, **Remove the model for music**, gives the space back.

## The mix

A mix has a lane for every sound. There are several ways to begin one:

- **Mix…** on the map.
- **Mix…** in the panel of a sound or a recording; the ticked sounds get lanes.
- **From a file…** with several files at once: audio, `.sound.json` and `.gs2dsound`. While a mix is open, every file you open joins it.
- The template **Mix**, which is empty.

In the picture:

- **Drag a lane** to move its sound. It catches at other sounds' edges and at the red line; hold **Alt** to move it freely.
- **Drag an edge** to trim it, and the yellow corners to let it swell or die away.
- **Split here (S)** cuts the lane at the red line.

In the panel, each lane has its level, **M** (not heard, and not exported) and **S** (only this one, while you listen). For the chosen lane:

- **Times** repeats it, such as a siren under everything else. **Speed** makes it faster and higher.
- **Side** moves it to one ear. **Low**, **Middle** and **High** make those pitches louder or quieter.
- **Take apart…** puts what is found in its place, and **Edit…** opens it as a sound of its own.

**Blend into a recording…** makes one recording of the mix, to clean, cut or turn into notes.

The work file keeps every lane with its whole sound, so all of this can be changed later. A game gets the mix as one audio file.

# Letting an AI agent work on your game

An AI agent, such as Claude Code, can read and change your game's levels, drawings and sounds through the studio's **MCP server**. MCP is the way such agents use other programs. The server works on the files themselves, so neither the studio nor LDtk or Aseprite has to be open. If you allow it, an agent can also work in the studio [as it is open on your screen](#let-it-work-in-the-open-studio).

## Connect an agent

1. In this repository, run `vp run build:mcp`. It writes one file, `build/mcp/gs2d-mcp.mjs`, which needs only Node.js 22 or newer.
2. Tell the agent's program to start it with your game's folder. For Claude Code, in the game's folder:

   ```
   claude mcp add game-studio-2d -- node <this repository>/build/mcp/gs2d-mcp.mjs <your game's folder>
   ```

3. Ask the agent for something small, such as "show me the level". It should answer with a picture.

After an update of the studio, run `vp run build:mcp` again and restart the agent's program.

## What the agent can do

| Tools                                                                                  | For                                                                            |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `game_files`, `game_check`, `game_pack`                                                | The game's files, its check against `gs2d.json`, packing its drawings          |
| `level_read`, `level_picture`, `level_edit`                                            | LDtk levels: cells, entities, fields, whole levels                             |
| `drawing_read`, `drawing_picture`, `drawing_create`, `drawing_edit`, `drawing_save_as` | Aseprite and Piskel drawings and PNG images: pixels, frames, layers and tags   |
| `sound_read`, `sound_picture`, `sound_create`, `sound_edit`, `sound_send`              | Sounds made of notes: tracks, notes, waves, and the game's `.sound.json` files |
| `program_open`                                                                         | Opening a file on your screen in Aseprite, LDtk or Paint                       |

Changes to a level leave the rest of the file as LDtk wrote it. A drawing with something the server can't write, such as groups or blend modes, isn't changed; the agent is told why.

An agent **can't hear**. It sees a sound's notes as a picture and as numbers, so listen to what it makes. It can read which sounds are cut out of a recording, but only you change recordings. Sending a sound as audio (WAV, OGG, MP3) needs the open studio.

## Let it work in the open studio

In the desktop app, open **Settings**, and under **AI agents** turn on **Let AI agents work in the open studio**. It is off until you do. Then an agent with this server can also use:

| Tools                            | For                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------- |
| `studio_state`, `studio_look`    | What the studio's windows have open, and a picture of a window, with the running game in it |
| `studio_open`                    | Opening your game, one of its work files, or an empty tool                                  |
| `studio_game`                    | Starting and stopping the game, showing it, playing a level                                 |
| `studio_drawing`, `studio_draw`  | The drawing open in Pixel or Piskel, with its unsaved changes                               |
| `studio_pack`, `studio_sheet`    | The pack open in Packer: its settings, its images, its sheets                               |
| `studio_sound`, `studio_compose` | The sound open in Sound, how loud it is, and changes to its notes                           |
| `studio_do`                      | Undo, redo, save, send to the game, and play a sound to you                                 |

- What it draws appears in your window as **one step you can undo** with **Ctrl+Z**, and isn't saved until you or the agent save it. If you drew something in the meantime, its change is refused and it has to look again.
- It works in the windows of **its own game**, not in those of other games you have open.
- The studio still asks **you** before it runs a game for the first time. A game must have been opened by you once before an agent can open it.
- Only programs on **this computer**, run by you, get in. Turn the setting off to shut them out at once.

## Keep control

- The agent reaches **only the game's folder**, and in it no hidden folders and no `node_modules`.
- Its changes go **straight into the files**. Keep the game in Git, so you can look at them and take them back.
- **Save first** if you have the same file open in LDtk, Aseprite, Piskel or the studio, and open it again after the agent is done. Those programs don't notice the change, and saving there would undo it.

Options, after the folder:

- `--tools levels,drawings` gives the agent only those tools. The groups are `game`, `levels`, `drawings`, `sounds`, `programs` and `studio`.
- `--read-only` lets it look but change nothing.
- `--allow-scripts` adds `aseprite_script`, with which the agent runs scripts of its own in Aseprite. **Such scripts can reach every file on your computer**, not only the game's, so leave this off unless you need it.

If Aseprite or LDtk isn't found, set `ASEPRITE_PATH` or `LDTK_PATH` to the program's full path.

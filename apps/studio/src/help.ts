import type { Tour } from "@gs2d/ui";

const more = (article: string) => ({ label: "More in the manual", href: `./docs/#${article}` });

/** The hub's tours, as data: "intro" runs on the first visit, "workbench" with the first game. */
export const TOURS: Tour[] = [
  {
    id: "intro",
    title: "A tour of Game Studio 2D",
    steps: [
      {
        title: "Welcome to Game Studio 2D",
        text: "Tools for 2D games: Pixel for sprites, Packer for spritesheets, Sound for effects and tunes, and LDtk and Aseprite files opened from here.",
      },
      {
        target: "#startGames",
        title: "Your game",
        text: "Open your game's folder: its files, the running game and what changes in it come together in one window, and the tools export into it.",
        link: more("getting-started/game-manifest"),
      },
      {
        target: "#startNew",
        title: "Without a game",
        text: "Start a sprite or a pack, or open a single file. Recent files are listed below once there are some.",
      },
      {
        target: "#toolLinks",
        title: "The tools",
        text: "Open a tool directly from here. Each tool has its own tour the first time you open it.",
      },
      {
        target: "#libraryButton",
        title: "Saved in the studio",
        text: "Everything you saved with Ctrl+S, from every tool, with search. Saving to a file keeps a copy here too.",
        link: more("getting-started/projects-and-files"),
      },
      {
        target: "#settingsButton",
        title: "Settings",
        text: "How much the studio keeps, clean-up, and new versions of the desktop app.",
      },
      {
        target: "help-button",
        title: "Help",
        text: "The tours and the manual are always here.",
      },
    ],
  },
  {
    id: "workbench",
    title: "A tour of the game's window",
    steps: [
      {
        target: "#files",
        title: "The game's files",
        text: "Choose a file to see it on the right; double-click it to open it. New… starts another, and unsaved work comes first.",
      },
      {
        target: "#stage",
        title: "The game",
        text: "Start the game and it runs here while you work. Until then this shows your levels and drawings.",
      },
      {
        target: "#reports",
        title: "What happens",
        text: "Files that change on disk, problems the check finds in the levels, sheets and drawings, and what the dev server says.",
        link: more("getting-started/game-manifest"),
      },
      {
        target: "#details",
        title: "The chosen file",
        text: "Its clips or levels, and a button for each program that opens it.",
      },
      {
        target: "#gameMenu",
        title: "The game's menu",
        text: "What the game reads, another game, and closing this one.",
      },
    ],
  },
];

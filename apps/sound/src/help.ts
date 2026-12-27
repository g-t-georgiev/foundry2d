/// <reference types="vite/client" />
import {
  setupAppHelp,
  type GuidedTour,
  type HelpButton,
  type ProjectBrowser,
  type Tour,
} from "@gs2d/ui";

/** The manual: next to the app on the studio's site (`VITE_DOCS_URL` overrides). */
const DOCS = (import.meta.env.VITE_DOCS_URL as string | undefined) ?? "../docs/";
const manual = (article: string) => `${DOCS}#${article}`;
const more = (article: string) => ({ label: "More in the manual", href: manual(article) });

/**
 * Sound's tours, as data. "intro" runs on the first start; add a
 * "what's new" tour (any other id) when a release adds something worth showing.
 */
export const TOURS: Tour[] = [
  {
    id: "intro",
    title: "A tour of Sound",
    steps: [
      {
        title: "Welcome to Sound",
        text: "Make sounds for your game: effects, tunes and loops out of notes, or cut out of recordings. This tour shows where everything is. Use the arrow keys or the buttons, and Esc to leave.",
      },
      {
        target: "#gameSoundsPane",
        title: "The game's sounds",
        text: "Opened from a game's window, the tool lists its sounds here. Play them, and click one to work on it. Record… takes a sound from a microphone or the computer; From a file… opens one (WAV, OGG, MP3). Trim it, cut it up, clean it, or turn it into notes.",
        link: more("sound/games"),
      },
      {
        target: "#timeline",
        title: "The notes",
        text: "Time goes to the right, pitch goes up. Drag notes to move them, their right end to make them longer, and their level at the bottom.",
        link: more("sound/notes"),
      },
      {
        target: "#tools",
        title: "Drawing and bending",
        text: "Draw adds notes to the chosen track. Bend slides a note's pitch: click a chosen note to add a point, and drag it.",
        link: more("sound/notes"),
      },
      {
        target: "#transport",
        title: "Listening",
        text: "Space plays and stops. While it plays you hear every change at once.",
      },
      {
        target: "#panel",
        title: "Tracks, waves and notes",
        text: "The mixer, the wave each track plays (or one you draw), the chosen note in numbers, and what the game gets.",
        link: more("sound/notes"),
      },
      {
        target: "#exportButton",
        title: "Export",
        text: "Write notes for the game's own sound engine, or an audio file (WAV, OGG or MP3) for any engine. Saved in a game's folder, the sound goes to the game by itself.",
        link: more("sound/games"),
      },
      {
        target: "help-button",
        title: "Help",
        text: "The tour, the manual and the keyboard shortcuts are here whenever you need them.",
      },
    ],
  },
];

/** The Help menu, and the tours on first start (after any start screen is closed). */
export function setupHelp(ready: Promise<unknown>): void {
  const browser = document.querySelector<ProjectBrowser>("project-browser");
  setupAppHelp({
    app: "sound",
    tours: TOURS,
    tourElement: document.querySelector<GuidedTour>("guided-tour")!,
    helpButton: document.querySelector<HelpButton>("help-button")!,
    manual: { home: manual("sound/tour"), shortcuts: manual("sound/shortcuts") },
    ready,
    whenFree: () =>
      new Promise<void>((resolve) => {
        if (!browser?.isOpen) resolve();
        else browser.addEventListener("close", () => resolve(), { once: true });
      }),
  });
}

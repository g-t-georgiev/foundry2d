import { inert, Keymap, shortcutsArticle } from "@gs2d/workspace";
import { bindKeys, type SoundCommands } from "./keys";

/** The generated shortcuts article, from the repository root. */
export const SHORTCUTS_ARTICLE = "docs/manual/05-sound/06-shortcuts.md";

/** Sound's shortcuts article, made from its real key bindings. */
export function shortcutsMarkdown(): string {
  const keymap = new Keymap();
  bindKeys(keymap, inert<SoundCommands>());
  return shortcutsArticle("Sound", keymap.shortcuts());
}

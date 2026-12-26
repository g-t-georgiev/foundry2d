import { reload } from "@gs2d/example-game";

/** Every file in assets/ by its path; Vite follows them. */
export const files = import.meta.glob<string>("/assets/**/*", {
  query: "?url",
  import: "default",
  eager: true,
});

// A saved asset stops here instead of reloading the page, so the game keeps its state.
if (import.meta.hot) {
  import.meta.hot.accept((next) => {
    if (next) void reload(next.files as typeof files);
  });
}

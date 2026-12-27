/**
 * A part of the page that is made anew by `render`, but never under a
 * pressed pointer: a button replaced between press and release would lose
 * its click, and a slider its drag. It is then made anew right after. A
 * change made by leaving a field waits too, so that the next one has the
 * keyboard before the fields are replaced.
 */
export function whenCalm(root: HTMLElement, render: () => void): () => void {
  let pressed = false;
  let waiting = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Captured, so that it is known before the pressed thing itself hears of it.
  root.addEventListener(
    "pointerdown",
    (ev) => {
      pressed = (ev.target as Element).closest('button, input[type="range"], canvas') !== null;
    },
    { capture: true }
  );
  const release = () => {
    if (!pressed) return;
    // The click comes right after the release.
    setTimeout(() => {
      pressed = false;
      if (waiting) render();
      waiting = false;
    });
  };
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  return () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      if (pressed) waiting = true;
      else render();
    });
  };
}

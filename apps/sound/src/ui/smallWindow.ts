import { call, isNative } from "@gs2d/workspace";

/*
 * A small window that stays above all others, to record what goes on in
 * another program. The desktop app makes its own window small; a browser
 * lends one to a part of the page (Document Picture-in-Picture).
 */

interface PictureWindows {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

const pictures = (): PictureWindows | undefined =>
  (window as { documentPictureInPicture?: PictureWindows }).documentPictureInPicture;

const SIZE = { width: 380, height: 190 };

export const canShrink = (): boolean => isNative() || pictures() !== undefined;

/**
 * Shows only this part, in a small window above all others. Gives what
 * brings everything back; `closed` is called when the user does so instead.
 */
export async function shrink(part: HTMLElement, closed: () => void): Promise<() => void> {
  if (isNative()) {
    await call("shrink_window", SIZE);
    document.body.classList.add("small-window");
    return () => {
      document.body.classList.remove("small-window");
      void call("grow_window");
    };
  }
  const small = await pictures()!.requestWindow(SIZE);
  for (const sheet of document.querySelectorAll("style, link[rel=stylesheet]"))
    small.document.head.append(sheet.cloneNode(true));
  small.document.title = document.title;
  small.document.body.className = "small-window";
  const place = document.createComment("");
  part.replaceWith(place);
  small.document.body.append(part);
  let here = true;
  const back = () => {
    if (!here) return;
    here = false;
    place.replaceWith(part);
  };
  small.addEventListener("pagehide", () => {
    const byUser = here;
    back();
    if (byUser) closed();
  });
  return () => {
    back();
    small.close();
  };
}

import { el } from "@gs2d/ui";
import { agentAccess, isNative } from "@gs2d/workspace";

/** The settings' choice whether AI agents get into the running studio (roadmap 15.2). */
export function setUpAgents(section: HTMLElement, say: (message: string) => void): void {
  if (!isNative()) return;
  const box = el("input", { type: "checkbox", id: "allowAgents" });
  const show = () =>
    agentAccess.allowed().then(
      (allowed) => (box.checked = allowed),
      (error: Error) => say(error.message)
    );
  box.addEventListener("change", () => {
    box.disabled = true;
    void agentAccess
      .allow(box.checked)
      .catch((error: Error) => say(error.message))
      .then(show)
      .finally(() => (box.disabled = false));
  });
  section.append(
    el("label", { className: "checkbox-field" }, box, "Let AI agents work in the open studio")
  );
  section.hidden = false;
  void show();
  // Another window of the studio may have changed it.
  addEventListener("focus", () => void show());
}

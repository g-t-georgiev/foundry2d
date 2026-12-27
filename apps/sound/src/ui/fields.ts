import { el } from "@gs2d/ui";

/** A labelled number on one row; a value that isn't one shows the old one again. */
export function numberField(
  label: string,
  value: number,
  options: { min?: number; max?: number; step?: number; title?: string },
  change: (value: number) => void
): HTMLElement {
  const { min, max, step = 0.01, title = "" } = options;
  const input = el("input", { className: "input", type: "number", value: String(value) });
  input.step = String(step);
  if (min !== undefined) input.min = String(min);
  if (max !== undefined) input.max = String(max);
  input.addEventListener("change", () => {
    const next = input.valueAsNumber;
    if (Number.isFinite(next) && next >= (min ?? -Infinity) && next <= (max ?? Infinity)) {
      if (next !== value) change(next);
    } else input.value = String(value);
  });
  leaveOnEnter(input);
  return row(label, input, title);
}

export function textField(
  label: string,
  value: string,
  change: (value: string) => void,
  title = ""
): HTMLElement {
  const input = el("input", { className: "input", type: "text", value, spellcheck: false });
  input.addEventListener("change", () => {
    if (input.value.trim() && input.value !== value) change(input.value.trim());
    else input.value = value;
  });
  leaveOnEnter(input);
  return row(label, input, title);
}

export function choiceField(
  label: string,
  value: string,
  choices: readonly (readonly [value: string, label: string])[],
  change: (value: string) => void,
  title = ""
): HTMLElement {
  const select = el(
    "select",
    { className: "input" },
    ...choices.map(([v, text]) => el("option", { value: v, textContent: text }))
  );
  select.value = value;
  select.addEventListener("change", () => change(select.value));
  return row(label, select, title);
}

/** Enter commits a field and gives the keyboard back to the shortcuts. */
function leaveOnEnter(input: HTMLInputElement): void {
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") input.blur();
  });
}

function row(label: string, control: HTMLElement, title: string): HTMLElement {
  // Without it, a list's choices would be read as part of its name.
  control.setAttribute("aria-label", label);
  return el(
    "label",
    { className: "field inline", title },
    el("span", { className: "label", textContent: label }),
    control
  );
}

export const section = (title: string, ...content: (Node | string)[]) =>
  el(
    "section",
    { className: "panel-section" },
    el("h3", { className: "section-title", textContent: title }),
    ...content
  );

export function button(
  text: string,
  title: string,
  action: () => void,
  className = "btn btn-small"
): HTMLButtonElement {
  const made = el("button", { className, textContent: text, title });
  made.addEventListener("click", action);
  return made;
}

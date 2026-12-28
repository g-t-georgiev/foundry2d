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

/** Like a text field, but it may be empty, and offers what is there already. */
export function suggestField(
  label: string,
  value: string,
  suggestions: readonly string[],
  { placeholder, title }: { placeholder: string; title: string },
  change: (value: string) => void
): HTMLElement {
  const list = el(
    "datalist",
    { id: `${label.toLowerCase().replaceAll(" ", "-")}-list` },
    ...suggestions.map((s) => el("option", { value: s }))
  );
  const input = el("input", {
    className: "input",
    type: "text",
    value,
    placeholder,
    spellcheck: false,
  });
  input.setAttribute("list", list.id);
  input.addEventListener("change", () => change(input.value.trim()));
  leaveOnEnter(input);
  const field = row(label, input, title);
  field.append(list);
  return field;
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

export const section = (title: string | Node, ...content: (Node | string)[]) =>
  el(
    "section",
    { className: "panel-section" },
    el("h3", { className: "section-title" }, title),
    ...content
  );

/** A title that says how many there are. */
export const counted = (title: string, count: number): Node => {
  const text = document.createDocumentFragment();
  text.append(title);
  if (count) text.append(el("span", { className: "title-note", textContent: String(count) }));
  return text;
};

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

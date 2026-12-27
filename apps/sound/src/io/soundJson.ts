/** The longest line a list of numbers is given. */
const WIDTH = 100;

/**
 * A sound as the text of its `.sound.json`: indented, its points on one
 * line each (`[0, 440]`), as the usual formatters leave it, so that a
 * game's files change only where the sound did.
 */
export function soundText(value: unknown): string {
  return `${write(value, "")}\n`;
}

function write(value: unknown, indent: string): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const inner = `${indent}  `;
  if (!Array.isArray(value)) {
    const parts = Object.entries(value).map(
      ([key, v]) => `${inner}${JSON.stringify(key)}: ${write(v, inner)}`
    );
    return parts.length ? `{\n${parts.join(",\n")}\n${indent}}` : "{}";
  }
  if (!value.length) return "[]";
  if (value.every((v) => typeof v === "number")) {
    const line = `[${value.join(", ")}]`;
    if (indent.length + line.length <= WIDTH - 20) return line;
    const lines: string[] = [];
    for (const number of value) {
      const last = lines[lines.length - 1];
      if (last !== undefined && inner.length + last.length + `${number}`.length + 3 <= WIDTH) {
        lines[lines.length - 1] = `${last}, ${number}`;
      } else lines.push(`${number}`);
    }
    return `[\n${inner}${lines.join(`,\n${inner}`)}\n${indent}]`;
  }
  // A list with one short list in it stays on its line.
  if (value.length === 1 && Array.isArray(value[0])) return `[${write(value[0], indent)}]`;
  return `[\n${value.map((v) => inner + write(v, inner)).join(",\n")}\n${indent}]`;
}

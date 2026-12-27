/**
 * Writes changed JSON back into the text it came from: what didn't change
 * keeps its bytes. LDtk has its own way of breaking lines, so writing the
 * whole file anew would show every line as changed.
 */
interface Span {
  start: number;
  end: number;
  value: unknown;
  /** An array's items or an object's values. */
  parts?: Span[];
}

function spans(text: string): Span {
  let at = 0;
  const space = () => {
    while (" \t\r\n".includes(text[at]) && at < text.length) at++;
  };
  const string = () => {
    const start = at++;
    while (text[at] !== '"') at += text[at] === "\\" ? 2 : 1;
    at++;
    return JSON.parse(text.slice(start, at)) as string;
  };
  const read = (): Span => {
    space();
    const start = at;
    const open = text[at];
    if (open === '"') {
      const value = string();
      return { start, end: at, value };
    }
    if (open !== "{" && open !== "[") {
      while (at < text.length && !",]} \t\r\n".includes(text[at])) at++;
      return { start, end: at, value: JSON.parse(text.slice(start, at)) };
    }
    at++;
    const parts: Span[] = [];
    const entries: [string, unknown][] = [];
    for (space(); text[at] !== "}" && text[at] !== "]"; space()) {
      if (text[at] === ",") {
        at++;
        continue;
      }
      let key = "";
      if (open === "{") {
        key = string();
        space();
        at++; // the colon
      }
      const part = read();
      parts.push(part);
      entries.push([key, part.value]);
    }
    at++;
    const value = open === "{" ? Object.fromEntries(entries) : entries.map(([, v]) => v);
    return { start, end: at, value, parts };
  };
  return read();
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  }
  if (!isObject(a) || !isObject(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
  );
}

/** What tells one item of a list from another in LDtk's files. */
const idOf = (v: unknown) => (isObject(v) ? (v.iid ?? v.uid) : undefined);

/** `text` with its value replaced by `next`. */
export function patchJson(text: string, next: unknown): string {
  const unit = /\n([ \t]+)/.exec(text)?.[1];
  const fresh = (value: unknown, at: number) => {
    if (!unit) return JSON.stringify(value);
    const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
    const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
    return JSON.stringify(value, null, unit).replaceAll("\n", `\n${indent}`);
  };
  const write = (old: Span, value: unknown): string => {
    if (same(old.value, value)) return text.slice(old.start, old.end);
    const { parts } = old;
    if (!parts?.length) return fresh(value, old.start);
    /** The old text with these values in the old ones' places. */
    const inPlace = (values: unknown[]) => {
      let out = "";
      let at = old.start;
      for (const [i, part] of parts.entries()) {
        out += text.slice(at, part.start) + write(part, values[i]);
        at = part.end;
      }
      return out + text.slice(at, old.end);
    };
    if (isObject(old.value) && isObject(value)) {
      const keys = Object.keys(old.value);
      const now = Object.keys(value);
      return keys.length === parts.length &&
        keys.length === now.length &&
        keys.every((k, i) => k === now[i])
        ? inPlace(Object.values(value))
        : fresh(value, old.start);
    }
    if (!Array.isArray(old.value) || !Array.isArray(value)) return fresh(value, old.start);
    if (value.length === 0) return "[]";
    const ids = new Map(parts.map((p) => [idOf(p.value), p]));
    const matched = value.map((v, i) => (idOf(v) === undefined ? parts[i] : ids.get(idOf(v))));
    if (matched.length === parts.length && matched.every((m, i) => m === parts[i])) {
      return inPlace(value);
    }
    const head = text.slice(old.start, parts[0].start);
    const between =
      parts.length > 1 ? text.slice(parts[0].end, parts[1].start) : `,${head.slice(1)}`;
    const tail = text.slice(parts[parts.length - 1].end, old.end);
    const items = value.map((v, i) => {
      const from = matched[i];
      return from ? write(from, v) : fresh(v, parts[0].start);
    });
    return head + items.join(between) + tail;
  };
  const root = spans(text);
  return text.slice(0, root.start) + write(root, next) + text.slice(root.end);
}

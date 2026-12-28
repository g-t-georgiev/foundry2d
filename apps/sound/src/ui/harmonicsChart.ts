import { el } from "@gs2d/ui";

const HEARD = "#ca8a04";
const WAVE = "#3b82f6";
const SVG = "http://www.w3.org/2000/svg";
const [WIDTH, HEIGHT, FLOOR] = [252, 92, 78];

/**
 * The first 16 harmonics of a sound beside those of the wave that stands in
 * for it: the nearer the pairs, the more alike their colour of tone.
 */
export function harmonicsChart(
  heard: readonly number[],
  wave: readonly number[],
  waveName: string
): HTMLElement {
  const most = (all: readonly number[]) => Math.max(1e-6, ...all);
  const parts = [heard, wave].map((all) => all.map((v) => v / most(all)));
  const percent = (v = 0) => `${Math.round(v * 100)}%`;
  const node = (name: string, attributes: Record<string, string | number>) => {
    const made = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
    return made;
  };
  const chart = node("svg", {
    viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
    class: "harmonics",
    role: "img",
    "aria-label": `Harmonics heard, and of ${waveName}: ${parts[0]
      .map((v, i) => `${i + 1}: ${percent(v)}, ${percent(parts[1][i])}`)
      .join("; ")}`,
  });
  chart.append(node("rect", { x: 0, y: FLOOR, width: WIDTH, height: 1, fill: "#3a3a44" }));
  const each = WIDTH / 16;
  for (let i = 0; i < 16; i++) {
    const place = node("g", {});
    // All of its column shows what it says.
    place.append(
      node("rect", { x: i * each, y: 0, width: each, height: HEIGHT, fill: "transparent" })
    );
    parts.forEach((part, series) => {
      const tall = Math.max(1, (part[i] ?? 0) * (FLOOR - 6));
      const x = i * each + 2 + series * 6;
      const [y, r] = [FLOOR - tall, Math.min(2, tall)];
      place.append(
        node("path", {
          d: `M${x} ${FLOOR}V${y + r}q0 ${-r} ${r} ${-r}h${5 - 2 * r}q${r} 0 ${r} ${r}V${FLOOR}z`,
          fill: series ? WAVE : HEARD,
        })
      );
    });
    const label = node("text", {
      x: (i + 0.5) * each,
      y: HEIGHT - 2,
      "text-anchor": "middle",
      class: "harmonics-label",
    });
    label.textContent = String(i + 1);
    const title = node("title", {});
    title.textContent = `Harmonic ${i + 1}: ${percent(parts[0][i])} in the recording, ${percent(parts[1][i])} in ${waveName}`;
    place.append(title, label);
    chart.append(place);
  }
  const key = (colour: string, text: string) => {
    const mark = el("i", { className: "track-colour" });
    mark.style.background = colour;
    return el("span", {}, mark, text);
  };
  const made = el(
    "div",
    { className: "harmonics-box" },
    el("div", { className: "harmonics-key" }, key(HEARD, "Recording"), key(WAVE, waveName))
  );
  made.append(chart);
  return made;
}

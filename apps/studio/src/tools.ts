import type { ToolId, ToolTemplate } from "@gs2d/workspace";
import { TEMPLATES as LEVELS_TEMPLATES } from "../../levels/src/templates";
import { TEMPLATES as PACKER_TEMPLATES } from "../../packer/src/templates";
import { TEMPLATES as PIXEL_TEMPLATES } from "../../pixel/src/templates";

/** A tool of the studio, as the hub shows it. */
export interface Tool {
  /** Also its id in browser storage and its folder on the site. */
  id: ToolId;
  name: string;
  /** What it is for, in a line. */
  blurb: string;
  templates: readonly ToolTemplate[];
  /** Nothing new is started in it from the hub: Levels is kept for its old work, Piskel shares Pixel's sizes. */
  frozen?: boolean;
}

export const TOOLS: readonly Tool[] = [
  {
    id: "pixel",
    name: "Pixel",
    blurb: "Sprites and animations, pixel by pixel.",
    templates: PIXEL_TEMPLATES,
  },
  {
    id: "piskel",
    name: "Piskel",
    blurb: "Sprites and animations in Piskel.",
    templates: [],
    frozen: true,
  },
  {
    id: "levels",
    name: "Levels",
    blurb: "Levels from values, tiles and entities.",
    templates: LEVELS_TEMPLATES,
    frozen: true,
  },
  {
    id: "packer",
    name: "Packer",
    blurb: "Spritesheets with data for your engine.",
    templates: PACKER_TEMPLATES,
  },
];

export const toolOf = (app: string): Tool | undefined => TOOLS.find((t) => t.id === app);

/**
 * Where a tool opens, with what the hub asks it to open (`?project=` and so
 * on), for a game (`?game=`, roadmap 13.3) or detached.
 */
export function toolUrl(
  tool: Tool["id"],
  request?: { kind: "project" | "recent" | "new" | "aside"; id: string },
  game: string | null = null
) {
  const params = new URLSearchParams();
  if (request) params.set(request.kind, request.id);
  if (game) params.set("game", game);
  const query = params.toString();
  return `./${tool}/${query ? `?${query}` : ""}`;
}

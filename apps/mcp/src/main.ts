import { statSync } from "node:fs";
import process from "node:process";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { Folder } from "./folder";
import { createServer, GROUPS, type Group } from "./server";

/**
 * The MCP server for a game's files (roadmap 15.1), started by an agent's
 * program: `node gs2d-mcp.mjs <game folder> [options]`. It speaks over its
 * input and output, so everything for a person goes to the error output.
 */
const USAGE = `Usage: node gs2d-mcp.mjs <game folder> [options]
  --tools <list>    only these: ${GROUPS.join(",")}
  --read-only       only tools that change nothing
  --allow-scripts   let the agent run its own scripts in Aseprite; those can reach every file`;

function stop(message: string): never {
  console.error(`${message}\n${USAGE}`);
  process.exit(2);
}

function options() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        tools: { type: "string" },
        "read-only": { type: "boolean", default: false },
        "allow-scripts": { type: "boolean", default: false },
      },
    });
  } catch (error) {
    return stop((error as Error).message);
  }
}

const { positionals, values } = options();
const [game] = positionals;
if (!game || positionals.length > 1 || !statSync(game, { throwIfNoEntry: false })?.isDirectory()) {
  stop("Name the game's folder.");
}
const groups = values.tools?.split(",").map((t) => t.trim()) ?? [...GROUPS];
const unknown = groups.find((g) => !GROUPS.includes(g as Group));
if (unknown !== undefined) stop(`There are no tools called "${unknown}".`);

const folder = new Folder(game);
serveStdio(() =>
  createServer({
    folder,
    groups: groups as Group[],
    readOnly: values["read-only"],
    scripts: values["allow-scripts"],
  })
);

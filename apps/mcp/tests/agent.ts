import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { Folder } from "../src/folder";
import { createServer, GROUPS, type Group } from "../src/server";

/** An agent with the server's tools for a game, for the tests of this and of the desktop app. */
export async function connectAgent(folder: string, groups: readonly Group[] = GROUPS) {
  const server = createServer({
    folder: new Folder(folder),
    groups,
    readOnly: false,
    scripts: false,
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  return {
    async call(name: string, args: Record<string, unknown> = {}) {
      const { content, isError } = await client.callTool({ name, arguments: args });
      const image = content.find((c) => c.type === "image");
      return {
        text: content.map((c) => (c.type === "text" ? c.text : "")).join(""),
        isError: Boolean(isError),
        image: image?.type === "image" ? image.data : undefined,
      };
    },
    close: () => client.close(),
  };
}

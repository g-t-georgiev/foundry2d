import { call } from "./native";

/*
 * AI agents in the running studio (roadmap 15.2). The desktop app takes
 * their requests, while the settings let it, and has the window's page
 * answer them. The other sides are apps/desktop/src-tauri/src/agents.rs and
 * apps/mcp/src/studio.ts.
 */

type Args = Record<string, unknown>;

/** What a window does for agents, by name. An error's message goes back as it is. */
export type AgentActions = Record<string, (args: Args) => unknown>;

export function answerAgents(actions: AgentActions): void {
  const gs2dAgent = async (action: string, args: Args | null): Promise<unknown> => {
    if (!Object.hasOwn(actions, action)) throw new Error(`This window can't do "${action}".`);
    return await actions[action](args ?? {});
  };
  Object.assign(globalThis, { gs2dAgent });
}

/** Whether agents get into the studio, which the user decides. */
export const agentAccess = {
  allowed: () => call<boolean>("agents_allowed"),
  allow: (allow: boolean) => call<null>("allow_agents", { allow }),
};

export const bytesToBase64 = async (blob: Blob): Promise<string> => {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result as string));
    reader.addEventListener("error", () => reject(new Error("It couldn't be read.")));
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
};

export const bytesFromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

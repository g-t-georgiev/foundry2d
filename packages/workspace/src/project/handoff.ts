import type { Storage } from "@gs2d/core";
import type { ToolId } from "./tools";

/*
 * Send to (roadmap 12.4): a tool hands files to another tool without the
 * user saving and opening them. The files wait in the shared browser
 * storage; a tool already open in another window takes them at once (over a
 * BroadcastChannel), otherwise the sender opens the target, which takes
 * them when it starts (`?handoff`).
 */

/** What one tool hands another. */
export interface Handoff {
  id: string;
  from: ToolId;
  to: ToolId;
  files: File[];
}

interface StoredHandoff {
  id: string;
  from: ToolId;
  files: { name: string; type: string; data: string }[];
}

/** Work for a game waits apart: a tool open for another game must not take it. */
const key = (to: ToolId, game: string | null) => (game ? `handoff:${to}:${game}` : `handoff:${to}`);
const CHANNEL = "gs2d-handoff";
/** How long the sender waits for an open tab of the target to answer, in ms. */
const ANSWER_WAIT = 300;

const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

async function toBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

const fromBase64 = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

/** Keeps files for `to` (replacing anything it hasn't taken yet). Returns the hand-off's id. */
export async function storeHandoff(
  storage: Storage,
  from: ToolId,
  to: ToolId,
  files: readonly File[],
  game: string | null = null
): Promise<string> {
  const stored: StoredHandoff = {
    id: newId(),
    from,
    files: await Promise.all(
      files.map(async (f) => ({ name: f.name, type: f.type, data: await toBase64(f) }))
    ),
  };
  await storage.recovery.saveRecovery(
    key(to, game),
    new TextEncoder().encode(JSON.stringify(stored))
  );
  return stored.id;
}

/** Takes what waits for `to`, once: `null` when nothing does. */
export async function takeHandoff(
  storage: Storage,
  to: ToolId,
  game: string | null = null
): Promise<Handoff | null> {
  const bytes = await storage.recovery.loadRecovery(key(to, game));
  if (!bytes) return null;
  await storage.recovery.clearRecovery(key(to, game));
  try {
    const stored = JSON.parse(new TextDecoder().decode(bytes)) as StoredHandoff;
    const files = stored.files.map((f) => new File([fromBase64(f.data)], f.name, { type: f.type }));
    return { id: stored.id, from: stored.from, to, files };
  } catch {
    return null;
  }
}

type Message =
  | { kind: "offer"; to: ToolId; game: string | null; id: string }
  | { kind: "taken"; id: string };

const channel = (): BroadcastChannel | null =>
  typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);

/**
 * Sends files to another tool. Returns "delivered" when an open tab of it
 * took them, or "open" when the caller should open the target (see
 * `handoffUrl`), which takes them when it starts.
 */
export async function sendFiles(
  storage: Storage,
  from: ToolId,
  to: ToolId,
  files: readonly File[],
  /** The game both work for, or `null` for detached tools. */
  game: string | null = null
): Promise<"delivered" | "open"> {
  const id = await storeHandoff(storage, from, to, files, game);
  const bus = channel();
  if (!bus) return "open";
  try {
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve("open"), ANSWER_WAIT);
      bus.onmessage = (ev: MessageEvent<Message>) => {
        if (ev.data.kind === "taken" && ev.data.id === id) {
          clearTimeout(timer);
          resolve("delivered");
        }
      };
      bus.postMessage({ kind: "offer", to, game, id } satisfies Message);
    });
  } finally {
    bus.close();
  }
}

/** The target tool's address that takes the waiting files when it starts. */
export const handoffUrl = (to: ToolId, site: URL) => new URL(`${to}/?handoff=1`, site).href;

/** Whether the address asks the tool to take waiting files. */
export const asksForHandoff = (search: string) => new URLSearchParams(search).has("handoff");

/**
 * Makes an open tool take files sent to it while it runs. `receive` applies
 * them; the sender is told they arrived. Returns a function that stops.
 */
export function listenForHandoffs(
  storage: Storage,
  self: ToolId,
  receive: (handoff: Handoff) => Promise<void>,
  game: string | null = null
): () => void {
  const bus = channel();
  if (!bus) return () => undefined;
  bus.onmessage = (ev: MessageEvent<Message>) => {
    const message = ev.data;
    if (message.kind !== "offer" || message.to !== self || message.game !== game) return;
    void takeHandoff(storage, self, game).then(async (handoff) => {
      if (!handoff || handoff.id !== message.id) return;
      bus.postMessage({ kind: "taken", id: handoff.id } satisfies Message);
      await receive(handoff);
    });
  };
  return () => bus.close();
}

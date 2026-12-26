import { MemoryStorage } from "@gs2d/core";
import { describe, expect, it } from "vite-plus/test";
import { asksForHandoff, handoffUrl, storeHandoff, takeHandoff } from "../src";

describe("send to", () => {
  it("keeps files for a tool until it takes them, once", async () => {
    const storage = new MemoryStorage();
    expect(await takeHandoff(storage, "packer")).toBeNull();
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    const id = await storeHandoff(storage, "pixel", "packer", [
      new File(['{"name":"hero"}'], "hero.gs2dsprite", { type: "application/json" }),
      new File([bytes], "hero.png", { type: "image/png" }),
    ]);
    // Another tool's files are its own.
    expect(await takeHandoff(storage, "levels")).toBeNull();

    const handoff = (await takeHandoff(storage, "packer"))!;
    expect(handoff).toMatchObject({ id, from: "pixel", to: "packer" });
    expect(handoff.files.map((f) => [f.name, f.type])).toEqual([
      ["hero.gs2dsprite", "application/json"],
      ["hero.png", "image/png"],
    ]);
    expect(await handoff.files[0].text()).toBe('{"name":"hero"}');
    expect(new Uint8Array(await handoff.files[1].arrayBuffer())).toEqual(bytes);
    expect(await takeHandoff(storage, "packer")).toBeNull();
  });

  it("a newer send replaces one not taken yet, and the hub ignores both", async () => {
    const storage = new MemoryStorage();
    await storeHandoff(storage, "pixel", "levels", [new File(["a"], "a.gs2dsprite")]);
    await storeHandoff(storage, "pixel", "levels", [new File(["b"], "b.gs2dsprite")]);
    expect(await storage.recovery.listRecovery()).toEqual(["handoff:levels"]);
    const handoff = (await takeHandoff(storage, "levels"))!;
    expect(handoff.files.map((f) => f.name)).toEqual(["b.gs2dsprite"]);
  });

  it("opens the target with the request in its address", () => {
    const url = handoffUrl("packer", new URL("https://studio.test/"));
    expect(url).toBe("https://studio.test/packer/?handoff=1");
    expect(asksForHandoff(new URL(url).search)).toBe(true);
    expect(asksForHandoff("?project=1")).toBe(false);
  });
});

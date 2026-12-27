import { describe, expect, it } from "vite-plus/test";
import { readProgramChoice, targetsFor } from "../src/project/desktopFiles";

const aseprite = { name: "Aseprite", path: "C:\\A\\Aseprite.exe" };
const other = { name: "LibreSprite", path: "C:\\L\\libresprite.exe" };
const known = { default: aseprite, others: [] };
const names = (...args: Parameters<typeof targetsFor>) => targetsFor(...args).map((t) => t.name);

describe("what a file opens in", () => {
  it("puts the chosen program first and keeps the others", () => {
    expect(names("a.aseprite", true, "system", known)).toEqual(["Aseprite", "Pixel", "Piskel"]);
    expect(names("a.ase", true, "pixel", known)).toEqual(["Pixel", "Piskel", "Aseprite"]);
    expect(names("a.ase", true, "piskel", known)).toEqual(["Piskel", "Aseprite", "Pixel"]);
    expect(names("a.aseprite", true, other, known)).toEqual([
      "LibreSprite",
      "Aseprite",
      "Pixel",
      "Piskel",
    ]);
    expect(targetsFor("a.aseprite", true, other, known)[0]).toEqual(other);
  });

  it("opens Piskel's own files in the studio's tools only", () => {
    for (const choice of ["system", "pixel", "piskel", other] as const) {
      expect(names("a.piskel", true, choice, known)).toEqual(["Piskel", "Pixel"]);
    }
  });

  it("offers the other programs of the computer, each once", () => {
    const paint = { name: "Paint", path: "C:\\P\\paint.exe" };
    const all = { default: aseprite, others: [other, paint] };
    expect(names("a.ase", true, "system", all)).toEqual([
      "Aseprite",
      "LibreSprite",
      "Paint",
      "Pixel",
      "Piskel",
    ]);
    expect(names("a.ase", true, other, all)).toEqual([
      "LibreSprite",
      "Aseprite",
      "Paint",
      "Pixel",
      "Piskel",
    ]);
  });

  it("leaves the system's choice to the system, under its name", () => {
    expect(targetsFor("a.aseprite", true, "system", { default: other, others: [] })[0]).toEqual({
      name: "LibreSprite",
      path: null,
    });
    const again = { ...aseprite, path: aseprite.path.toUpperCase() };
    expect(names("a.aseprite", true, again, known)).toEqual(["Aseprite", "Pixel", "Piskel"]);
    expect(names("a.aseprite", true, "system", { default: null, others: [] })).toEqual([
      "Aseprite",
      "Pixel",
      "Piskel",
    ]);
  });

  it("gives the other files the one program they have", () => {
    for (const choice of ["system", "pixel", other] as const) {
      expect(names("a.ldtk", true, choice, known)).toEqual(["LDtk"]);
      expect(names("a.gs2dpack", true, choice, known)).toEqual(["Packer"]);
      expect(names("a.gs2dsprite", true, choice, known)).toEqual(["Pixel"]);
      expect(names("a.aseprite", false, choice, known)).toEqual(["Pixel", "Piskel"]);
      expect(names("a.txt", true, choice, known)).toEqual([]);
    }
  });

  it("reads a kept choice, and falls back to the system's", () => {
    expect(readProgramChoice(JSON.stringify({ drawings: other }))).toEqual(other);
    for (const tool of ["pixel", "piskel"]) {
      expect(readProgramChoice(JSON.stringify({ drawings: tool }))).toBe(tool);
    }
    for (const text of [null, "", "null", "{", '{"drawings":{"name":"x"}}', '{"drawings":3}']) {
      expect(readProgramChoice(text)).toBe("system");
    }
  });
});

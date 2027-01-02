// The tasbīḥ counter's texts (src/tools/data/tasbih.js) come by reference from the approved data modules, never typed:
// they must be exactly the source strings, the two not yet supplied stay null, and no tasbīḥ source file holds Arabic.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { TASBIH_TEXT, textOf } from "../src/tools/data/tasbih.js";
import { AFTER_SALAH } from "../src/tools/data/after-salah.js";
import { ADHKAR } from "../src/tools/data/adhkar.js";
import { PRESET_UNITS } from "../src/tasbih.js";

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;
const same = (t, p) => expect(t).toEqual({ ar: p.ar, transliteration: p.transliteration, translation: p.translation });

describe("tasbīḥ texts", () => {
  it("has a text entry for every preset unit", () => {
    expect(Object.keys(TASBIH_TEXT).sort()).toEqual([...PRESET_UNITS].sort());
  });
  it("Subḥānallāh, Alhamdulillāh, Allāhu akbar: the after-ṣalāh tasbīḥ's parts, unchanged", () => {
    const parts = AFTER_SALAH.find(it => it.id === "tasbih").parts;
    same(TASBIH_TEXT["fatimah.subhan"], parts[0]);
    same(TASBIH_TEXT["fatimah.hamd"], parts[1]);
    same(TASBIH_TEXT["fatimah.takbir"], parts[2]);
    expect(parts.slice(0, 3).map(p => p.count)).toEqual([33, 33, 33]); // the right parts (the 4th is "to make 100")
  });
  it("Istighfār: the after-ṣalāh istighfār; Durūd: the short durūd chosen 7 Nov 2026", () => {
    same(TASBIH_TEXT["three.istighfar"], AFTER_SALAH.find(it => it.id === "istighfar").parts[0]);
    const durud = ADHKAR.find(it => it.n === 20).parts[0];
    expect(durud.note).toMatch(/short durud was chosen \(7 Nov 2026\)/);
    same(TASBIH_TEXT["three.durud"], durud);
  });
  it("Lā ilāha illallāh: the opening words of TAHLIL (the after-ṣalāh tasbīḥ's 4th part), sliced, never retyped", () => {
    const p = AFTER_SALAH.find(it => it.id === "tasbih").parts[3];
    expect(p.name).toBe("To make 100");
    const t = TASBIH_TEXT.tahlil;
    expect(p.ar.startsWith(t.ar + " ")).toBe(true);
    expect(t.ar.split(" ")).toHaveLength(4);
    expect(p.transliteration.startsWith(t.transliteration + " ")).toBe(true);
    expect(t.transliteration).toBe("La ilaha illallahu");
    expect(p.translation.startsWith(t.translation + ",")).toBe(true);
    expect(t.translation).toBe("There is no god but Allah");
  });
  it("the third kalimah: the owner's Arabic (1 Jan 2027), exactly; no transliteration or translation given", () => {
    // an escaped copy made by reading the owner's file (not typed), so a change to the data file shows here
    const OWNER = "سُبْحَانَ اللَّهِ وَالْحَمْدُ لِلَّهِ وَلَا إِلَٰهَ إِلَّا اللَّهُ وَاللَّهُ أَكْبَرُ، وَلَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللَّهِ الْعَلِيِّ الْعَظِيمِ";
    expect(TASBIH_TEXT["three.kalimah"]).toEqual({ ar: OWNER, transliteration: null, translation: null });
    expect(Buffer.byteLength(OWNER)).toBe(287);
    expect(textOf("nope")).toEqual({ ar: null, transliteration: null, translation: null });
    expect(textOf("c-abc", "x")).toEqual({ ar: "x", transliteration: null, translation: null });
  });
  it("no Arabic is typed in the tasbīḥ files (texts only by reference; the owner's third kalimah the one exception)", () => {
    for (const f of ["src/tasbih.js", "src/tools/data/tasbih.js", "src/views/tools/tasbih.js", "src/css/tasbih.css"]) {
      expect(ARABIC.test(readFileSync(f, "utf8").replace(TASBIH_TEXT["three.kalimah"].ar, "")), f).toBe(false);
    }
  });
});

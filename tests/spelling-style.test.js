// The owner's spelling style (2 Jan 2027; src/strings.js header): no dots under letters, long vowels and ʿ / ʾ kept,
// curly English apostrophes, for everything the app shows or reads aloud. Religious source data keeps its own text.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as STR from "../src/strings.js";
import { TT, cardName } from "../src/views/tools/strings-tools.js";
import { GLOSSARY } from "../src/glossary.js";
import { HIJRI_MONTHS } from "../src/hijri.js";
import { WIDGET_LABELS } from "../src/widgets.js";
import { TB_LABELS } from "../src/tasbih-widget.js";
import { GOALS_LABELS } from "../src/goals-widget.js";
import { PRESETS } from "../src/tasbih.js";
import { ADHKAR } from "../src/tools/data/adhkar.js";

const DOTS = /[ḥṣḍṭẓḤṢḌṬẒ]/;
const STRAIGHT = /(?<=\p{L})'(?=\p{L})/u; // an English apostrophe typed straight, or ' standing in for ʿ / ʾ

/** Every string in a value, with functions called on sample arguments (most wording is a function of a number or name). */
function strings(v, out = [], seen = new Set()) {
  if (typeof v === "string") out.push(v);
  else if (typeof v === "function") {
    for (const args of [[2, 3, 4, 5], ["X", "Y", "Z"]]) { try { strings(v(...args), out, seen); } catch { /* needs other arguments */ } }
  } else if (v && typeof v === "object" && !seen.has(v)) { seen.add(v); for (const x of Object.values(v)) strings(x, out, seen); }
  return out;
}
const bad = (list, re) => list.filter(s => re.test(s));

describe("spelling style", () => {
  it("src/strings.js and the Read tools' wording: no dots under letters, no straight apostrophes", () => {
    const all = strings({ ...STR, TT: { ...TT, cardName: null } });
    expect(all.length).toBeGreaterThan(1000);
    expect(bad(all, DOTS)).toEqual([]);
    expect(bad(all, STRAIGHT)).toEqual([]);
  });
  it("glossary terms, Hijri months, widget and tasbīh labels, tasbīh names", () => {
    const all = strings([Object.values(GLOSSARY).map(g => [g.term, g.meaning]), HIJRI_MONTHS, WIDGET_LABELS, TB_LABELS, GOALS_LABELS,
      PRESETS.map(d => [d.name, d.steps.map(s => s.name)])]);
    expect(bad(all, DOTS)).toEqual([]);
    expect(HIJRI_MONTHS[7]).toBe("Shaʿbān");
    expect(HIJRI_MONTHS[8]).toBe("Ramadan");
  });
  it("the adhkār headings as shown: every restyled heading is still in the data, and none shows a plain form", () => {
    const curl = t => t.replace(/(?<=\p{L})'(?=\p{L})/gu, "’");
    const inData = new Set(ADHKAR.flatMap(it => [it.title, ...it.parts.map(p => p.name)]).filter(Boolean).map(curl));
    for (const k of Object.keys(TT.cardName)) expect(inData.has(k), k).toBe(true);
    const shown = ADHKAR.flatMap(it => [it.title, ...it.parts.map(p => p.name)]).filter(Boolean).map(cardName);
    expect(shown).toContain("Istighfār");
    expect(shown).toContain("Tahlīl");
    expect(shown).toContain("Āyat al-Kursī");
    expect(shown.filter(s => /\b(Istighfar|Tahlil|Ayat al-Kursi|Tasbih|Durood)\b/.test(s) || STRAIGHT.test(s))).toEqual([]);
  });
  it("the public pages and the native widget words have no dots under letters", () => {
    const root = path.resolve(__dirname, "..");
    const files = [
      ...fs.readdirSync(path.join(root, "public")).filter(f => f.endsWith(".html")).map(f => path.join(root, "public", f)),
      path.join(root, "android/app/src/main/res/values/zw_strings.xml"),
      path.join(root, "android/app/src/main/java/com/zad/app/widget/TasbihModel.java"),
      path.join(root, "ios/App/ZadWidget/TasbihModel.swift"),
      path.join(root, "ios/App/ZadWidget/TasbihWidget.swift"),
    ];
    for (const f of files) expect(DOTS.test(fs.readFileSync(f, "utf8")), f).toBe(false);
  });
});

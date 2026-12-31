// The texts of the tasbīḥ counter's dhikr (src/tasbih.js), by unit. Nothing is typed here: every Arabic,
// transliteration and translation string is taken by reference from the approved data modules, so it stays
// character-for-character the same as there (tests/tasbih-data.test.js checks it).
//   Subḥānallāh, Alhamdulillāh, Allāhu akbar: the parts of the "tasbih" item of after-salah.js
//   Istighfār: the "istighfar" item of after-salah.js (its one part)
//   Durūd: the short durūd of adhkar.js (#20, "this short durud was chosen (7 Nov 2026)")
//   Third kalimah, Lā ilāha illallāh: NOT YET SUPPLIED (the owner confirms the wording from the scholar's list).
//   Until then they are null and the counter shows the English name large where the Arabic would be.
//   To fill one in, replace its MISSING with a reference (or, once approved, its own text, with a docs/ source).
import { AFTER_SALAH } from "./after-salah.js";
import { ADHKAR } from "./adhkar.js";

const pick = p => (p ? { ar: p.ar || null, transliteration: p.transliteration || null, translation: p.translation || null } : MISSING);
const MISSING = Object.freeze({ ar: null, transliteration: null, translation: null });

const tasbih = AFTER_SALAH.find(it => it.id === "tasbih")?.parts || [];
const istighfar = AFTER_SALAH.find(it => it.id === "istighfar")?.parts?.[0];
const durud = ADHKAR.flatMap(it => it.parts).find(p => /short durud was chosen \(7 Nov 2026\)/.test(p.note || ""));

export const TASBIH_TEXT = Object.freeze({
  "fatimah.subhan": pick(tasbih[0]),
  "fatimah.hamd": pick(tasbih[1]),
  "fatimah.takbir": pick(tasbih[2]),
  "three.kalimah": MISSING, // TODO(owner): the third kalimah, from the scholar's list
  "three.durud": pick(durud),
  "three.istighfar": pick(istighfar),
  "tahlil": MISSING, // TODO(owner): Lā ilāha illallāh, from the scholar's list
});

/** The texts of a unit; a custom tasbīḥ's own Arabic (typed by the person) when given. Never undefined. */
export function textOf(unit, customAr = null) {
  if (typeof unit === "string" && unit.startsWith("c-")) return { ar: customAr || null, transliteration: null, translation: null };
  return TASBIH_TEXT[unit] || MISSING;
}

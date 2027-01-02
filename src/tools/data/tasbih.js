// The texts of the tasbīḥ counter's dhikr (src/tasbih.js), by unit. Every Arabic, transliteration and translation
// string is taken by reference from the approved data modules, so it stays character-for-character the same as there
// (tests/tasbih-data.test.js checks it), except the third kalimah's Arabic, which the owner sent (below).
//   Subḥānallāh, Alhamdulillāh, Allāhu akbar: the parts of the "tasbih" item of after-salah.js
//   Istighfār: the "istighfar" item of after-salah.js (its one part)
//   Durūd: the short durūd of adhkar.js (#20, "this short durud was chosen (7 Nov 2026)")
//   Lā ilāha illallāh (owner, 1 Jan 2027: the short words, said 100 times): the opening of TAHLIL in after-salah.js,
//     through the "tasbih" item's 4th part ("To make 100", whose ar / transliteration / translation ARE TAHLIL,
//     TAHLIL_TR, TAHLIL_EN): its first 4 Arabic words, first 3 transliteration words ("La ilaha illallahu") and the
//     English up to the first comma ("There is no god but Allah"). To use the whole TAHLIL instead, set
//     "tahlil": pick(tahlil100).
//   Third kalimah: Arabic from the owner, 1 Jan 2027 (copied byte for byte from their message, not typed). No
//     transliteration or translation was given: null, so the counter shows the name "Third kalimah" with the Arabic.
import { AFTER_SALAH } from "./after-salah.js";
import { ADHKAR } from "./adhkar.js";

const pick = p => (p ? { ar: p.ar || null, transliteration: p.transliteration || null, translation: p.translation || null } : MISSING);
const MISSING = Object.freeze({ ar: null, transliteration: null, translation: null });

const tasbih = AFTER_SALAH.find(it => it.id === "tasbih")?.parts || [];
const istighfar = AFTER_SALAH.find(it => it.id === "istighfar")?.parts?.[0];
const durud = ADHKAR.flatMap(it => it.parts).find(p => /short durud was chosen \(7 Nov 2026\)/.test(p.note || ""));
const tahlil100 = tasbih[3]; // TAHLIL (see above)
const words = (s, n) => (s ? s.split(" ").slice(0, n).join(" ") : null);
const tahlilShort = tahlil100 ? { ar: words(tahlil100.ar, 4), transliteration: words(tahlil100.transliteration, 3), translation: tahlil100.translation?.split(",")[0] || null } : MISSING;
// Arabic from the owner, 1 Jan 2027
const THIRD_KALIMAH_AR = "سُبْحَانَ اللَّهِ وَالْحَمْدُ لِلَّهِ وَلَا إِلَٰهَ إِلَّا اللَّهُ وَاللَّهُ أَكْبَرُ، وَلَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللَّهِ الْعَلِيِّ الْعَظِيمِ";

export const TASBIH_TEXT = Object.freeze({
  "fatimah.subhan": pick(tasbih[0]),
  "fatimah.hamd": pick(tasbih[1]),
  "fatimah.takbir": pick(tasbih[2]),
  "three.kalimah": Object.freeze({ ar: THIRD_KALIMAH_AR, transliteration: null, translation: null }),
  "three.durud": pick(durud),
  "three.istighfar": pick(istighfar),
  "tahlil": tahlilShort,
});

/** The texts of a unit; a custom tasbīḥ's own Arabic (typed by the person) when given. Never undefined. */
export function textOf(unit, customAr = null) {
  if (typeof unit === "string" && unit.startsWith("c-")) return { ar: customAr || null, transliteration: null, translation: null };
  return TASBIH_TEXT[unit] || MISSING;
}

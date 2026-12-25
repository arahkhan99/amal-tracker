// Assemble Pickthall per ayah (Hafs/Kufi numbering), all from the 1930 text:
//  - surahs in the reviewed transcription (pickthall-1930-6-38.json: 6–38, checked against scans of the print) come from it;
//  - the rest from English Wikisource's transcription of the 1930 print;
//  - only if both are missing or broken, Tanzil's en.pickthall (an EDITED text: "Allah" for "God", "slaves" for "bondmen",
//    "Makka" for "Mecca", 2:106 reworded, …) fills in, and those surahs are flagged in editedSurahs.
import { parseWikisourceSurah } from "./parse.mjs";

// The 1930 print numbers some places differently from the Kufi count Zad uses.
function toKufi(s, v, bismillah) {
  const out = {};
  if (s === 1) { // bismillah unnumbered; printed 6 + 7 = Kufi 7
    if (!bismillah) throw new Error("Pickthall 1: bismillah not found");
    out[1] = bismillah;
    for (let a = 1; a <= 5; a++) out[a + 1] = v[a];
    out[7] = `${v[6]} ${v[7]}`;
    return out;
  }
  Object.assign(out, v);
  // Wikisource marks these with "173a"/"173b" (4) and "73a"/"73b" (6), run into the verse before
  for (const [ss, k] of [[4, 172], [6, 72]]) {
    if (s !== ss) continue;
    const m = new RegExp(`^(.*?)\\s*${k + 1}a\\s+(.*)$`).exec(out[k] || "");
    if (!m) throw new Error(`Pickthall ${s}:${k}/${k + 1}a split not found`);
    out[k] = m[1];
    out[k + 1] = m[2].replace(new RegExp(`\\s*${k + 1}b\\s+`), " ");
  }
  if (s === 106) { // printed 4 + 5 = Kufi 4
    out[4] = `${v[4]} ${v[5]}`;
    delete out[5];
  }
  return out;
}

/** → { map: Map("s:a" → text), from1930: Set(surah), fromScan: Set(surah), revids: { surah: revid }, wsDiffers: { surah: [a…] }, problems: [] }
 *  transcription: { ayahs: { "s:a": text } } (reviewed 1930 text for some surahs), or null */
export function assemblePickthall(wsPages, tanzilMap, ayahCounts, transcription = null) {
  const map = new Map(), from1930 = new Set(), fromScan = new Set(), revids = {}, wsDiffers = {}, problems = [];
  const ws = {};
  for (const p of wsPages) {
    const r = parseWikisourceSurah(p.html);
    if (!r) { problems.push(`Wikisource page without a surah heading: ${p.title}`); continue; }
    ws[r.surah] = { ...r, revid: p.revid };
  }
  const tr = transcription?.ayahs || {};
  for (let s = 1; s <= 114; s++) {
    let verses = null, scan = null;
    if (`${s}:1` in tr) {
      scan = {};
      for (let a = 1; a <= ayahCounts[s]; a++) scan[a] = tr[`${s}:${a}`];
      if (Object.values(scan).some(t => !t)) { problems.push(`transcription surah ${s} is incomplete; not used`); scan = null; }
    }
    if (ws[s]) {
      try {
        verses = toKufi(s, ws[s].verses, ws[s].bismillah);
        const keys = Object.keys(verses).map(Number);
        const bad = keys.length !== ayahCounts[s] || keys.some(a => a < 1 || a > ayahCounts[s] || !verses[a]);
        if (bad) { problems.push(`Wikisource surah ${s}: ${keys.length} verses, expected ${ayahCounts[s]}${scan ? "" : "; using Tanzil"}`); verses = null; }
      } catch (e) { problems.push(`${e.message}${scan ? "" : "; using Tanzil"}`); verses = null; }
    }
    if (scan) {
      // Wikisource is not used for these surahs, but say where it now differs (it may have fixed something worth checking)
      if (verses) { const d = Object.keys(scan).filter(a => verses[a] !== scan[a]).map(Number); if (d.length) wsDiffers[s] = d; }
      verses = scan; fromScan.add(s); from1930.add(s);
    } else if (verses) { from1930.add(s); revids[s] = ws[s].revid; }
    for (let a = 1; a <= ayahCounts[s]; a++) map.set(`${s}:${a}`, verses ? verses[a] : tanzilMap.get(`${s}:${a}`));
  }
  return { map, from1930, fromScan, revids, wsDiffers, problems };
}

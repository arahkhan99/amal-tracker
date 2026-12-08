#!/usr/bin/env node
// Import a QUL (qul.tarteel.ai) mushaf layout into Zad's format — meant for the 13-line IndoPak
// (Taj Company, QUL layout 313), which has no openly published line data. QUL downloads need a
// free QUL account, so a person downloads the two SQLite files and runs:
//
//   node scripts/quran/import-qul.mjs --layout <layout.sqlite> --words <indopak-words.sqlite>
//        [--id indopak13] [--title "13-line IndoPak"] [--lines 13] [--out public/quran] [--cache <dir>]
//
// layout.sqlite: QUL "Mushaf layout" export, table `pages`
//   (page_number, line_number, line_type 'ayah'|'surah_name'|'basmallah', is_centered, first_word_id, last_word_id, surah_number)
// words.sqlite: QUL "Quran script" word-by-word export, table `words` (word_index, word_key, surah, ayah, text),
//   or (id, location, surah, ayah, word, text) as QUL ships it now (e.g. indopak-nastaleeq.db)
// Both formats are documented at https://qul.tarteel.ai/docs/mushaf-layout.
// Run build.mjs first (it writes surahs.json and the fonts); it keeps public/quran/indopak13 on rebuilds.
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { fetchAll, cacheDir } from "./sources.mjs";
import { parseTanzilMeta } from "./parse.mjs";
import { emitMushaf, writeMushafList } from "./emit.mjs";
import { INDOPAK_PARA_STARTS } from "./names.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const layoutFile = opt("--layout"), wordsFile = opt("--words");
if (!layoutFile || !wordsFile) { console.error("usage: import-qul.mjs --layout <layout.sqlite> --words <words.sqlite> [--id indopak13]"); process.exit(2); }
const OUT = path.resolve(ROOT, opt("--out", "public/quran"));
const id = opt("--id", "indopak13");
const lines = Number(opt("--lines", 13));

const files = await fetchAll(cacheDir(opt("--cache")));
const meta = parseTanzilMeta(files.tanzilMeta);
const ayahCounts = meta.Sura.map(x => x[1]);

const AYAH_END = "۝", RUKU_SIGN = "ࣖ";
const DIGITS_ONLY = /^[٠-٩۰-۹]+$/;
const BISMILLAH = "بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ";

const words = new Map();
// QUL has shipped this table two ways: (word_index, word_key, …) and, in the current download, (id, location, …)
for (const w of new DatabaseSync(wordsFile, { readOnly: true }).prepare("SELECT * FROM words").all()) {
  const key = String(w.word_key ?? w.location ?? "").split(":");
  words.set(Number(w.word_index ?? w.id), { s: Number(w.surah), a: Number(w.ayah), w: Number(w.word ?? key[2]), text: String(w.text).trim() });
}

/*
 * The text (--text dk, the default for IndoPak): QUL's indopak-nastaleeq text is written for QUL's own font (346
 * private-use codes: the āyah numbers and some letter forms), which the app's DigitalKhatt IndoPak font can't draw.
 * So only QUL's page and line breaks are used, and each line is filled with the SAME DigitalKhatt words the 15-line
 * mushaf shows (public/quran/indopak15, built first by build.mjs), matched by sūrah:āyah:word. The two count words
 * the same way in 6,235 of 6,236 āyāt (the āyah-end mark is a word in both); the exceptions are listed in
 * WORD_SPANS and anything else that doesn't line up fails the import. --text qul keeps QUL's own text.
 */
const TEXT = opt("--text", "dk");
// QUL word number → [first, last] DigitalKhatt token (1-based) for the āyāt where QUL joins two words into one
const WORD_SPANS = { "72:16": { 1: [1, 2], shift: 1 } }; // QUL "وَّاَنْ لَّوِ" is DigitalKhatt's "وَّاَنْ" + "لَّوِ"
const dkTokens = new Map();
if (TEXT === "dk") {
  const dir = path.join(OUT, "indopak15", "p");
  for (const f of fs.readdirSync(dir).sort()) {
    const chunk = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    for (const pg of chunk.pages) for (const l of pg.l) {
      if ((l.t !== "a" && l.t !== "b") || !l.k) continue;
      const toks = l.x.split(" ").filter(Boolean); let i = 0;
      for (const [s, a, n] of l.k) { const k = `${s}:${a}`; dkTokens.set(k, [...(dkTokens.get(k) || []), ...toks.slice(i, i + n)]); i += n; }
    }
  }
}
const qulCount = new Map();
for (const w of words.values()) qulCount.set(`${w.s}:${w.a}`, (qulCount.get(`${w.s}:${w.a}`) || 0) + 1);
/** The DigitalKhatt text for QUL word w, or null when it can't be matched exactly. */
function dkText(w) {
  const k = `${w.s}:${w.a}`, toks = dkTokens.get(k);
  if (!toks) return null;
  const span = WORD_SPANS[k];
  if (span) {
    if (span[w.w]) return toks.slice(span[w.w][0] - 1, span[w.w][1]).join(" ");
    const t = toks[w.w - 1 + span.shift];
    return t ?? null;
  }
  if (toks.length !== qulCount.get(k)) return null; // a new mismatch: needs a WORD_SPANS entry
  return toks[w.w - 1] ?? null;
}
const rows = new DatabaseSync(layoutFile, { readOnly: true })
  .prepare("SELECT page_number, line_number, line_type, is_centered, first_word_id, last_word_id, surah_number FROM pages ORDER BY page_number, line_number").all();

const failures = [];
const pages = [];
const rukuEnds = [];
let lastHeader = 0;
for (const r of rows) {
  const pn = Number(r.page_number);
  while (pages.length < pn) pages.push({ n: pages.length + 1, l: [] });
  const page = pages[pn - 1];
  const type = String(r.line_type);
  if (type === "surah_name") {
    lastHeader = Number(r.surah_number);
    page.l.push({ t: "h", s: lastHeader, x: "سُورَةُ " + meta.Sura[lastHeader][4] });
  } else if (type === "basmallah") {
    page.l.push({ t: "b", s: Number(r.surah_number) || lastHeader, x: BISMILLAH + " " + AYAH_END });
  } else {
    const toks = [], runs = [];
    for (let wi = Number(r.first_word_id); wi <= Number(r.last_word_id); wi++) {
      const w = words.get(wi);
      if (!w) { failures.push(`p${pn} l${r.line_number}: word ${wi} missing`); continue; }
      let text;
      if (TEXT === "dk") {
        text = dkText(w);
        if (text == null) { failures.push(`p${pn} l${r.line_number}: ${w.s}:${w.a}:${w.w} has no matching DigitalKhatt word`); continue; }
      } else {
        // a bare ayah number becomes "۝n" so the font draws the ayah ring (the loader treats both as an ayah end)
        text = DIGITS_ONLY.test(w.text) ? AYAH_END + w.text : w.text;
      }
      toks.push(text);
      const last = runs[runs.length - 1];
      if (last && last[0] === w.s && last[1] === w.a) last[2]++; else runs.push([w.s, w.a, 1]);
      if (text.includes(RUKU_SIGN)) rukuEnds.push([pn - 1, page.l.length, w.s, w.a]);
    }
    const ln = { t: "a", x: toks.join(" "), k: runs };
    if (Number(r.is_centered)) ln.c = 1;
    page.l.push(ln);
  }
}

// checks: every ayah exactly once in order, no page over the line count
const seen = new Set();
let prev = [0, 0];
for (const p of pages) {
  if (p.l.length > lines) failures.push(`page ${p.n}: ${p.l.length} lines (max ${lines})`);
  for (const ln of p.l) for (const [s, a] of ln.k || []) {
    const key = `${s}:${a}`;
    if (!seen.has(key)) {
      if (s < prev[0] || (s === prev[0] && a < prev[1])) failures.push(`out of order at ${key}`);
      seen.add(key); prev = [s, a];
    }
  }
}
for (let s = 1; s <= 114; s++) for (let a = 1; a <= ayahCounts[s]; a++) if (!seen.has(`${s}:${a}`)) failures.push(`missing ${s}:${a}`);

const M = {
  id, title: opt("--title", `${lines}-line IndoPak`), lines, nav: "para", script: "indopak", dir: "rtl",
  font: { family: "DigitalKhatt IndoPak", file: "fonts/DigitalKhattIndoPak.ttf", licence: "SIL OFL 1.1", by: "Amine Anane, Tarteel Inc. (DigitalKhatt)" },
  paraStarts: INDOPAK_PARA_STARTS,
  note: `Imported from QUL exports (${path.basename(layoutFile)}, ${path.basename(wordsFile)}).`,
  sources: [{ what: "Page layout and word text", name: "Quranic Universal Library (QUL), Tarteel", url: "https://qul.tarteel.ai/resources/mushaf-layout", licence: "QUL: no copyright information listed for the resource; QUL FAQ allows use in projects with credit", files: [path.basename(layoutFile), path.basename(wordsFile)] }],
};
if (failures.length) { console.error(failures.slice(0, 40).join("\n")); console.error(`${failures.length} problems; nothing written`); process.exit(1); }
const r = emitMushaf({ M, pages, rukuEnds, meta, out: OUT });
writeMushafList(OUT);
if (r.failures.length) { console.error(r.failures.join("\n")); process.exit(1); }
console.log(`OK: ${id} written to ${OUT}`);

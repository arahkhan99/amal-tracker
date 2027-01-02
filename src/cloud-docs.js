/*
 * The shape of the cloud backup's documents (src/cloud.js): fingerprints to skip unchanged writes, the year documents
 * (split when a year grows big), the size guard and the trim of reader history. Pure functions, no Firebase.
 */
import { backfillReads, READER_KEEP as K } from "./store.js";
import { dkey } from "./util.js";

/** Firestore refuses documents over 1 MiB; warn well before that, and never send one over the hard limit (it would
 *  fail the whole batch, so nothing would sync any more). Sizes are UTF-8 bytes of the JSON string. */
export const DOC_WARN_BYTES = 700 * 1024, DOC_MAX_BYTES = 1000 * 1000;

/** 53-bit string hash (cyrb53) plus the length: the fingerprint of what a document holds, kept to skip unchanged writes. */
export function hash(s) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + "." + s.length;
}
/** A year's days in date order, so the same days give the same JSON (and hash) on every phone. */
export const sortedDays = days => Object.fromEntries(Object.keys(days).sort().map(k => [k, days[k]]));
export const newRev = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
/** UTF-8 size of a string, which is what Firestore counts. */
export const byteSize = s => new TextEncoder().encode(s).length;
/** Size guard for one document's JSON: warns over DOC_WARN_BYTES, and true (leave it out) over DOC_MAX_BYTES. */
export function tooBig(what, json) {
  if (json.length * 3 < DOC_WARN_BYTES) return false; // UTF-8 is at most 3 bytes per UTF-16 unit: can't be near
  const bytes = byteSize(json);
  if (bytes > DOC_MAX_BYTES) { console.warn(`cloud: ${what} is ${bytes} bytes, over the limit; not uploaded`); return true; }
  if (bytes > DOC_WARN_BYTES) console.warn(`cloud: ${what} is ${bytes} bytes, nearing Firestore's 1 MiB limit`);
  return false;
}

/** JSON with object keys sorted and lists of plain values sorted, for comparing only: the same days give the same text
 *  whichever phone merged them (store.mergeQuranDay joins page lists in the order it meets them, so two phones can hold
 *  the same pages in a different order, and comparing raw JSON would make them overwrite each other forever). */
export function canonicalJson(v) { return JSON.stringify(canon(v)); }
function canon(v) {
  if (Array.isArray(v)) {
    const a = v.map(canon);
    return a.every(x => x === null || typeof x !== "object") ? a.sort((x, y) => (String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0)) : a;
  }
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])]));
  return v;
}
/** Fingerprint of a set of days (a year document's content). */
export const hashDays = days => hash(canonicalJson(days));
/** The days of several year documents joined. A day in more than one (a split year next to a full-year document an
 *  older app version wrote, or a half left over from before a re-split) keeps the copy with the newer `u`, whatever
 *  order the documents come in (Firestore returns them by id: 2026, 2026-01 ... 2026-2). */
export function joinDays(list) {
  const out = {};
  for (const days of list) for (const [k, d] of Object.entries(days || {})) if (!out[k] || (d?.u || 0) > (out[k]?.u || 0)) out[k] = d;
  return out;
}

/** One commit stays well under Firestore's 10 MiB request and 500-write limits. */
export const BATCH_BYTES = 8 * 1024 * 1024, BATCH_OPS = 400;
/** Writes ({ bytes, ops }) packed in order into commits under BATCH_BYTES / BATCH_OPS (one write over the limit goes alone). */
export function packBatches(items) {
  const out = [];
  let cur = [], bytes = 0, ops = 0;
  for (const it of items) {
    if (cur.length && (bytes + it.bytes > BATCH_BYTES || ops + it.ops > BATCH_OPS)) { out.push(cur); cur = []; bytes = 0; ops = 0; }
    cur.push(it); bytes += it.bytes; ops += it.ops;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * The year documents for these days: { id, json, days, count }, one per year ("2026"), in date order. A year whose JSON
 * would pass DOC_WARN_BYTES (a long note every day) is split into halves ("2026" Jan-Jun, "2026-2" Jul-Dec), and a
 * half still too big into months ("2026-01"...). Every app version reads all documents under years/ and joins their
 * days (this one with joinDays), so a split year restores everywhere; cloud.js deletes the documents of a year that
 * its current split no longer uses when it writes that year. A month that is still over DOC_MAX_BYTES is left out by tooBig.
 */
export function yearDocs(days) {
  const fits = json => json.length * 3 < DOC_WARN_BYTES || byteSize(json) <= DOC_WARN_BYTES;
  const groups = (keys, idOf) => {
    const g = {};
    for (const k of keys) (g[idOf(k)] ||= []).push(k);
    return Object.entries(g);
  };
  const out = [];
  const emit = (id, keys, split) => {
    const part = Object.fromEntries(keys.map(k => [k, days[k]])), json = JSON.stringify(part);
    if (!split || fits(json)) out.push({ id, json, days: part, count: keys.length });
    else split(keys);
  };
  // Only real day keys: the rules (firestore.rules) refuse a year id that isn't yyyy / yyyy-2 / yyyy-mm, and one bad
  // key (a hand-edited backup) would then fail every commit, the main document's too
  for (const [y, keys] of groups(Object.keys(days).filter(k => /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(k)).sort(), k => k.slice(0, 4))) {
    emit(y, keys, ks => {
      for (const [id, half] of groups(ks, k => (k.slice(5, 7) <= "06" ? y : `${y}-2`))) {
        emit(id, half, hs => { for (const [mid, mk] of groups(hs, k => k.slice(0, 7))) emit(mid, mk, null); });
      }
    });
  }
  return out;
}

/**
 * Reader progress kept per day (S.tools.adhkar, .afterSalah, .read, .manzil, .durud) or per week (S.tools.hizb.weeks),
 * and how many keys of each a sync keeps: exactly what each reader keeps itself (its own prune in views/tools and
 * reading.js). The cloud merge joins both copies' maps, so without trimming after it every day a reader dropped came
 * back from the cloud copy and the main document grew ~555 KB a year for a user of every reader (tests/doc-size.test.js).
 * What the readers use of it: today's state, last night's (a night reading after midnight belongs to the evening
 * before), tomorrow's (Thursday night's al-Kahf, ad-Dukhān and forty durūd belong to Friday), the current Hizb week
 * (its manzils, the resume place and the khatm), and Read's "Last read Fri 14 Nov" under durūd (the newest earlier day
 * in S.tools.durud). The rest of the window is margin: while a stamp is kept, a reading whose day record another phone
 * overwrote with a later edit of that day is put back into day.reads (store.backfillReads after the merge). It costs
 * ~17 KB in all (read 7, Hizb 5, Manzil 2.5, durūd 2 for a daily user). Provisions no longer need the history:
 * store.backfillReads has copied every counted reading in it into the day log (day.reads) before anything is cut.
 * The Hizb khatm count (hizb.khatms) is its own number, never cut.
 */
export const TOOL_DAYS = { adhkar: K.adhkar, afterSalah: K.afterSalah, read: K.read, manzil: K.manzil, durud: K.durud }; // 40, 14, 40, 40, 14
export const TOOL_WEEKS = { hizb: K.hizbWeeks }; // 30
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const newest = (map, n) => Object.fromEntries(Object.keys(map).sort().slice(-n).map(x => [x, map[x]]));
/**
 * The state as a sync keeps it: every counted reading copied into the day log first (store.backfillReads; days after
 * `now` wait), then those maps cut to their newest keys. The same object when nothing needs filling or cutting. If the
 * fill fails, nothing is cut (never a trim without the fill).
 */
export function trimTools(st, now = new Date()) {
  let base;
  try { base = backfillReads(st, { today: dkey(now) }); } catch (e) { console.warn("cloud: reads backfill failed; tool history kept", e); return st; }
  let out = base;
  const copy = () => { if (out === base) out = { ...base, tools: { ...base.tools } }; };
  for (const [k, n] of Object.entries(TOOL_DAYS)) {
    const map = base?.tools?.[k];
    if (!isObj(map) || Object.keys(map).length <= n) continue;
    copy();
    out.tools[k] = newest(map, n);
  }
  for (const [k, n] of Object.entries(TOOL_WEEKS)) {
    const weeks = base?.tools?.[k]?.weeks;
    if (!isObj(weeks) || Object.keys(weeks).length <= n) continue;
    copy();
    out.tools[k] = { ...base.tools[k], weeks: newest(weeks, n) };
  }
  return out;
}

// A realistic worst-case ("heavy") user for measuring the Firestore documents the cloud backup writes
// (src/cloud.js doSync): users/{uid} = { state: JSON.stringify(S without days), updatedAt, savedAt } and
// users/{uid}/years/{yyyy} = { days: JSON.stringify({ "yyyy-mm-dd": day, ... }), savedAt }.
//
// The day log is built through the real store functions (setPrayer, setWitr, setSunnah, setAmal, setExcusedRange,
// setRemember, setRead, madeUpPrayer / madeUpFast, the Qurʾān goal's addAutoPages / addAutoSec / addManual ...).
// S.tools is written directly in the shapes its readers document (views/tools/*.js, reading.js), because those
// readers need the DOM.
//
// toolHistory:
//   "all"    (default) every day of the N years is still in S.tools.adhkar / afterSalah / durud / manzil / read and
//            every week in hizb.weeks. This is what the cloud merge alone leaves: each reader prunes its map to the
//            newest 14 / 30 / 40 keys, but store.mergeTools joins both copies' maps on every sync, so the cloud
//            copy's older keys come straight back (see tests/doc-size.test.js "pruned tool days stay pruned").
//            cloud.js trims the merged state (cloud-docs.trimTools, after store.backfillReads), which gives "pruned".
//   "pruned" the maps hold only what the readers' prune() keeps (what the code intends, and what a sync uploads).
import * as store from "../../src/store.js";
import * as qg from "../../src/quran-goal.js";
import { dkey, addDays, PRAYERS } from "../../src/util.js";
import { weekKey, HIZB_WEEK_START } from "../../src/times.js";
import { ADHKAR } from "../../src/tools/data/adhkar.js";
import { AFTER_SALAH, PRAYERS5, unitsFor } from "../../src/tools/data/after-salah.js";
import { DURUD } from "../../src/tools/data/durud.js";

/** What each reader keeps (views/tools/*.js and reading.js prune calls). */
export const PRUNE_LIMITS = { adhkar: 40, afterSalah: 14, durud: 14, manzil: 40, read: 40, hizbWeeks: 30 };

// Mixed English / Arabic / Urdu, so UTF-8 bytes (2 per Arabic letter) are counted honestly.
const NOTE_SAMPLE = "Alhamdulillah, prayed Fajr in the masjid with the family and read Surat al-Kahf after Asr. "
  + "الحمد لله رب العالمين، اللهم تقبل منا إنك أنت السميع العليم. "
  + "آج عصر کے بعد تلاوت کی اور صدقہ دیا۔ Need to make up yesterday's Isha and call Ammi tonight. ";
export function noteOf(len, i = 0) {
  let s = `Day ${i}: `;
  while (s.length < len) s += NOTE_SAMPLE;
  return s.slice(0, len);
}

const CUSTOM_DEEDS = [
  { id: "c_tahajjud", name: "Tahajjud · تهجد", hint: "Before Fajr", detail: "note" },
  { id: "c_istighfar", name: "Istighfār 100×", hint: "", detail: "count" },
  { id: "c_parents", name: "Duʿāʾ for parents", hint: "", detail: "note" },
  { id: "c_ilm", name: "Read a book of ʿilm", hint: "", detail: "note" },
  { id: "c_fast", name: "Nafl fast (Mon/Thu)", hint: "", detail: "none" },
];
const DETAIL = {
  quran: i => `Juz ${(i % 30) + 1} · Sūrat al-Baqarah 2:${(i % 286) + 1}`,
  salawat: i => String(100 + (i % 900)),
  sadaqah: () => "Gave £10 to the masjid fund · صدقة جارية",
  c_tahajjud: () => "8 rakʿāt, then duʿāʾ",
  c_istighfar: () => "100",
  c_parents: () => "رب ارحمهما كما ربياني صغيرا",
  c_ilm: i => `Riyāḍ al-Ṣāliḥīn p.${i % 600}`,
};

/** Keep only the newest n keys (views/tools/core.js prune). */
function prune(obj, n) {
  const ks = Object.keys(obj).sort();
  while (ks.length > n) delete obj[ks.shift()];
}

/**
 * A heavy user: every day of `years` full calendar years (ending this year) fully logged.
 * Options: noteLen (chars of the day note), toolHistory ("all" | "pruned"), excused (6 excused days a month, with
 * remembrance), endYear.
 */
export function heavyState({ years = 5, noteLen = 500, toolHistory = "all", excused = true, endYear = 2026 } = {}) {
  const startYear = endYear - years + 1;
  const first = new Date(startYear, 0, 1, 12), last = new Date(endYear, 11, 31, 12);
  const S = store.defaultState(first);
  S.profile = { ...S.profile, name: "ʿAbdullāh ibn Yūsuf", onboarded: true, gender: "f",
    consent: { version: "2026-11-20", at: Date.now() }, dataConsent: { version: "2026-11-20", at: Date.now(), scope: store.DATA_CONSENT_SCOPE } };
  Object.assign(S.settings, {
    location: { lat: 51.51, lng: -0.13, label: "London, United Kingdom", source: "city" },
    sunnahNafl: true, sunnahGhayr: true, prayerAlerts: true, methodChosen: true, madhhabChosen: true,
    hijri: { method: "committee", committee: "uk-central-hilal", adjust: 0 }, reading: "little", appearance: "dark",
    quranGoal: { type: "khatm", mushaf: "indopak15", total: 610, start: 1, startKey: `${endYear}-01-01`, days: 365 },
    dailyDeeds: ["morning", "evening", "quran", "durud", "hizb", "mulk", "manzil", "sadaqah", ...CUSTOM_DEEDS.map(d => d.id), "ishraq", "duha", "awwabin", "tahajjud"],
    sahabiStart: 3, crashReports: true,
  });
  S.settings.provisions = { ...S.settings.provisions, on: true, home: true, tracker: true, best: 40, offered: true, sig: "hanafi|f|1|1|1" };
  S.amalList.push(...CUSTOM_DEEDS.map(d => ({ ...d })));
  S.qada = { ...S.qada, Fajr: 1e6, Dhuhr: 1e6, Asr: 1e6, Maghrib: 1e6, Isha: 1e6, Witr: 1e6, fasts: 1e6, goal: 150, fastGoal: 10 };
  S.lastQuran = "Juz 30 · Sūrat al-Naba";

  const tools = (S.tools = {
    adhkar: {}, afterSalah: {}, durud: {}, manzil: {}, read: {}, hizb: { weeks: {}, khatms: 0 },
    quran: { mushaf: "indopak15", pages: { indopak15: 432, indopak13: 611, madani15: 77 }, bookmarks: [], look: "paper", night: false, trans: true, read: {} },
    prefs: { translit: true, translation: true, size: 1.2, evWords: true },
    cleared: {},
  });
  for (let n = 1; n <= 150; n++) tools.quran.bookmarks.push({ m: ["indopak15", "indopak13", "madani15"][n % 3], n: (n * 7) % 600 + 1, at: 1.7e12 + n * 864e5 });

  const fullCounts = units => Object.fromEntries(units.map(it => [it.n, it.u]));
  const adhkarUnits = ADHKAR.map(it => ({ n: it.n, u: it.count != null ? [it.count] : it.parts.map(p => p.count || 1) }));
  const asUnits = Object.fromEntries(PRAYERS5.map(p => [p, AFTER_SALAH.map(it => ({ n: it.n, u: unitsFor(it, p) }))]));
  const durudAll = DURUD.map(d => d.n);

  let i = 0;
  for (let d = new Date(first); d <= last; d = addDays(d, 1), i++) {
    const k = dkey(d), now = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0), t = now.getTime();
    const isExcused = excused && d.getDate() <= 6;
    if (isExcused) {
      store.setExcusedRange(S, k, k, true, now);
      for (const p of PRAYERS) store.setRemember(S, k, p, true, now);
      for (const a of store.amalForDay(S, k)) store.setAmal(S, k, a.id, true, DETAIL[a.id]?.(i) || "", now);
    } else {
      // One prayer missed then made up the same day: qada.addedLog gets a key for the day (as in real use)
      store.setPrayer(S, k, "Fajr", "missed", now);
      store.setPrayer(S, k, "Fajr", "madeup", now);
      for (const p of PRAYERS.slice(1)) store.setPrayer(S, k, p, i % 3 ? "congregation" : "ontime", now);
      store.setWitr(S, k, "done", now);
      for (const p of [...PRAYERS, "day"]) for (const c of store.sunnahChips(S, k, p, { all: true })) store.setSunnah(S, k, c.id, true, now);
      for (const a of S.amalList) store.setAmal(S, k, a.id, true, DETAIL[a.id]?.(i) || "", now);
    }
    for (const r of ["hizb", "mulk", "kahf", "manzil", "yasinAm", "yasinPm", "waqiah", "dukhan"]) store.setRead(S, k, r, true);
    // Qurʾān goal reading: 20 pages in the reader, time on two phones, "I read…" entries (one edited, one removed)
    if (!isExcused) {
      qg.addAutoPages(S, k, Array.from({ length: 20 }, (_, j) => `indopak15:${((i * 20 + j) % 610) + 1}`));
      qg.addAutoSec(S, k, "k3j9xq", 1800 + (i % 600));
      qg.addAutoSec(S, k, "p7a2mz", 900 + (i % 300));
      const a = qg.addManual(S, k, { unit: "pages", n: 4 }, now);
      const b = qg.addManual(S, k, { unit: "min", n: 15 }, now);
      qg.addManual(S, k, { unit: "juz", n: 0.5 }, now);
      qg.editManual(S, k, a.id, { unit: "pages", n: 6 }, new Date(t + 60e3));
      qg.removeManual(S, k, b.id, new Date(t + 120e3));
    }
    S.days[k].note = noteOf(noteLen, i);
    S.days[k].u = t;
    // Make-ups prayed back every day (qada.dayLog / monthLog)
    for (let j = 0; j < 5; j++) store.madeUpPrayer(S, PRAYERS[j], now);
    store.madeUpPrayer(S, "Witr", now);
    if (i % 2) store.madeUpFast(S, now);

    // S.tools: every reader used every day
    tools.adhkar[k] = { morning: { c: fullCounts(adhkarUnits), done: t - 3e6 }, evening: { c: fullCounts(adhkarUnits), done: t + 2e7 } };
    tools.afterSalah[k] = Object.fromEntries(PRAYERS5.map((p, j) => [p, { c: fullCounts(asUnits[p]), done: t + j * 1e7 }]));
    tools.durud[k] = { read: durudAll.slice(), done: t + 3e6 };
    tools.manzil[k] = { morning: t - 2e6, evening: t + 2.2e7 };
    tools.read[k] = { durud: t + 3e6, mulk: t + 3.6e7, yasinAm: t - 1e6, yasinPm: t + 2.5e7, waqiah: t + 2.6e7, kahf: t + 1e7, dukhan: t + 3.5e7 };
    const wk = weekKey(now, HIZB_WEEK_START), ws = (tools.hizb.weeks[wk] ||= { read: {} });
    ws.read[d.getDay() + 1] = t + 4e6;
    if (Object.keys(ws.read).length >= 7 && !ws.khatm) { ws.khatm = t + 4e6; tools.hizb.khatms++; }
  }

  // Excused mode on right now (a period that started in the last days of the log)
  S.excusedMode = { since: dkey(addDays(last, -2)) };

  // Clear notes (tombstones) for the last 60 days (store.CLEARED_MS): three unticks a day
  const lastT = last.getTime();
  for (let j = 0; j < 60; j++) {
    const k = dkey(addDays(last, -j)), at = lastT - j * 864e5;
    tools.cleared[`adhkar/${k}/evening/done`] = at;
    tools.cleared[`manzil/${k}/morning`] = -at;
    tools.cleared[`read/${k}/mulk`] = at;
  }

  if (toolHistory === "pruned") {
    prune(tools.adhkar, PRUNE_LIMITS.adhkar);
    prune(tools.afterSalah, PRUNE_LIMITS.afterSalah);
    prune(tools.durud, PRUNE_LIMITS.durud);
    prune(tools.manzil, PRUNE_LIMITS.manzil);
    prune(tools.read, PRUNE_LIMITS.read);
    prune(tools.hizb.weeks, PRUNE_LIMITS.hizbWeeks);
  }
  S.createdKey = dkey(first);
  S.updatedAt = lastT;
  return S;
}

const enc = new TextEncoder();
/** Firestore's size of a string value: UTF-8 bytes + 1. */
export const strBytes = s => enc.encode(s).length + 1;
// Document overhead (32) + its name (users/{28-char uid}[/years/yyyy], ~16 bytes per segment) + savedAt
// (field name + 8-byte timestamp): a generous ~100 bytes, as in the Firestore storage-size rules.
const DOC_OVERHEAD = 100;

/**
 * The size of each document doSync writes, as Firestore counts it:
 * { mainBytes, years: { yyyy: bytes }, maxYearBytes, mainByKey: { key: bytes of JSON.stringify(S[key]) },
 *   toolsByKey, qadaByKey } (the by-key numbers are the JSON bytes of each part, for the breakdown).
 */
export function docSizes(S) {
  const { days, ...rest } = S;
  const mainBytes = strBytes("state") + strBytes(JSON.stringify(rest)) + strBytes("updatedAt") + 8 + DOC_OVERHEAD;
  const byYear = {};
  for (const [k, v] of Object.entries(days || {})) (byYear[k.slice(0, 4)] ||= {})[k] = v;
  const years = {};
  for (const [y, d] of Object.entries(byYear)) years[y] = strBytes("days") + strBytes(JSON.stringify(d)) + DOC_OVERHEAD;
  const json = v => (v === undefined ? 0 : enc.encode(JSON.stringify(v)).length);
  const by = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, json(v)]).sort((a, b) => b[1] - a[1]));
  return {
    mainBytes, years, maxYearBytes: Math.max(0, ...Object.values(years)),
    mainByKey: by(rest), toolsByKey: by(S.tools), qadaByKey: by(S.qada),
  };
}

/** Bytes per day of one year's document (the day log), for growth estimates. */
export const perDay = (bytes, days) => Math.round(bytes / days);

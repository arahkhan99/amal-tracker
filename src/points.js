/*
 * Provisions & levels (zād = provision for the journey). A pure function over the stored history:
 * same input, same output. No writes, no clock, no DOM. Pass `today` ("YYYY-MM-DD") in from the caller.
 *
 * Nothing here is stored or synced. Totals are always recalculated from S.days and S.qada (readings: day.reads, plus the readers' recent dated state in S.tools, readsByDay), so a new
 * WEIGHTS version simply re-counts the whole history. The only stored values are in
 * S.settings.provisions: the weights version in use and the best level shown (levels never go down).
 *
 * Rules shared with the rest of the app:
 * - Fard: statusOf (an unlogged prayer on an excused day is "excused"; a status logged on an excused day counts as logged).
 * - Sunnah: only chips that are logged AND still allowed by their fard's status (store.sunnahDone's rule:
 *   no chips after a missed or excused fard; after "made up" only Fajr's 2 before; none on an excused day).
 *   Visibility settings (ghayr / nafl / Jumuʿah) don't remove what was logged.
 * - Witr: only where the Witr chip is allowed (store.witrChip: not on an excused day, not when ʿIshāʾ is excused).
 * - Remembrance at prayer time: only on a prayer whose status is excused.
 * - The nafl add-on (madhhab.NAFL_ADDON: Ishrāq, Duhā, Awwābīn, Tahajjud) is logged as sunnah items but counts as
 *   good deeds: 1 each, inside the good deeds' daily cap, and not in the sunnah count (so each counts once).
 * - Readings done in Read (Hizb, al-Mulk, al-Kahf, the Manzil; readsByDay) count as good deeds, one each a
 *   day, inside the same daily cap. Al-Mulk, al-Kahf and the Manzil are recitation, so they count nothing on
 *   an excused day (Read leaves them off that day's list too); the Hizb is duʿāʾ and still counts.
 * - Tasbīh sets finished in the counter (src/tasbih.js setsDone: Tasbīh Fātimah, each of the three tasbīhāt at 100,
 *   Lā ilāha illallāh at 100, a custom tasbīh at target × rounds) count as good deeds, one each a day, inside the
 *   same daily cap, on excused days too (dhikr). Owner's decision of 31 Dec 2026, approved 1 Jan 2027 (no minimum
 *   amount). The Durūd step is the Durūd good deed: with the Durūd / Salawāt deed or a durūd reading the same day it
 *   adds nothing more (one good deed for durūd a day, owner 1 Jan 2027).
 *   Their counts live in the day record (day.tb), so they are part of the history like everything else.
 * - Days before S.createdKey and days after `today` count as nothing.
 * - Today: an excused prayer (and its remembrance) counts only once its time has begun. The caller passes
 *   `started`, today's prayers already begun (times.startedPrayers), since this file never reads the clock.
 *   Past days count in full; without `started` every prayer counts.
 */
import { PRAYERS, dkey, addDays, parseKey } from "./util.js";
import { statusOf, toolReads, DAY_READS } from "./store.js";
import { madhhabOf, itemById, sunnahAllowed, NAFL_ADDON_IDS } from "./rules/madhhab.js";
import { setsDone } from "./tasbih.js";

/** Versioned weights. The scholar tunes a new version (v2, ...); everything is recalculated from history. */
export const WEIGHTS = {
  v1: {
    fard: { congregation: 5, ontime: 3, madeup: 1, missed: 0 },
    fardOntimeHomeFull: 5,                 // "Prayer at home counts in full" (sisters): on time = 5
    excused: { base: 3, remembrance: 5 },  // approved by the scholar (Nov 2026): 3 per prayer time, 5 with remembrance at prayer time
    witr: { done: 2, madeup: 1, missed: 0 },
    sunnah: { each: 1, cap: 10 },          // sunnah muʾakkadah, ghayr, nafl, Duhā, Tahajjud, ...
    deeds: { each: 1, cap: 10 },           // Good Deeds ticked done
    makeups: { each: 1, cap: 5 },          // make-up prayers and fasts completed that day
    fast: null,                            // Ramadan fasts: not counted until the scholar approves FAST_PROPOSAL
  },
};
/**
 * Ramadan fasts (docs/plan/ramadan.md §9, a PROPOSAL awaiting the scholar): a fast kept 5, outside the sunnah and
 * good-deeds caps (a fard, like a prayer); not fasting with hayd / nifās 5 (as excused prayers: obeying Allah by not
 * fasting); illness, travel or another reason 0 (never negative; the make-up fast earns the usual 1 later).
 * Tarāwīh needs nothing new: it is a sunnah chip (1, inside the sunnah cap). Once approved, a new weights version sets
 * fast: FAST_PROPOSAL (so the whole history is counted again the same way).
 */
export const FAST_PROPOSAL = { fasted: 5, hayd: 5, illness: 0, travel: 0, other: 0 };
export const CURRENT = "v1";
export const weightsFor = version => WEIGHTS[version] || WEIGHTS[CURRENT];

/**
 * Readings that count as one good deed each when done that day (scholar, 18 Nov 2026), without being on the
 * editable deeds list. QURAN_READS are left out on an excused day.
 */
export const READ_IDS = ["hizb", "mulk", "kahf", "manzil", "yasinAm", "yasinPm", "waqiah", "dukhan"];
const QURAN_READS = new Set(["mulk", "kahf", "manzil", "yasinAm", "yasinPm", "waqiah", "dukhan"]);
const isKey = k => /^\d{4}-\d{2}-\d{2}$/.test(k);

/**
 * Readings done per day: { "YYYY-MM-DD": ["hizb", "mulk", ...] } (each id at most once a day). Joined from
 * - day.reads (store.DAY_READS; written by Read's ticks and the readers with store.setRead, and filled in from the
 *   readers' history by store.backfillReads on load and before every cloud trim), and
 * - the readers' own dated state (store.toolReads: S.tools.read, .manzil, .durud and the Hizb weeks), for the
 *   days still in it. A sync cuts that state to the days the readers use (cloud-docs.trimTools) only after
 *   backfillReads has copied every reading in it into day.reads, so the join gives the same answer before and after.
 * Durūd / Salawāt (merged 19 Nov 2026): a durūd tick or a finished forty durūd counts on its day, as the salawāt
 * deed (countedReads drops it when day.amal.salawat is ticked too, so it is one good deed a day).
 */
export function readsByDay(S) {
  const out = {};
  const add = (k, id) => { if (!isKey(k)) return; const l = (out[k] ||= []); if (!l.includes(id)) l.push(id); };
  for (const [k, d] of Object.entries(S.days || {})) for (const id of DAY_READS) if (d?.reads?.[id]) add(k, id);
  for (const [k, ids] of Object.entries(toolReads(S.tools))) for (const id of ids) add(k, id);
  return out;
}
/** The readings that count on a day record: QURAN_READS not on an excused day. */
export const countedReads = (day, reads) => (reads || []).filter(id => (READ_IDS.includes(id) && !(day?.excused && QURAN_READS.has(id))) || (id === "durud" && !day?.amal?.salawat?.done));

/** Provisions needed to reach level n: 100·n·(n−1). L1 0, L2 200, L3 600, L4 1,200, L5 2,000, L10 9,000. */
export const needFor = n => 100 * n * (n - 1);

/** Level for a total: the largest n with needFor(n) <= total (at least 1). */
export function levelFor(total) {
  const t = Math.max(0, Number(total) || 0);
  let n = Math.max(1, Math.floor((1 + Math.sqrt(1 + t / 25)) / 2));
  while (needFor(n + 1) <= t) n++;
  while (n > 1 && needFor(n) > t) n--;
  return n;
}

/**
 * Provisions for one day record: { total, parts: [{ id, kind, n, ... }] } (drives the day breakdown).
 * opts: { w (weights object, default CURRENT), homeFull (sisters' rule), makeups (completed that day),
 *         reads (readings done that day, from readsByDay: they join the good deeds and their cap),
 *         tasbih (tasbīh sets finished that day, from tasbih.setsDone: they join the good deeds and their cap too),
 *         madhhab (for sunnah item lookup, default Hanafi), started (for today: the prayers whose time has
 *         begun; an excused prayer not in it counts nothing yet. Omit for a past day: all have begun) }
 */
export function dayProvisions(day, { w = WEIGHTS[CURRENT], homeFull = false, makeups = 0, reads, tasbih, madhhab, started } = {}) {
  const parts = [];
  let nafl = [];
  if (day) {
    const excusedDay = !!day.excused;
    for (const p of PRAYERS) {
      const s = statusOf(day, p);
      if (!s) continue;
      if (s === "excused" && started && !started.includes(p)) continue; // its time hasn't begun yet
      let n, remember = false;
      if (s === "excused") { remember = !!day.remember?.[p]; n = remember ? w.excused.remembrance : w.excused.base; }
      else if (s === "ontime" && homeFull) n = w.fardOntimeHomeFull;
      else n = w.fard[s] ?? 0;
      parts.push(remember ? { id: p, kind: "fard", status: s, remember, n } : { id: p, kind: "fard", status: s, n });
    }
    const witrAllowed = !excusedDay && statusOf(day, "Isha") !== "excused";
    if (day.witr && witrAllowed) parts.push({ id: "witr", kind: "witr", status: day.witr, n: w.witr[day.witr] ?? 0 });
    const m = madhhabOf({ madhhab });
    const logged = Object.keys(day.sunnah || {}).filter(id => {
      if (!day.sunnah[id]) return false;
      const item = itemById(id, m);
      return !!item && sunnahAllowed(item, item.prayer ? statusOf(day, item.prayer) : null, { excusedDay });
    });
    // The nafl add-on (Ishrāq, Duhā, Awwābīn, Tahajjud) counts as good deeds (below), never also as sunnah
    nafl = logged.filter(id => NAFL_ADDON_IDS.includes(id));
    const sun = logged.length - nafl.length;
    if (sun) parts.push({ id: "sunnah", kind: "sunnah", count: sun, n: Math.min(sun * w.sunnah.each, w.sunnah.cap) });
    // a Ramadan fast (day.fast, store.setFast), only in a weights version that counts fasts (FAST_PROPOSAL)
    if (w.fast && (day.fast === "fasted" || day.fast === "notFasting")) {
      const k = day.fast === "fasted" ? "fasted" : ["illness", "travel", "hayd"].includes(day.fastWhy) ? day.fastWhy : "other";
      parts.push({ id: "fast", kind: "fast", status: k, n: Math.max(0, w.fast[k] || 0) });
    }
  }
  // good deeds, the nafl add-on, the readings (a day with only a reading may have no day record) and the tasbīh sets, one cap
  const rd = countedReads(day, reads);
  // Durūd is one good deed a day whichever way it was done (owner, 1 Jan 2027): the Durūd / Salawāt deed, a durūd
  // reading, or the tasbīh step "three.durud" at its amount. The step counts only when neither of the others does.
  const durudElse = !!day?.amal?.salawat?.done || rd.includes("durud");
  const tb = Array.isArray(tasbih) ? [...new Set(tasbih)].filter(id => !(id === "three.durud" && durudElse)) : [];
  const deeds = Object.values(day?.amal || {}).filter(a => a?.done).length + rd.length + nafl.length + tb.length;
  if (deeds) parts.push({ id: "deeds", kind: "deeds", count: deeds, n: Math.min(deeds * w.deeds.each, w.deeds.cap), ...(rd.length ? { reads: rd } : {}), ...(nafl.length ? { nafl } : {}), ...(tb.length ? { tasbih: tb } : {}) });
  if (makeups > 0) parts.push({ id: "makeups", kind: "makeups", count: makeups, n: Math.min(makeups * w.makeups.each, w.makeups.cap) });
  return { total: parts.reduce((a, b) => a + b.n, 0), parts };
}

const daysInMonth = ym => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
const logCount = v => (v?.prayers || 0) + (v?.fasts || 0);

/**
 * Make-ups completed per day: { "YYYY-MM-DD": n }. Exact from qada.dayLog (prayers + fasts).
 * Older months were only counted per month (qada.monthLog), so whatever a month's total holds beyond its
 * dayLog entries is approximated, prayers and fasts each on their own: spread evenly over the month's days
 * from max(month start, createdKey) to the month's end, skipping only days whose dayLog has a non-zero count
 * of that kind, at most `cap` a day. So the month earns min(remainder, cap × those days), the same 5-a-day
 * limit as exact days. Remainders (when it doesn't divide evenly) go to the month's later days.
 * The split never depends on `today`, so a past day's share stays put as time goes on; days after `today`
 * just aren't credited yet. Spread days are listed in `approx`.
 */
export function makeupsByDay(S, { today, cap = WEIGHTS[CURRENT].makeups.cap } = {}) {
  const q = S.qada || {}, dl = q.dayLog || {}, out = {}, approx = new Set();
  const created = S.createdKey || "";
  for (const [k, v] of Object.entries(dl)) { const n = logCount(v); if (n > 0) out[k] = n; }
  for (const [ym, v] of Object.entries(q.monthLog || {})) {
    for (const kind of ["prayers", "fasts"]) {
      let rest = v?.[kind] || 0;
      for (const [k, x] of Object.entries(dl)) if (k.startsWith(ym + "-")) rest -= x?.[kind] || 0;
      if (rest <= 0) continue;
      const free = [];
      for (let d = 1, len = daysInMonth(ym); d <= len; d++) {
        const k = `${ym}-${String(d).padStart(2, "0")}`;
        if (k < created || dl[k]?.[kind] > 0) continue;
        free.push(k);
      }
      if (!free.length) continue;
      const give = Math.min(rest, cap * free.length), each = Math.floor(give / free.length), extra = give % free.length;
      free.forEach((k, i) => {
        const n = each + (i >= free.length - extra ? 1 : 0);
        if (n > 0 && !(today && k > today)) { out[k] = (out[k] || 0) + n; approx.add(k); }
      });
    }
  }
  return { byDay: out, approx };
}

/**
 * Provisions over the history: { total, level, need, next, toNext, byDay, version, daysLogged, since }.
 * opts: { version (default settings.provisions.weights), from, to (inclusive keys), today (key; days after it
 *         count nothing), started (today's prayers already begun, see dayProvisions),
 *         homeFull (default settings.provisions.homeFull) }
 * byDay holds each counted day's total; daysLogged = days with provisions; since = the first such day.
 */
export function provisions(S, { version, from, to, today, started, homeFull } = {}) {
  const set = S.settings?.provisions || {};
  const ver = WEIGHTS[version] ? version : WEIGHTS[set.weights] ? set.weights : CURRENT;
  const w = WEIGHTS[ver];
  const hf = homeFull ?? !!set.homeFull;
  const madhhab = madhhabOf(S);
  const made = makeupsByDay(S, { today, cap: w.makeups.cap }).byDay;
  const reads = readsByDay(S);
  const created = S.createdKey || "";
  const byDay = {};
  let total = 0, daysLogged = 0, since = null;
  for (const key of [...new Set([...Object.keys(S.days || {}), ...Object.keys(made), ...Object.keys(reads)])].sort()) {
    if (key < created || (today && key > today) || (from && key < from) || (to && key > to)) continue;
    const t = dayProvisions(S.days?.[key], { w, homeFull: hf, makeups: made[key] || 0, reads: reads[key], tasbih: setsDone(S, key), madhhab, started: key === today ? started : undefined }).total;
    byDay[key] = t;
    total += t;
    if (t > 0) { daysLogged++; since ||= key; }
  }
  const level = levelFor(total);
  return { total, level, need: needFor(level), next: needFor(level + 1), toNext: needFor(level + 1) - total, byDay, version: ver, daysLogged, since };
}

/** One day's breakdown with the app's settings applied (for the Tracker sheet). started: as provisions(). */
export function dayBreakdown(S, key, { today, version, started } = {}) {
  const set = S.settings?.provisions || {};
  const w = weightsFor(version || set.weights);
  if (key < (S.createdKey || "") || (today && key > today)) return { total: 0, parts: [] };
  const made = makeupsByDay(S, { today, cap: w.makeups.cap }).byDay[key] || 0;
  return dayProvisions(S.days?.[key], { w, homeFull: !!set.homeFull, makeups: made, reads: readsByDay(S)[key], tasbih: setsDone(S, key), madhhab: madhhabOf(S), started: key === today ? started : undefined });
}

/**
 * The level to show: never lower than the best level shown before (settings.provisions.best), even when a
 * new weights version lowers the total. opts as provisions(), or { level } to skip the recount.
 */
export function displayLevel(S, opts = {}) {
  const level = opts.level ?? provisions(S, opts).level;
  return Math.max(S.settings?.provisions?.best || 1, level);
}

/** Monday..today of the week holding `today`, as { from, to } keys (for "This week so far"). */
export function weekRange(today, start = 1) {
  const d = parseKey(today);
  const back = (d.getDay() - start + 7) % 7;
  return { from: dkey(addDays(d, -back)), to: today };
}

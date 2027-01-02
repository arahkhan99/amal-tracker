/*
 * Personal goals: what each goal counts, and how a day, a week and a month went (rules only, no DOM). The data and its
 * merge: src/goals-data.js. The screens and the API other features call (A.openSetGoal): src/views/goals.js.
 *
 * Everything here is worked out from logs the app already keeps; nothing is stored:
 *   prayers  the five or one prayer, on time / in congregation / prayed (day.prayers, store.statusOf)
 *   sunnah   the measured sunnah of the day (stats.sunnahMeasureDay: rakʿahs or prayers, by madhhab)
 *   witr     Witr prayed or made up (day.witr)
 *   nafl     Ishrāq, Duhā, Awwābīn, Tahajjud (madhhab.NAFL_ADDON; day.sunnah via store.sunnahDone)
 *   quran    pages / juzʾ / minutes read (src/quran-goal.js dayReading: the reader, its minutes and "I read…")
 *   read     a reading done (day.reads: store.DAY_READS — al-Mulk, al-Kahf, the Manzil, Yā-Sīn, Hizb, the forty durūd)
 *   adhkar   the morning and evening adhkār (day.amal.morning / .evening, which Read's tick writes too)
 *   deed     any good deed of the list (day.amal[id])
 *   durud    the durūd count of the day (the salawāt count, or the Tasbīh counter's durūd: the higher, never both)
 *   tasbih   a Tasbīh counter unit (src/tasbih.js countsFor: day.tb)
 *   makeup   make-up prayers or fasts done that day (qada.dayLog)
 *   fast     a fast (you add it; a make-up fast that day counts too, and a Ramadan day logged fasted: day.fast)
 *   mutalaah study pages or minutes (you add it)
 *   custom   your own count and unit (you add it)
 * "You add it" (goal.mode "manual", and the last three always) reads the numbers entered by hand (day.g).
 *
 * The rules (owner's choice, design-review/mockups2/redesign/goals-options v2 / x-options / x-pause):
 * - A day: met (the target), exceeded (the stretch reached; without a stretch only a weekly count of days can exceed),
 *   not met, or not counted. Not counted: paused, an excused day (unless the goal counts them), every prayer excused.
 *   Never "missed" and never a streak. Today is "open" until it is met.
 * - A good week for a daily goal: 5 of 7 days met, fewer when days weren't counted (5 × counted / 7), every one of the
 *   goal's days for a days-of-the-week goal (Mon + Thu fasts). A weekly goal: its number, lowered the same way.
 * - Weeks run Sunday to Saturday (times.weekDates, as the rest of the app).
 * - Suggestions (A small start, and later a gentle raise or lower at most once a month a goal) are worked out here on the
 *   phone from the last days' logs, a little below the person's best, and never stored or sent anywhere.
 * Goals add no Provisions points (see goals-data.js).
 */
import * as store from "./store.js";
import { PRAYERS, dkey, parseKey, addDays, ymKey } from "./util.js";
import { weekDates } from "./times.js";
import { NAFL_ADDON, itemById, madhhabOf } from "./rules/madhhab.js";
import { sunnahMeasureDay } from "./stats.js";
import { dayReading, amountIn, pagesIn, mushafOf, goalOf as quranGoalOf, planStatus } from "./quran-goal.js";
import { countsFor, PRESETS as TB_PRESETS, presetDefs as tbPresets, customDefs as tbCustom } from "./tasbih.js";
import { isOn, toolVisible, progressOn } from "./features.js";
import { GOALS as G, prayerName, READ, SUNNAH_NAME } from "./strings.js";
import * as GD from "./goals-data.js";

export { GD };
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);

/* =================================================================================================
   Sources
   ================================================================================================= */
const LVL_OK = { cong: s => s === "congregation", ontime: s => s === "congregation" || s === "ontime", prayed: store.isPrayed };
/**
 * Tasbīh said as a whole set (Tasbīh Fātimah: 33 + 33 + 34, in order): a goal counts sets, keyed by the set's last unit
 * (the tasbīh set-done screen makes it so), { [unit]: { per, name } }: per, that unit's count in one set (34); name, the
 * set's own ("Tasbīh Fātimah", not its last step's). Tasbīh Fātimah is fixed (tasbih.js: no chosen amount), so the
 * defaults are right here.
 */
export const TB_SETS = Object.fromEntries(TB_PRESETS.filter(p => p.counts === "set" && p.steps.length > 1).map(p => {
  const last = p.steps[p.steps.length - 1];
  return [last.unit, { per: last.target * (last.rounds || 1), name: p.name }];
}));
/**
 * Tasbīh units a goal can count: [{ unit, name, target, sets? }] (the presets' steps at their chosen amounts, then the
 * person's own). A set (TB_SETS) is one item, by its own name, counted in sets (target 1); the other presets' steps by
 * their names ("Third kalimah", "Durūd", "Istighfār"), the person's own by theirs.
 */
export function tasbihUnits(S) {
  const out = [];
  for (const p of [...safe(() => tbPresets(S), TB_PRESETS), ...safe(() => tbCustom(S), [])]) {
    const last = p.steps[p.steps.length - 1], set = TB_SETS[last?.unit];
    if (set && !p.custom) { out.push({ unit: last.unit, name: set.name, target: 1, sets: true }); continue; }
    for (const s of p.steps) out.push({ unit: s.unit, name: s.name, target: s.target || 100 });
  }
  return out;
}
/** A day's tasbīh amount for `unit`: whole sets for a set (TB_SETS), else the unit's count. */
const tbAmount = (counts, unit) => { const c = counts[unit] || 0, set = TB_SETS[unit]; return set ? Math.floor(c / set.per) : c; };
const safe = (f, d) => { try { return f(); } catch (e) { return d; } };
const salawatN = day => parseInt(day?.amal?.salawat?.done ? day.amal.salawat.detail : "", 10) || 0;
/**
 * Whether the forty durūd were read on day `key` (the "forty durūd" goal): the reader's own finished mark,
 * S.tools.durud[key].done (kept under the Jumuʿah day when read on Thursday night, as the reader keys it). day.reads.durud
 * is not enough: a plain Durūd / Salawāt tick sets it too. The reader keeps only its last READER_KEEP.durud days, so a
 * day older than every one it kept falls back to the day log: day.reads.durud with the salawāt count of 40 or more that
 * finishing the forty writes.
 */
export function fortyRead(S, key) {
  const t = isObj(S.tools?.durud) ? S.tools.durud : {};
  if (t[key]?.done) return true;
  const kept = Object.keys(t).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  if (kept.length && key >= kept[0]) return false;
  const day = S.days?.[key];
  return !!day?.reads?.durud && salawatN(day) >= 40;
}

/**
 * What each source counts. kind: "auto" (fills in by itself), "manual" (you add it) or "both" (either, the goal's mode).
 * binary: a day is done or not (a target of days). amount(S, key, g, e) → { v, cap? } or null when there is nothing to
 * count that day (cap: the most the day allows, e.g. 3 prayers when two were excused; 0 = not counted).
 */
export const SOURCES = {
  prayers: { kind: "auto", icon: g => (g.p?.p ? "sun" : "arch"), binary: g => !!g.p?.p,
    amount(S, key, g) {
      const day = store.getDay(S, key), ok = LVL_OK[g.p?.lvl] || LVL_OK.ontime;
      if (g.p?.p) { const s = store.statusOf(day, g.p.p); return s === "excused" ? { v: 0, cap: 0 } : { v: ok(s) ? 1 : 0, cap: 1 }; }
      let v = 0, ex = 0;
      for (const p of PRAYERS) { const s = store.statusOf(day, p); if (s === "excused") ex++; else if (ok(s)) v++; }
      return { v, cap: 5 - ex };
    } },
  sunnah: { kind: "auto", icon: () => "arch",
    amount(S, key) { const m = sunnahMeasureDay(S, key); return m.excused ? { v: 0, cap: 0 } : { v: m.got, cap: m.of }; } },
  witr: { kind: "auto", icon: () => "moon", binary: () => true,
    amount(S, key) { const w = store.getDay(S, key).witr; return { v: w === "done" || w === "madeup" ? 1 : 0 }; } },
  nafl: { kind: "both", icon: g => (g.p?.k === "tahajjud" || g.p?.k === "awwabin" ? "moon" : "sun"), binary: () => true,
    amount(S, key, g) { const x = NAFL_ADDON.find(n => n.key === g.p?.k); return { v: x && store.sunnahDone(S, key, x.id) ? 1 : 0 }; } },
  quran: { kind: "auto", icon: () => "book",
    amount(S, key, g, e) {
      const total = pagesIn(mushafOf(S)), r = dayReading(S, key, total);
      return { v: Math.round(amountIn(r, e?.un || g.p?.unit || "pages", total) * 10) / 10 };
    } },
  read: { kind: "both", icon: g => (g.p?.id === "durud" ? "heart" : "book"), binary: () => true,
    amount(S, key, g) { return { v: (g.p?.id === "durud" ? fortyRead(S, key) : store.getDay(S, key).reads?.[g.p?.id]) ? 1 : 0 }; } },
  adhkar: { kind: "both", icon: () => "sparkle",
    amount(S, key, g) {
      const a = store.getDay(S, key).amal || {}, w = g.p?.which;
      return { v: w === "morning" ? (a.morning?.done ? 1 : 0) : w === "evening" ? (a.evening?.done ? 1 : 0) : (a.morning?.done ? 1 : 0) + (a.evening?.done ? 1 : 0), cap: w ? 1 : 2 };
    } },
  deed: { kind: "both", icon: () => "hand", binary: () => true,
    amount(S, key, g) { return { v: store.getDay(S, key).amal?.[g.p?.id]?.done ? 1 : 0 }; } },
  durud: { kind: "both", icon: () => "heart",
    amount(S, key) { return { v: Math.max(salawatN(store.getDay(S, key)), countsFor(S, key)["three.durud"] || 0) }; } },
  tasbih: { kind: "both", icon: () => "beads",
    amount(S, key, g) { return { v: tbAmount(countsFor(S, key), g.p?.unit) }; } },
  makeup: { kind: "auto", icon: () => "undo",
    amount(S, key, g) { return { v: S.qada?.dayLog?.[key]?.[g.p?.k === "fasts" ? "fasts" : "prayers"] || 0 }; } },
  fast: { kind: "manual", icon: () => "leaf", binary: () => true,
    amount(S, key, g) { return { v: GD.manualOn(S, g.id, key) > 0 || S.qada?.dayLog?.[key]?.fasts > 0 || S.days?.[key]?.fast === "fasted" ? 1 : 0 }; } },
  mutalaah: { kind: "manual", icon: () => "pen" },
  custom: { kind: "manual", icon: () => "target" },
};
export const srcOf = g => SOURCES[g?.src] || SOURCES.custom;
export const isBinary = g => !!srcOf(g).binary?.(g);
/** The numbers come from day.g: "You add it" for a source that offers it, or a manual-only source. */
export const isManual = g => srcOf(g).kind === "manual" || (srcOf(g).kind === "both" && g.mode === "manual");
export const iconOf = g => srcOf(g).icon(g);

/** A day's amount for goal g with target entry e: { v, cap }, or null (a source this app version doesn't know). */
export function dayAmount(S, g, key, e = GD.targetOn(g, key)) {
  const src = SOURCES[g.src];
  if (!src) return null;
  if (isManual(g) && g.src !== "fast") return { v: GD.manualOn(S, g.id, key) };
  try { return src.amount ? src.amount(S, key, g, e) : { v: GD.manualOn(S, g.id, key) }; } catch (err) { return null; }
}

/* =================================================================================================
   A day
   ================================================================================================= */
const excused = (S, key) => store.isExcusedDay(S, key);
/** The Qurʾān goal's live target: the reader's goal (settings.quranGoal) decides today's number (a plan's pace too). */
function quranToday(S, g, e, key, todayK) {
  if (g.src !== "quran" || key !== todayK) return e;
  const q = quranGoalOf(S);
  if (!q) return e;
  if (q.type === "khatm") { const p = planStatus(S, q, parseKey(key)); return p.scheduled || p.complete || !p.daily ? e : { ...e, n: p.daily, per: "day", un: "pages" }; }
  return { ...e, n: q.n, per: q.per, un: q.type };
}
/**
 * A "Finish the Qurʾān" plan on day `key`: the pages still to read before that day, or -1 when no plan covers it. The
 * plan is the target entry's own (e.pl: { sk: its first day, tr: pages to read }, goals-data noteQuran), else, for an
 * entry from before pl was kept, the reader's plan now when it began by then. 0: finished before that day, so the
 * days after it aren't judged (dayResult "none", reason "finished"); the finishing day asks only for what was left.
 */
function planLeft(S, g, e, key) {
  if (g.src !== "quran") return -1;
  let pl = e?.pl;
  if (!pl) {
    const q = quranGoalOf(S);
    if (q?.type !== "khatm" || !q.startKey) return -1;
    pl = { sk: q.startKey, tr: Math.max(1, (q.total || pagesIn(q.mushaf)) - (q.start || 1) + 1) };
  }
  if (!pl.sk || key < pl.sk || !(pl.tr > 0)) return -1;
  const total = pagesIn(mushafOf(S));
  let read = 0;
  for (let d = parseKey(pl.sk), k = pl.sk; k < key; d = addDays(d, 1), k = dkey(d)) {
    read += dayReading(S, k, total).pages;
    if (read >= pl.tr) return 0;
  }
  return pl.tr - read;
}

/**
 * How goal g went on day `key` (todayK: today's key):
 * { state, v, n, s, frac, e } with state
 *   "none"   the goal didn't exist that day (before it began, after it was removed, a gap it wasn't running: g.off),
 *            or reason "finished": a "Finish the Qurʾān" plan read to the end before that day (planLeft)
 *   "future" a day still to come
 *   "off"    not one of the goal's days (Mon + Thu fasts on a Tuesday)
 *   "nc"     not counted (paused, excused, every prayer excused): reason "paused" | "excused"
 *   "met" | "ex" (exceeded: the stretch reached) | "short" (a past day not met) | "open" (today, not yet met)
 *   weekly goals: "done" (something counted that day) | "empty"
 */
export function dayResult(S, g, key, todayK) {
  let e = GD.targetOn(g, key);
  if (!e || (g.end && key >= g.end) || GD.offOn(g, key)) return { state: "none" };
  if (key > todayK) return { state: "future", e };
  e = quranToday(S, g, e, key, todayK);
  const left = planLeft(S, g, e, key);
  if (left === 0) return { state: "none", reason: "finished", e };
  if (left > 0 && e.per === "day" && (e.un || "pages") === "pages") e = { ...e, n: Math.max(1, Math.min(e.n, Math.ceil(left))) };
  if (e.per === "day" && e.dw && !e.dw.includes(parseKey(key).getDay())) return { state: "off", e };
  if (GD.pauseOn(g, key)) return { state: "nc", reason: "paused", e };
  if (g.ex !== false && excused(S, key)) return { state: "nc", reason: "excused", e };
  const a = dayAmount(S, g, key, e);
  if (!a) return { state: "nc", reason: "unknown", e };
  if (a.cap === 0) return { state: "nc", reason: "excused", e };
  if (e.per === "week") return { state: a.v > 0 ? "done" : "empty", v: a.v, e };
  const n = a.cap != null ? Math.min(e.n, a.cap) : e.n;
  if (!(n > 0)) return { state: "nc", reason: "excused", e };
  const v = a.v, s = e.s && a.cap == null ? e.s : e.s && e.s <= a.cap ? e.s : 0;
  const met = v >= n;
  return { state: met ? (s && v >= s ? "ex" : "met") : key === todayK ? "open" : "short", v, n, s, frac: Math.min(2, v / n), e };
}
export const isDone = st => st === "met" || st === "ex";
/** Whether day `key` is judged for goal g (counted: met, exceeded, not met or open). */
export const counted = st => st === "met" || st === "ex" || st === "short" || st === "open";

/* =================================================================================================
   A week
   ================================================================================================= */
/** "A good week": days met needed out of `c` counted days (every-day goals 5 of 7; days-of-the-week goals all of them). */
export const weekNeed = (c, dwGoal) => (c <= 0 ? 0 : dwGoal ? c : Math.min(c, Math.max(1, Math.round(5 * c / 7))));
/** A weekly target lowered for days not counted: n × counted / 7 (whole numbers, at least 1). */
export const weekTarget = (n, c) => (c <= 0 ? 0 : c >= 7 ? n : Math.max(1, Math.round(n * c / 7)));

/**
 * How goal g went in the week holding `date`: {
 *   from, to (keys), days: [dayResult ×7], past (the week is over), current (holds today),
 *   counted (days that count, today and the days to come included), met (daily: days met), sum (weekly: the amount),
 *   need (what makes it a good week), stretch (weekly), state: "met" | "ex" | "short" | "open" | "nc" | "none"
 * }
 */
export function weekResult(S, g, date, todayK) {
  const ds = weekDates(date).map(dkey), from = ds[0], to = ds[6];
  const days = ds.map(k => dayResult(S, g, k, todayK));
  const past = to < todayK, current = from <= todayK && todayK <= to;
  const live = days.filter(d => d.state !== "none");
  if (!live.length) return { from, to, days, past, current, counted: 0, met: 0, sum: 0, need: 0, state: "none" };
  const weekly = live.some(d => d.e?.per === "week");
  // counted: judged days, and days to come that will be (not paused already)
  const isCounted = (d, k) => (d.state === "future" ? !GD.pauseOn(g, k) && !(d.e.per === "day" && d.e.dw && !d.e.dw.includes(parseKey(k).getDay())) : weekly ? d.state === "done" || d.state === "empty" : counted(d.state));
  const c = days.filter((d, i) => d.state !== "none" && isCounted(d, ds[i])).length;
  if (!weekly) {
    const met = days.filter(d => isDone(d.state)).length, dwGoal = live.some(d => d.e?.dw);
    const need = weekNeed(c, dwGoal);
    let state = "none";
    if (c === 0) state = "nc";
    else if (met >= need) state = past && met === c && met >= need + 2 ? "ex" : "met";
    else state = past ? "short" : "open";
    return { from, to, days, past, current, counted: c, met, sum: met, need, state };
  }
  const e = GD.targetOn(g, to <= todayK ? to : todayK) || live[live.length - 1].e;
  const sum = Math.round(days.reduce((a, d) => a + (d.state === "done" ? d.v : 0), 0) * 10) / 10;
  const need = weekTarget(e.n, c), stretch = e.s ? weekTarget(e.s, c) : 0;
  let state;
  if (c === 0) state = "nc";
  else if (sum >= need) state = stretch ? (sum >= stretch ? "ex" : "met") : isBinary(g) && sum > need && past ? "ex" : "met";
  else state = past ? "short" : "open";
  return { from, to, days, past, current, counted: c, met: sum, sum, need, stretch, state, e };
}

/**
 * The Weeks view (the default for daily goals): this week first, then the ones before, back to the goal's start (n at
 * most). { rows: [weekResult], judged, metWeeks }: judged = finished weeks counted (at most 12), metWeeks = of those met.
 */
export function weeksView(S, g, now, n = 12) {
  const todayK = dkey(now), start = GD.startOf(g), rows = [];
  for (let i = 0; i < n + 1; i++) {
    const d = addDays(now, -7 * i), w = weekResult(S, g, d, todayK);
    if (w.to < start) break;
    rows.push(w);
  }
  const done = rows.filter(w => w.past && (w.state === "met" || w.state === "ex" || w.state === "short")).slice(0, 12);
  return { rows: rows.slice(0, n), judged: done.length, metWeeks: done.filter(w => w.state !== "short").length };
}

/** The month calendar for (year, month 0-11): { cells: [{ key, day, res }], weeks: [weekResult] (weekly goals), summary }. */
export function monthView(S, g, year, month, now) {
  const todayK = dkey(now), first = new Date(year, month, 1), last = new Date(year, month + 1, 0);
  const cells = [];
  for (let d = first; d <= last; d = addDays(d, 1)) cells.push({ key: dkey(d), day: d.getDate(), dow: d.getDay(), res: dayResult(S, g, dkey(d), todayK) });
  const judged = cells.filter(c => counted(c.res.state) && c.res.state !== "open");
  const weeks = [];
  for (let d = weekDates(first)[0]; d <= last; d = addDays(d, 7)) weeks.push(weekResult(S, g, d, todayK));
  return { cells, weeks, summary: { judged: judged.length, done: judged.filter(c => isDone(c.res.state)).length, exceeded: judged.filter(c => c.res.state === "ex").length, nc: cells.filter(c => c.res.state === "nc").length } };
}

/**
 * The Year view (12 small months, reached from the Month view's pills): for `year`, { year, months: [{ m, cells:
 * [{ key, day, dow, state }], judged, done, exceeded }], summary }. state is dayResult's (met, ex, short, nc, open, off,
 * none, future; a weekly goal's days done / empty). Excused and paused days are "nc", never "short".
 * summary: daily goals { judged, done, exceeded } (days; today while open is left out, as the Month view);
 * weekly goals { weeks, metWeeks } (finished weeks of the year that were counted, and of those met or exceeded).
 */
export function yearView(S, g, year, now) {
  const todayK = dkey(now), months = [];
  const sum = { judged: 0, done: 0, exceeded: 0 };
  for (let m = 0; m < 12; m++) {
    const last = new Date(year, m + 1, 0), cells = [];
    let judged = 0, done = 0, exceeded = 0;
    for (let d = new Date(year, m, 1); d <= last; d = addDays(d, 1)) {
      const key = dkey(d), st = key > todayK ? "future" : dayResult(S, g, key, todayK).state;
      cells.push({ key, day: d.getDate(), dow: d.getDay(), state: st });
      if (counted(st) && st !== "open") { judged++; if (isDone(st)) done++; if (st === "ex") exceeded++; }
    }
    months.push({ m, cells, judged, done, exceeded });
    sum.judged += judged; sum.done += done; sum.exceeded += exceeded;
  }
  const out = { year, months, summary: sum };
  if (GD.currentTarget(g)?.per === "week") {
    let weeks = 0, metWeeks = 0;
    for (let d = weekDates(new Date(year, 0, 1))[0]; d.getFullYear() <= year; d = addDays(d, 7)) {
      if (d.getFullYear() < year) continue; // a week is the year's when its Sunday is
      const w = weekResult(S, g, d, todayK);
      if (!w.past || !["met", "ex", "short"].includes(w.state)) continue;
      weeks++; if (w.state !== "short") metWeeks++;
    }
    out.summary = { ...sum, weeks, metWeeks };
  }
  return out;
}

/* =================================================================================================
   Today's Good deeds pill: the daily goals due today, beside the daily deeds
   ================================================================================================= */
/**
 * The Good deeds sheet items (today.deedGroups ids) a goal counts the same deed as: ticking one ticks the other, so
 * "Good deeds · n of m" counts the deed once and leaves the goal out. [] for goals no deed stands for (prayers, sunnah,
 * witr, tasbīh, make-ups, fasts, mutālaʿah, custom).
 */
export function goalDeedIds(g) {
  const p = g?.p || {};
  switch (g?.src) {
    case "deed": return p.id ? [store.DEED_ITEM_ID[p.id] || p.id] : [];
    case "adhkar": return p.which === "morning" ? ["morning"] : p.which === "evening" ? ["evening"] : ["morning", "evening"];
    case "read": return p.id ? [p.id] : [];
    case "nafl": return p.k ? [p.k] : [];
    case "quran": return ["quran", "listen"];
    case "durud": return ["durud"]; // the salawāt count is the Durūd / Salawāt deed's own count
    default: return [];
  }
}
/**
 * The daily goals the Good deeds pill counts today: every goal due today (not weekly, not paused, one of its days,
 * counted: excused days leave it out) whose deed isn't already one of the daily deeds counted (deedIds, a Set of the
 * sheet ids counted). { done, of, items: [todayGoals item] }. Nothing while goals are off.
 */
export function deedsGoals(S, now, deedIds = new Set()) {
  if (!goalsOn(S)) return { done: 0, of: 0, items: [] };
  const items = todayGoals(S, now).filter(it => !it.weekly && !it.paused && counted(it.res.state)
    && !goalDeedIds(it.g).some(id => deedIds.has(id)));
  return { done: items.filter(it => isDone(it.res.state)).length, of: items.length, items };
}

/** Every goal on day `key` (the day sheet): { daily: [{ g, res }], weekly: [{ g, res, week }] }. Removed goals' past days too. */
export function dayGoals(S, key, now) {
  const todayK = dkey(now), daily = [], weekly = [];
  for (const g of GD.allGoals(S)) {
    const res = dayResult(S, g, key, todayK);
    if (res.state === "none" || res.state === "future") continue;
    if (res.e?.per === "week") weekly.push({ g, res, week: weekResult(S, g, parseKey(key), todayK) });
    else if (res.state !== "off") daily.push({ g, res });
  }
  return { daily, weekly };
}

/**
 * Today's goals (Progress → Goals, the Good deeds sheet): every goal not removed, with today's result, this week's,
 * and its pause: [{ g, res, week, paused }], daily ones first.
 */
export function todayGoals(S, now) {
  const todayK = dkey(now), out = [];
  for (const g of GD.liveGoals(S, todayK)) {
    if (GD.startOf(g) > todayK) continue;
    const res = dayResult(S, g, todayK, todayK);
    out.push({ g, res, week: weekResult(S, g, now, todayK), paused: GD.pauseOn(g, todayK), weekly: GD.currentTarget(g).per === "week" });
  }
  return out.sort((a, b) => (a.weekly === b.weekly ? 0 : a.weekly ? 1 : -1));
}

/* =================================================================================================
   Names and lines (strings.js GOALS)
   ================================================================================================= */
// a unit no longer offered on its own (Tasbīh Fātimah's first two steps, from before sets) keeps its step's name
const TB_NAME = (S, unit) => tasbihUnits(S).find(u => u.unit === unit)?.name || TB_PRESETS.flatMap(p => p.steps).find(s => s.unit === unit)?.name || G.tasbih;
/** The goal's name: "Fajr in congregation", "Qurʾān", "Istighfār", or a custom goal's own. */
export function goalName(S, g) {
  const p = g.p || {};
  switch (g.src) {
    case "prayers": return p.p ? G.prayerGoal(prayerName(p.p), p.lvl) : G.fiveGoal(p.lvl);
    case "sunnah": return G.src.sunnah;
    case "witr": return G.src.witr;
    case "nafl": return SUNNAH_NAME[p.k] || G.src.nafl;
    case "quran": return G.src.quran;
    case "read": return p.id === "durud" ? G.src.durud40 : READ.item[p.id] || G.src.read;
    case "adhkar": return p.which === "morning" ? READ.item.morning : p.which === "evening" ? READ.item.evening : G.src.adhkar;
    case "deed": return (S.amalList || []).find(a => a.id === p.id)?.name || G.src.deed;
    case "durud": return G.src.durud;
    case "tasbih": return TB_NAME(S, p.unit);
    case "makeup": return p.k === "fasts" ? G.src.makeupFasts : G.src.makeupPrayers;
    case "fast": return G.src.fast;
    case "mutalaah": return G.src.mutalaah;
    default: return g.name || G.src.custom;
  }
}
/** The short name the Progress list shows, and what goes before its line: { name: "Five prayers", pre: "On time" }. */
export function shortName(S, g) {
  if (g.src === "prayers") return { name: g.p?.p ? prayerName(g.p.p) : G.fivePrayers, pre: G.lvl[g.p?.lvl || "ontime"] };
  return { name: goalName(S, g), pre: "" };
}
/** The unit word for numbers: "pages", "min", "prayers", "nights" (weekly days) … */
export function unitOf(S, g, e = GD.currentTarget(g)) {
  if (g.src === "quran") return G.unit[e?.un || g.p?.unit || "pages"];
  if (g.src === "mutalaah") return G.unit[g.p?.unit === "pages" ? "pages" : "min"];
  if (g.src === "custom") return g.unit || "";
  if (g.src === "prayers" && !g.p?.p) return G.unit.prayers;
  if (g.src === "sunnah") return G.unit.sunnah;
  if (g.src === "tasbih" && TB_SETS[g.p?.unit]) return e?.n === 1 ? G.unit.set : G.unit.sets;
  if (isBinary(g)) return e?.per === "week" ? (g.src === "nafl" && (g.p?.k === "tahajjud" || g.p?.k === "awwabin") ? G.unit.nights : G.unit.days) : "";
  return "";
}
/** The target as words: "5 pages a day · stretch 10", "3 nights a week", "Every day", "Mondays and Thursdays". */
export function targetText(S, g, e = GD.currentTarget(g)) {
  if (!e) return "";
  const u = unitOf(S, g, e);
  let t;
  if (e.per === "week") t = G.perWeek(e.n, u);
  else if (e.dw) t = G.daysList(e.dw);
  else if (isBinary(g) || (e.n === 1 && !u)) t = G.everyDay;
  else t = G.perDay(e.n, u);
  return e.s ? `${t} · ${G.stretchN(e.s)}` : t;
}
/** Today's line: "7 of 5 pages", "Done", "2 of 3 nights", "Paused until Sat 2 January". */
export function progressText(S, it, { stretch = true } = {}) {
  const { g, res, week } = it;
  if (it.paused) return G.pausedUntil(it.paused[1]);
  if (res.state === "nc") return G.notCountedToday;
  if (res.state === "none") return res.reason === "finished" ? G.finished : "";
  if (res.state === "off") return G.notToday;
  const u = unitOf(S, g, res.e);
  if (res.e?.per === "week") return G.ofN(week.sum, week.need, u);
  if (isBinary(g)) return isDone(res.state) ? G.done : G.notYet;
  return `${G.ofN(res.v, res.n, u)}${res.s && stretch ? ` · ${res.v >= res.s ? G.stretchReached(res.s) : G.stretchN(res.s)}` : ""}`;
}
/** Where it was set, for the Progress list ("set in the reader", "set in Tasbīh", "from your prayer log"). */
export function setWhere(g, { auto = true } = {}) {
  if (g.from && G.from[g.from]) return G.from[g.from];
  if (isManual(g)) return G.from.manual;
  return auto ? G.from.auto[g.src] || "" : "";
}

/* =================================================================================================
   Templates (the New goal list) and what shows
   ================================================================================================= */
/** Whether goals show at all: they live in Progress (a chapter of its own). */
export const goalsOn = S => isOn(S, "progress") && progressOn(S);
/**
 * Whether something in the app counts durūd (the durūd count goal's sources): the Tasbīh counter (the Adhkār tool), the
 * forty durūd reader, or Good deeds' Durūd / Salawāt count.
 */
export const durudCountOn = S => toolVisible(S, "adhkar") || toolVisible(S, "durud") || (isOn(S, "deeds") && (S.amalList || []).some(a => a.id === "salawat"));
/**
 * The templates, grouped: [{ group, items: [{ id, spec, icon }] }]. spec is a draft for the set-goal sheet. Only what
 * the person's features show (sunnah, good deeds, Make-ups, the readers, the Tasbīh counter: the Adhkār tool).
 */
export function templates(S) {
  const sister = store.genderOf(S) === "f", sunnahOn = isOn(S, "sunnah"), deedsOn = isOn(S, "deeds");
  const prayer = [
    { id: "five", spec: { src: "prayers", p: { lvl: "ontime" }, n: 5, per: "day" } },
    !sister && { id: "fajrCong", spec: { src: "prayers", p: { lvl: "cong", p: "Fajr" }, n: 1, per: "day" } },
    { id: "onePrayer", spec: { src: "prayers", p: { lvl: "ontime", p: "Fajr" }, n: 1, per: "day" } },
    sunnahOn && { id: "sunnah", spec: { src: "sunnah", n: Math.max(1, sunnahMeasureDay(S, "2099-01-04").of || 12), per: "day" } },
    sunnahOn && { id: "witr", spec: { src: "witr", n: 1, per: "day" } },
    (sunnahOn || deedsOn) && { id: "ishraq", spec: { src: "nafl", p: { k: "ishraq" }, n: 1, per: "day" } },
    (sunnahOn || deedsOn) && { id: "duha", spec: { src: "nafl", p: { k: "duha" }, n: 1, per: "day" } },
    (sunnahOn || deedsOn) && { id: "awwabin", spec: { src: "nafl", p: { k: "awwabin" }, n: 1, per: "day" } },
    (sunnahOn || deedsOn) && { id: "tahajjud", spec: { src: "nafl", p: { k: "tahajjud" }, n: 3, per: "week" } },
  ];
  const quran = [
    toolVisible(S, "quran") && { id: "quran", spec: { src: "quran", p: { unit: "pages" }, n: 5, per: "day", un: "pages" } },
    durudCountOn(S) && { id: "durud", spec: { src: "durud", n: 100, per: "day" } },
    toolVisible(S, "durud") && { id: "durud40", spec: { src: "read", p: { id: "durud" }, n: 1, per: "day", dw: [5] } },
    (deedsOn || toolVisible(S, "adhkar")) && { id: "adhkar", spec: { src: "adhkar", n: 2, per: "day" } },
    toolVisible(S, "adhkar") && { id: "tasbih", spec: { src: "tasbih", p: { unit: "three.istighfar" }, n: 100, per: "day" } },
    (toolVisible(S, "quran") || toolVisible(S, "manzil") || toolVisible(S, "hizb")) && { id: "reading", spec: { src: "read", p: { id: "mulk" }, n: 1, per: "day" } },
  ];
  const study = [
    { id: "fast", spec: { src: "fast", n: 1, per: "day", dw: [1, 4] } },
    { id: "mutalaah", spec: { src: "mutalaah", p: { unit: "pages" }, n: 10, per: "day" } },
    isOn(S, "makeups") && { id: "makeup", spec: { src: "makeup", p: { k: "prayers" }, n: 2, per: "day" } },
  ];
  const own = [{ id: "custom", spec: { src: "custom", n: 1, per: "day", mode: "manual" } }];
  const icon = it => ({ ...it, icon: iconOf({ src: it.spec.src, p: it.spec.p }) });
  return [["prayer", prayer], ["quran", quran], ["study", study], ["own", own]]
    .map(([group, items]) => ({ group, items: items.filter(Boolean).map(icon) })).filter(x => x.items.length);
}
/** The readings a "read" goal can count, while their reader shows. */
export function readingChoices(S) {
  const q = toolVisible(S, "quran");
  return [q && "mulk", q && "kahf", q && "yasinAm", q && "waqiah", toolVisible(S, "manzil") && "manzil", toolVisible(S, "hizb") && "hizb", toolVisible(S, "durud") && "durud"].filter(Boolean);
}
/** A goal already running for the same thing (source and settings), or null: the set-goal sheet edits that one. */
export function sameGoal(S, spec, key) {
  const k = x => JSON.stringify([x.src, x.src === "quran" ? null : x.src === "custom" ? x.name || "" : x.p || null]);
  const want = k(spec);
  return GD.liveGoals(S, key).find(g => k(g) === want) || null;
}

/* =================================================================================================
   Suggestions (never stored or sent: worked out each time from the logs on this phone)
   ================================================================================================= */
/** A nice round number at or below x: 1-10 as is, then 5s, 10s, 50s, 100s. */
export function niceDown(x) {
  x = Math.floor(x);
  if (x <= 10) return Math.max(1, x);
  const step = x <= 50 ? 5 : x <= 200 ? 10 : x <= 1000 ? 50 : 100;
  return Math.max(step, Math.floor(x / step) * step);
}
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const quart = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * q)))] : 0; };
/** The last `n` days before today (oldest first). */
const lastDays = (now, n) => Array.from({ length: n }, (_, i) => dkey(addDays(now, i - n)));
/** Enough to suggest from: Zad used for 7 days, something logged on most of them. */
export function hasWeekOfData(S, now) {
  const keys = lastDays(now, 7);
  if (!S.createdKey || S.createdKey > keys[0]) return false;
  return keys.filter(k => { const d = S.days?.[k]; return d && (d.first > 0 || Object.keys(d.prayers || {}).length || Object.keys(d.amal || {}).length); }).length >= 4;
}

/**
 * "A small start" (C3): up to three goals worked out from the last 7 days, each a little below the person's best:
 * [{ id, icon, text, ask, spec }]. Empty without a week of data, or after "Not now" (for 30 days).
 */
export function smallStart(S, now) {
  if (!hasWeekOfData(S, now)) return [];
  const todayK = dkey(now);
  if (S.goals?.nn && dkey(addDays(parseKey(S.goals.nn), 30)) > todayK) return [];
  const keys = lastDays(now, 7).filter(k => !excused(S, k)), m = keys.length;
  if (m < 4) return [];
  const out = [], have = spec => !!sameGoal(S, spec, todayK);
  const daysOf = f => keys.filter(k => safe(() => f(k), false)).length;
  const below = k => (k >= 6 ? 5 : Math.max(1, k));
  // Fajr: in congregation (brothers who often pray it so), else on time
  const sister = store.genderOf(S) === "f";
  const cong = sister ? 0 : daysOf(k => store.statusOf(S.days[k], "Fajr") === "congregation");
  const lvl = cong >= 3 ? "cong" : "ontime";
  const fajr = daysOf(k => LVL_OK[lvl](store.statusOf(S.days[k], "Fajr")));
  if (fajr >= 1 && fajr < 7) {
    const n = below(fajr), spec = { src: "prayers", p: { lvl, p: "Fajr" }, n, per: "week", from: "suggest" };
    if (!have(spec)) out.push({ id: "fajr", icon: "sun", w: fajr, text: G.sg.fajr(prayerName("Fajr"), lvl, fajr, m), ask: G.sg.daysWeek(n, n < fajr ? "keep" : "try"), spec });
  }
  // Qurʾān pages
  if (toolVisible(S, "quran")) {
    const pages = keys.map(k => Math.round(dayReading(S, k).pages)).filter(v => v > 0);
    if (pages.length >= 3) {
      const lo = quart(pages, 0.25), hi = quart(pages, 0.75), best = Math.max(...pages);
      const n = Math.max(1, Math.min(median(pages), best > 1 ? best - 1 : 1));
      const spec = { src: "quran", p: { unit: "pages" }, un: "pages", n, per: "day", from: "suggest" };
      if (!have(spec) && !quranGoalOf(S)) out.push({ id: "quran", icon: "book", w: pages.length, text: G.sg.quran(lo, hi), ask: G.sg.perDay(n, G.unit.pages), spec });
    }
  }
  // Tasbīh units and the durūd count
  for (const u of toolVisible(S, "adhkar") ? tasbihUnits(S) : []) {
    const vals = keys.map(k => tbAmount(countsFor(S, k), u.unit)).filter(v => v > 0);
    if (vals.length < 3) continue;
    const n = niceDown(median(vals)), spec = { src: "tasbih", p: { unit: u.unit }, n, per: "day", from: "suggest" };
    if (!have(spec)) out.push({ id: "tb-" + u.unit, icon: "beads", w: vals.length, text: G.sg.counted(u.name, vals.length, n), ask: G.sg.keepDay(n), spec });
  }
  const sal = keys.map(k => salawatN(S.days?.[k])).filter(v => v > 0);
  if (sal.length >= 3) {
    const n = niceDown(median(sal)), spec = { src: "durud", n, per: "day", from: "suggest" };
    if (!have(spec)) out.push({ id: "durud", icon: "heart", w: sal.length, text: G.sg.counted(G.src.durud, sal.length, n), ask: G.sg.keepDay(n), spec });
  }
  // the nafl add-on and the morning adhkār, as days a week
  const mz = madhhabOf(S);
  for (const x of NAFL_ADDON) {
    if (!itemById(x.id, mz)) continue;
    const d = daysOf(k => store.sunnahDone(S, k, x.id));
    if (d < 2) continue;
    const n = below(d), spec = { src: "nafl", p: { k: x.key }, n, per: "week", from: "suggest" };
    if (!have(spec)) out.push({ id: "nafl-" + x.key, icon: SOURCES.nafl.icon(spec), w: d, text: G.sg.prayed(SUNNAH_NAME[x.key], d, m), ask: G.sg.daysWeek(n, n < d ? "keep" : "try", x.key === "tahajjud" || x.key === "awwabin"), spec });
  }
  const morning = daysOf(k => S.days[k]?.amal?.morning?.done);
  if (morning >= 3 && morning < 7) {
    const n = below(morning), spec = { src: "adhkar", p: { which: "morning" }, n, per: "week", from: "suggest" };
    if (!have(spec)) out.push({ id: "morning", icon: "sparkle", w: morning, text: G.sg.read(READ.item.morning, morning, m), ask: G.sg.daysWeek(n, n < morning ? "keep" : "try"), spec });
  }
  return out.sort((a, b) => b.w - a.w).slice(0, 3);
}

/**
 * The gentle raise or lower (C3, at most once a month a goal, as warmly either way): [{ g, kind, text, ask, yes, no }]
 * yes / no: { label, n } (n: the new target for yes, the same for no). Only goals that ran 3 weeks on the same target.
 */
export function adjustments(S, now) {
  const todayK = dkey(now), ym = ymKey(now), out = [];
  for (const it of todayGoals(S, now)) {
    const { g } = it, e = GD.currentTarget(g);
    if (it.paused || g.sg === ym || g.src === "quran" && quranGoalOf(S)?.type === "khatm") continue;
    if (dkey(addDays(parseKey(e.f), 21)) > todayK) continue;
    const name = goalName(S, g), u = unitOf(S, g, e);
    if (e.per === "week") {
      const ws = [1, 2, 3].map(i => weekResult(S, g, addDays(now, -7 * i), todayK));
      const max = isBinary(g) ? 7 : Infinity;
      if (ws.every(w => w.counted >= 7 && w.sum >= e.n + 1) && e.n + 1 <= max) {
        out.push({ g, kind: "raise", text: G.sg.threeWeeks(e.n + 1), ask: G.sg.readyWeek(e.n + 1), yes: { label: G.sg.makeIt(e.n + 1), n: e.n + 1 }, no: { label: G.sg.keep(e.n), n: e.n } });
        continue;
      }
      const ws4 = [1, 2, 3, 4].map(i => weekResult(S, g, addDays(now, -7 * i), todayK)).filter(w => w.counted >= 4);
      if (ws4.length >= 3 && ws4.filter(w => w.sum >= w.need).length <= 1) {
        const avg = ws4.reduce((a, w) => a + w.sum, 0) / ws4.length, n = Math.max(1, Math.min(e.n - 1, isBinary(g) ? Math.round(avg) : niceDown(avg)));
        if (n < e.n) out.push({ g, kind: "lower", text: G.sg.shortWeeks(name, e.n, u), ask: G.sg.tryWhile(n), yes: { label: G.sg.makeIt(n), n }, no: { label: G.sg.keep(e.n), n: e.n } });
      }
      continue;
    }
    if (isBinary(g) || e.dw) continue; // done or not each day: a good week already asks only 5 of 7
    const days = lastDays(now, 28).map(k => dayResult(S, g, k, todayK)).filter(r => counted(r.state));
    const last21 = days.slice(-21);
    if (last21.length >= 14 && last21.filter(r => r.v >= e.n * 1.25).length >= last21.length * 0.7) {
      const n = niceDown(Math.max(e.n + 1, median(last21.map(r => r.v))));
      if (n > e.n) out.push({ g, kind: "raise", text: G.sg.wentPast(e.n, u), ask: G.sg.readyDay(n, u), yes: { label: G.sg.makeIt(n), n }, no: { label: G.sg.keep(e.n), n: e.n } });
      continue;
    }
    if (days.length >= 10 && days.filter(r => isDone(r.state)).length < days.length * 0.4) {
      const n = Math.max(1, Math.min(e.n - 1, niceDown(Math.max(1, median(days.map(r => r.v)) || e.n / 2))));
      if (n < e.n) out.push({ g, kind: "lower", text: G.sg.shortDays(name, e.n, u), ask: G.sg.tryWhile(n), yes: { label: G.sg.makeIt(n), n }, no: { label: G.sg.keep(e.n), n: e.n } });
    }
  }
  return out;
}

/**
 * The kind line under the Weeks number (V2) when a day this week slipped: "Tuesday slipped. That's all right: one more
 * day this week makes 5." "" when nothing slipped, the week is already good, or the goal isn't a daily one.
 */
export function kindLine(S, g, now) {
  const todayK = dkey(now), w = weekResult(S, g, now, todayK);
  if (w.e || w.state === "none" || w.state === "nc") return "";
  const ds = weekDates(now).map(dkey);
  let slip = -1;
  w.days.forEach((d, i) => { if (d.state === "short") slip = i; });
  if (slip < 0) return "";
  const day = G.dayName[parseKey(ds[slip]).getDay()];
  if (w.met >= w.need) return G.slipFine(day);
  const left = w.days.filter((d, i) => (d.state === "open" || d.state === "future") && (d.state !== "future" || !GD.pauseOn(g, ds[i]))).length;
  const more = w.need - w.met;
  return more <= left ? G.slipMore(day, more, w.need) : G.slipFresh(day);
}

/* =================================================================================================
   Reminders (src/notify.js planNotifications, inside its budget)
   ================================================================================================= */
/** At most this many goal reminders a day. */
export const REMINDERS_A_DAY = 3;
/**
 * The goal reminders for the next `days` days from `now`: [{ id, at, title, body }]. Ids 7000 + day × 10 + n. None on a
 * day a goal is paused, not one of its days, or excused (while excused mode runs too); today's only while it isn't met.
 */
export function goalReminders(S, now, days = 7) {
  if (!goalsOn(S)) return [];
  const out = [], todayK = dkey(now), since = S.excusedMode?.since;
  const list = GD.liveGoals(S, todayK).filter(g => g.rem);
  if (!list.length) return out;
  for (let i = 0; i < days; i++) {
    const date = addDays(now, i), key = dkey(date);
    let n = 0;
    for (const g of list) {
      if (n >= REMINDERS_A_DAY) break;
      const e = GD.targetOn(g, key) || (GD.startOf(g) > key ? null : GD.currentTarget(g));
      if (!e || GD.pauseOn(g, key) || (g.end && key >= g.end)) continue;
      if (e.per === "day" && e.dw && !e.dw.includes(date.getDay())) continue;
      if (g.ex !== false && (excused(S, key) || (since && key >= since))) continue;
      if (planLeft(S, g, e, key) === 0) continue; // a "Finish the Qurʾān" plan already read to the end
      if (key === todayK) { const r = dayResult(S, g, key, todayK); if (isDone(r.state) || r.state === "nc" || r.state === "none") continue; if (e.per === "week") { const w = weekResult(S, g, date, todayK); if (w.sum >= w.need) continue; } }
      const [h, m] = g.rem.split(":").map(Number), at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m);
      if (at <= now) continue;
      out.push({ id: 7000 + i * 10 + n, at, title: goalName(S, g), body: G.remBody(targetText(S, g, e)) });
      n++;
    }
  }
  return out;
}

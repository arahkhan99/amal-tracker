/*
 * "Export my data" (Settings → Privacy & data): the CSV rows, five columns date · type · item · status · detail.
 * Pure: no DOM, no storage, no clock (pass `now`); views/settings.js A.exportCsv saves the text.
 *
 * Each day, oldest first: the five prayers (Not logged too), Witr, the sunnah prayers that count (store.sunnahDone),
 * remembrance at prayer time (store.remembered), an excused day, the good deeds, the readings (day.reads), the Qurʾān
 * goal's reading (pages, minutes), the tasbīh counts (day.tb) and the goals' numbers entered by hand (day.g), then the
 * note. After the days: the make-ups made up each month, then, dated today, the make-ups owed (every balance, 0 too)
 * and the goals running now with their current target. Numbers stay numbers (status column); units go in detail.
 */
import { PRAYERS, dkey, parseKey } from "./util.js";
import * as store from "./store.js";
import { madhhabOf, itemById, chipLabel, catalogue, DAY_NAFL } from "./rules/madhhab.js";
import { countsFor, PRESETS, PRESET_UNITS, defOf, GENERIC_NAME } from "./tasbih.js";
import { dayReading } from "./quran-goal.js";
import { goalName, targetText, unitOf } from "./goals.js";
import * as GD from "./goals-data.js";
import { SETTINGS as T, SETTINGS_X as X, STATUS, WITR_STATUS, DEED_NAME, READ, GOALS, prayerName } from "./strings.js";

/** The words the rows use (strings.js). */
export const csvLabels = () => ({
  head: X.csvHead, notLogged: T.csvNotLogged, done: T.csvDone, madeUp: T.csvMadeUp, owed: X.csvOwed,
  prayer: X.csvPrayer, witr: X.csvWitr, sunnah: X.csvSunnah, remember: X.csvRemember, excused: X.csvExcused,
  deed: X.csvDeed, reading: X.csvReading, tasbih: X.csvTasbih, goal: X.csvGoal, goalNow: X.csvGoalNow, note: X.csvNote,
  prayers: X.csvPrayers, fasts: X.csvFasts, quran: GOALS.src.quran, pages: GOALS.unit.pages, min: GOALS.unit.min,
  part: X.csvPart, status: STATUS, witrStatus: WITR_STATUS, deedName: DEED_NAME, readName: READ.item, prayerName,
});

/** One cell: quoted when it holds a comma, a quote or a line break (quotes doubled). */
export const csvCell = v => (/[",\r\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));
/** The rows as CSV text. */
export const csvText = rows => rows.map(r => r.map(csvCell).join(",")).join("\n");

const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const round1 = n => Math.round(n * 10) / 10;
const byOrder = order => (a, b) => {
  const i = order.indexOf(a), j = order.indexOf(b);
  return (i < 0 ? Infinity : i) - (j < 0 ? Infinity : j) || (a < b ? -1 : a > b ? 1 : 0);
};

/** A sunnah item's name: "Fajr · 2 before", "Jumuʿah · 4 after", "Ishrāq 2". */
function sunnahName(item, key, L) {
  const chip = chipLabel(item);
  return item.prayer ? L.part(L.prayerName(item.prayer, { date: parseKey(key), jumuah: !!item.jumuah }), chip) : chip;
}

/** A tasbīh unit's name: "Tasbīh Fātimah · Subhānallāh", "Istighfār", a custom tasbīh's own (deleted ones too). */
function tasbihName(S, unit, L) {
  for (const p of PRESETS) {
    const s = p.steps.find(x => x.unit === unit);
    if (s) return p.counts === "set" && p.steps.length > 1 ? L.part(p.name, s.name) : s.name;
  }
  return defOf(S, unit)?.name || GENERIC_NAME;
}

/** Every row of the export, header first. */
export function csvRows(S, L = csvLabels(), now = new Date()) {
  const rows = [L.head], today = dkey(now), m = madhhabOf(S);
  const deedName = id => (S.amalList || []).find(a => a.id === id)?.name || L.deedName[id] || id;
  const sunnahOrder = [...catalogue(m), ...DAY_NAFL].map(x => x.id);
  const goals = GD.goalsOf(S);
  for (const key of Object.keys(S.days || {}).sort()) {
    const d = S.days[key];
    if (!isObj(d)) continue;
    for (const p of PRAYERS) { const s = store.prayerStatus(S, key, p); rows.push([key, L.prayer, L.prayerName(p), s ? L.status[s] || s : L.notLogged, ""]); }
    if (d.witr) rows.push([key, L.witr, L.prayerName("Witr"), L.witrStatus[d.witr] || d.witr, ""]);
    for (const id of Object.keys(isObj(d.sunnah) ? d.sunnah : {}).sort(byOrder(sunnahOrder))) {
      if (store.sunnahDone(S, key, id)) rows.push([key, L.sunnah, sunnahName(itemById(id, m), key, L), L.done, ""]);
    }
    for (const p of PRAYERS) if (store.remembered(d, p)) rows.push([key, L.remember, L.prayerName(p), L.done, ""]);
    if (d.excused) rows.push([key, L.excused, "", "", ""]);
    for (const [id, v] of Object.entries(d.amal || {})) rows.push([key, L.deed, deedName(id), v?.done ? L.done : "", v?.detail || ""]);
    for (const id of store.DAY_READS) if (d.reads?.[id]) rows.push([key, L.reading, L.readName[id] || id, L.done, ""]);
    if (d.quran) {
      const r = dayReading(S, key);
      if (r.pages > 0) rows.push([key, L.reading, L.quran, round1(r.pages), L.pages]);
      if (r.min > 0) rows.push([key, L.reading, L.quran, r.min, L.min]);
    }
    for (const [unit, n] of Object.entries(countsFor(S, key)).sort((a, b) => byOrder(PRESET_UNITS)(a[0], b[0]))) {
      if (n > 0) rows.push([key, L.tasbih, tasbihName(S, unit, L), n, ""]);
    }
    for (const [id, n] of Object.entries(isObj(d.g) ? d.g : {})) {
      const g = goals[id];
      if (g && !g.del && Number.isFinite(n) && n > 0) rows.push([key, L.goal, goalName(S, g), n, unitOf(S, g)]);
    }
    if (d.note) rows.push([key, L.note, "", "", d.note]);
  }
  for (const [ym, v] of Object.entries(S.qada?.monthLog || {}).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    rows.push([ym, L.madeUp, L.prayers, v?.prayers || 0, ""], [ym, L.madeUp, L.fasts, v?.fasts || 0, ""]);
  }
  const q = S.qada || {};
  for (const p of store.qadaKeys(S)) rows.push([today, L.owed, L.prayerName(p), q[p] || 0, ""]);
  rows.push([today, L.owed, L.fasts, q.fasts || 0, ""]);
  for (const g of GD.liveGoals(S, today)) rows.push([today, L.goalNow, goalName(S, g), targetText(S, g), ""]);
  return rows;
}

/*
 * Ramadan (spec: docs/plan/ramadan.md, local only). Pure rules, no DOM and no store, built on src/hijri.js, so the
 * month starts and ends exactly when the user's Hijri date says it does: Umm al-Qura, civil, tabular or a
 * moon-sighting committee (CHC North America, src/hijri-committees.js), plus the manual adjustment and, for testing,
 * the hidden preview's shift (hijri.setHijriPreview; src/views/ramadan.js).
 *
 * Day and night: the app's Hijri date changes at midnight, but an Islamic night begins at Maghrib. So the Ramadan
 * NIGHT of an evening is the Hijri date of the next day: Tarāwīḥ 1 is on the evening before fast 1, night 21 (the
 * first odd night of the last ten) is the evening before day 21, and the night before Eid is no Ramadan night.
 * Everything that belongs to the night (the Tarāwīḥ chip, the odd nights) reads `night`, never `day`.
 *
 * A committee that hasn't announced yet (hijriParts' "fallback": the calculation plus the cached offset):
 *   - evening of 29 Shaʿbān: startMaybe ("Ramadan may begin tomorrow"), and no night 1 yet (no Tarāwīḥ chip);
 *   - evening of 29 Ramadan: eidMaybe ("Eid may be tomorrow"); eidTomorrow only once it is known.
 * "Known" means the committee has published that month's start (or the user follows no committee, or the committee
 * has no data on this phone at all: then nothing will arrive and the calculation is the answer).
 *
 * Stored on the day (it syncs with the day, store.mergeStates):
 *   day.fast = "fasted" | "notFasting"      (absent: not logged)   store.setFast
 *   day.fastWhy = "illness" | "travel" | "hayd" | "other"  (only with notFasting; hayd is never shown outside the app)
 *   day.fitr = true                          Ṣadaqat al-Fiṭr given (that day)
 * Settings: S.settings.ramadan = { mode: "auto" | "off", suhoorAlert, iftarAlert, oddNights, suhoorMargin, dismissed: [] }.
 *
 * Suḥūr margin (the owner, 2 Jan 2027; Settings → Ramadan, off by default): suhoorMargin 5 | 10 | 15 shows suḥūr
 * ending that many minutes before Fajr: the card's "Suḥūr ends" time and its countdown (ramadanNow's margin) and the
 * suḥūr reminder (notify.js ramadanReminders) use suhoorEnd. Fajr itself never moves (prayer times, prayer reminders).
 */
import { hijriParts, currentHijri, normalizeHijri } from "./hijri.js";
import { committeeData, monthId } from "./hijri-committees.js";
import { dkey, addDays, parseKey } from "./util.js";

export const ODD_NIGHTS = [21, 23, 25, 27, 29];
export const FAST_STATUSES = ["fasted", "notFasting"];
export const FAST_REASONS = ["illness", "travel", "hayd", "other"];

const toDate = d => (typeof d === "string" ? parseKey(d) : d);

/*
 * The hidden "Ramadan preview" (Settings → About, src/views/ramadan.js; this app run only): Ramadan's rules read the
 * Hijri date of the day `shift` days later, so any date can be tested as a day of Ramadan. 0 = off. Only this
 * module (and what asks it, like the Qurʾān planner's Ramadan preset) sees it; the app's Hijri dates stay real.
 */
let previewShift = 0;
export function setPreviewShift(days) { previewShift = Number.isInteger(days) ? days : 0; }
export const previewOn = () => previewShift !== 0;
/** hijriParts with the preview's shift: what every Ramadan rule reads (and the planner's Ramadan range). */
export function ramadanHijri(date, st = currentHijri()) {
  try { return hijriParts(previewShift ? addDays(toDate(date), previewShift) : date, st); } catch (e) { return null; }
}
const parts = ramadanHijri;
/**
 * The preview's shift (days) that makes `today` Ramadan day `n` (1..30; a 29-day month stops at 29), the day before
 * Ramadan (n = 0) or Eid day (n = "eid"), from the real calendar: this Ramadan's 1st if `today` is in it, else the
 * next one. Null when the Hijri calendar isn't there.
 */
export function previewShiftFor(n, today, st = currentHijri()) {
  const real = d => { try { return hijriParts(d, st); } catch (e) { return null; } };
  let start = null;
  const p = real(today);
  if (p?.m === 9) start = addDays(today, -(p.d - 1));
  else for (let i = 1; i < 400 && !start; i++) { const d = addDays(today, i), x = real(d); if (x?.m === 9 && x.d === 1) start = d; }
  if (!start) return null;
  let len = 29;
  while (len < 30 && real(addDays(start, len))?.m === 9) len++;
  const target = n === "eid" ? addDays(start, len) : addDays(start, Math.max(0, Math.min(len, n)) - 1);
  return Math.round((parseKey(dkey(target)) - parseKey(dkey(today))) / 864e5);
}

/**
 * Whether the start of Hijri month (y, m) is known: always for a calculated method; for a committee, once it has
 * published that month (or when this phone has none of its data, so nothing is coming).
 */
export function monthKnown(y, m, st = currentHijri()) {
  const s = normalizeHijri(st);
  if (s.method !== "committee") return true;
  const months = committeeData(s.committee)?.months || {};
  return !Object.keys(months).length || !!months[monthId(y, m)];
}

/**
 * Ramadan on day `date` (a Date or "YYYY-MM-DD"), or null when neither the day nor the night starting that evening
 * is in Ramadan (and no start is pending). {
 *   day,          1..30: the Hijri day (the daytime fast), or null on the last day of Shaʿbān
 *   night,        the Ramadan night that starts this evening (1..30), or null (the night before Eid; a start not known)
 *   lastTen,      day >= 21 or night >= 21
 *   oddNight,     night is 21, 23, 25, 27 or 29
 *   eidTomorrow,  tomorrow is 1 Shawwāl, and that is known
 *   eidMaybe,     29 Ramadan and the committee hasn't said yet
 *   startMaybe,   29 Shaʿbān and the committee hasn't said yet (day and night are null)
 *   year,         the Hijri year of this Ramadan
 *   source,       hijriParts' source for the day: "calc" | "committee" | "fallback"
 * }
 */
export function ramadanInfo(date, st = currentHijri()) {
  const d = toDate(date), m = memoFor(st), k = dkey(d);
  if (m.has(k)) return m.get(k);
  const out = infoOf(d, st);
  if (m.size > 3000) m.clear();
  m.set(k, out);
  return out;
}
// ramadanInfo runs for every day a Progress chart or the sunnah measure looks at (store.sunnahOpts), so it is kept per
// day; the memo starts again whenever the Hijri settings, the preview or the committee's months change.
const memo = new Map();
let memoTag = "", memoMonths = null;
function memoFor(st) {
  const s = normalizeHijri(st), cd = s.method === "committee" ? committeeData(s.committee) : null;
  const months = cd && (cd.fetchedAt || Object.keys(cd.months || {}).length) ? cd.months : null;
  const tag = `${s.method}|${s.committee}|${s.adjust}|${previewShift}`;
  if (tag !== memoTag || months !== memoMonths) { memo.clear(); memoTag = tag; memoMonths = months; }
  return memo;
}
function infoOf(d, st) {
  const p = parts(d, st), t = parts(addDays(d, 1), st);
  if (!p) return null;
  const inR = x => x?.m === 9;
  // the evening of 29 Shaʿbān, a committee still to announce: "Ramadan may begin tomorrow", nothing more
  if (p.m === 8 && p.d === 29 && !monthKnown(p.y, 9, st)) {
    return { day: null, night: null, lastTen: false, oddNight: false, eidTomorrow: false, eidMaybe: false, startMaybe: true, year: p.y, source: p.source };
  }
  if (!inR(p) && !inR(t)) return null;
  const day = inR(p) ? p.d : null, year = inR(p) ? p.y : t.y;
  const eidNext = !!t && t.m === 10 && t.d === 1;
  const known = monthKnown(year, 10, st);
  const eidMaybe = day === 29 && !known;
  // 30 Ramadan: tomorrow is Eid whatever anyone says (a month never has 31 days)
  const eidTomorrow = day === 30 || (eidNext && known);
  const night = inR(t) && !(eidMaybe && eidNext) ? t.d : null;
  return {
    day, night, lastTen: (day || 0) >= 21 || (night || 0) >= 21, oddNight: ODD_NIGHTS.includes(night),
    eidTomorrow, eidMaybe: eidMaybe && !eidTomorrow, startMaybe: false, year, source: p.source,
  };
}

/** 1 Shawwāl (Eid al-Fiṭr). */
export function isEid(date, st = currentHijri()) {
  const p = parts(toDate(date), st);
  return p?.m === 10 && p.d === 1;
}
/** Days into Shawwāl (1 = Eid day), or 0 outside Shawwāl. */
export function shawwalDay(date, st = currentHijri()) {
  const p = parts(toDate(date), st);
  return p?.m === 10 ? p.d : 0;
}

/** Ramadan mode is on (Settings → Ramadan: Automatic, the default; Off hides every Ramadan screen, data stays). */
export const ramadanOn = S => S?.settings?.ramadan?.mode !== "off";
/** The suḥūr margin's choices in minutes (0: off, suḥūr ends at Fajr). */
export const SUHOOR_MARGINS = [5, 10, 15];
/** The choice when the margin is switched on. */
export const SUHOOR_MARGIN_ON = 10;
/** Ramadan mode's settings with their defaults (reminders: ifṭār and the odd nights on, suḥūr off; no suḥūr margin). */
export function ramadanSettings(S) {
  const r = S?.settings?.ramadan || {};
  return {
    mode: r.mode === "off" ? "off" : "auto", suhoorAlert: r.suhoorAlert === true, iftarAlert: r.iftarAlert !== false, oddNights: r.oddNights !== false,
    suhoorMargin: SUHOOR_MARGINS.includes(r.suhoorMargin) ? r.suhoorMargin : 0, dismissed: Array.isArray(r.dismissed) ? r.dismissed : [],
  };
}
/** When suḥūr ends for a day whose Fajr is `fajr`: Fajr, or Fajr minus the margin (Fajr itself never changes). */
export const suhoorEnd = (fajr, S) => new Date(fajr.getTime() - ramadanSettings(S).suhoorMargin * 60000);

/**
 * The season: Ramadan's settings and reminders show from 15 Shaʿbān (to set them up before the month) until Eid day.
 * Outside it nothing of Ramadan shows (except the preview).
 */
export function inSeason(date, st = currentHijri()) {
  const p = parts(toDate(date), st);
  return !!p && ((p.m === 8 && p.d >= 15) || p.m === 9 || (p.m === 10 && p.d === 1));
}

/**
 * Where `now` is in a Ramadan day. `times` = { fajr, maghrib } (today's) and nextFajr (tomorrow's), all Dates, and
 * margin: the suḥūr margin in minutes (0 or absent: suḥūr ends at Fajr).
 * Returns null outside Ramadan, else {
 *   info,         ramadanInfo(now)
 *   phase,        "suhoor" (midnight to the end of suḥūr on a fast day: Fajr, less the margin), "fast" (from then to
 *                 Maghrib), "evening" (after Maghrib), "eve" (the last day of Shaʿbān, before Maghrib)
 *   night,        the Ramadan night we are in or that starts tonight: before Fajr the night of today's fast (it began
 *                 last evening), after Maghrib info.night; null in the daytime
 *   odd,          that night is an odd night of the last ten (only in the suhoor and evening phases)
 *   next,         "suhoor" | "iftar" | null: what the countdown is to
 *   at,           that time (Date), or null
 *   logDay,       whether today's fast can be logged (a Ramadan day)
 * }
 */
export function ramadanNow(now, { fajr, maghrib, nextFajr, margin = 0 }, st = currentHijri()) {
  const info = ramadanInfo(now, st);
  if (!info) return null;
  const early = d => new Date(d.getTime() - (margin > 0 ? margin : 0) * 60000);
  let phase, night = null, next = null, at = null;
  if (info.day && now < early(fajr)) { phase = "suhoor"; night = info.day; next = "suhoor"; at = early(fajr); }
  else if (info.day && now < maghrib) { phase = "fast"; next = "iftar"; at = maghrib; }
  else if (now >= maghrib) { phase = "evening"; night = info.night; if (info.night) { next = "suhoor"; at = early(nextFajr); } }
  else phase = "eve";
  return { info, phase, night, odd: ODD_NIGHTS.includes(night), next, at, logDay: !!info.day };
}

/**
 * The daily card for now (pure; the text itself is in the content module, src/ramadan-content.js):
 * { kind: "day", n } R-H{n}; after Maghrib on an odd night of the last ten { kind: "oddNight", night };
 * the evening before day 21 { kind: "day", n: 21 } (the last ten begin). A 29-day month shows R-H30
 * (Ṣadaqat al-Fiṭr and Eid) on day 29 once Eid is known to be tomorrow. Null outside Ramadan.
 */
export function dailyCard(rn) {
  if (!rn?.info) return null;
  const { info, phase } = rn;
  // night 21 is odd too, but its evening is when the last ten begin: R-H21 ("The last ten begin")
  if (phase === "evening" && rn.night === 21) return { kind: "day", n: 21 };
  if (phase === "evening" && rn.odd) return { kind: "oddNight", night: rn.night };
  if (!info.day) return null;
  if (info.day === 29 && info.eidTomorrow) return { kind: "day", n: 30 };
  return { kind: "day", n: Math.min(30, info.day) };
}

/** The Ṣadaqat al-Fiṭr reminder shows from day 27 until Eid day (before the Eid prayer; the card is dismissed by hand). */
export function fitrDue(date, st = currentHijri()) {
  const p = parts(toDate(date), st);
  return !!p && ((p.m === 9 && p.d >= 27) || (p.m === 10 && p.d === 1));
}

/* ---------- the fasts of a Ramadan, from the day log ---------- */
/** The day keys of Ramadan `year` (the calendar's days; empty when the Hijri calendar isn't there). */
export function ramadanKeys(year, near = new Date(), st = currentHijri()) {
  const out = [];
  try {
    // find any day of that Ramadan within a year of `near`, then walk to its start and its end
    let d = null;
    for (let k = 0; k <= 40 && !d; k++) for (const i of k ? [-10 * k, 10 * k] : [0]) { const x = addDays(near, i), p = parts(x, st); if (!d && p?.y === year && p.m === 9) d = x; }
    if (!d) return out;
    while (parts(addDays(d, -1), st)?.m === 9) d = addDays(d, -1);
    for (; parts(d, st)?.m === 9 && out.length < 31; d = addDays(d, 1)) out.push(dkey(d));
  } catch (e) { /* no Hijri calendar */ }
  return out;
}

/**
 * A Ramadan's summary over its day keys: { days, fasted, notFasting: { illness, travel, hayd, other }, missed (all
 * not fasting: each is a make-up fast), unlogged, tarawih (nights ticked: the evening before each day and that day's
 * own evening are the same night, so it counts day.sunnah.tarawih on the day key of the evening), fitr }.
 */
export function fastsSummary(S, keys) {
  const out = { days: keys.length, fasted: 0, notFasting: { illness: 0, travel: 0, hayd: 0, other: 0 }, missed: 0, unlogged: 0, tarawih: 0, fitr: false };
  const first = keys[0];
  for (const k of keys) {
    const d = S.days?.[k];
    if (d?.fast === "fasted") out.fasted++;
    else if (d?.fast === "notFasting") { out.missed++; const w = FAST_REASONS.includes(d.fastWhy) ? d.fastWhy : "other"; out.notFasting[w]++; }
    else out.unlogged++;
    if (d?.fitr) out.fitr = true;
  }
  // Tarāwīḥ is logged on the day of the evening it was prayed: the evening before day 1 up to the evening of the last-but-one day
  if (first) {
    const nights = [dkey(addDays(parseKey(first), -1)), ...keys.slice(0, -1)];
    for (const k of nights) if (S.days?.[k]?.sunnah?.tarawih) out.tarawih++;
  }
  const last = keys[keys.length - 1];
  if (last) for (const k of [dkey(addDays(parseKey(last), 1))]) if (S.days?.[k]?.fitr) out.fitr = true; // given on Eid morning
  return out;
}

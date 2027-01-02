import { Coordinates, CalculationMethod, PrayerTimes, Madhab, HighLatitudeRule, PolarCircleResolution } from "adhan";
import { PRAYERS, addDays, dkey, MON } from "./util.js";
import { ASR_LABEL } from "./strings.js";
import { asrMethod, middleOfNight } from "./rules/madhhab.js";
import { hijriLabel, hijriParts, calcParts } from "./hijri.js";
import { dayNum } from "./hijri-committees.js";

export const METHODS = {
  NorthAmerica: "ISNA (North America)",
  MuslimWorldLeague: "Muslim World League",
  Egyptian: "Egyptian General Authority",
  Karachi: "University of Islamic Sciences, Karachi",
  UmmAlQura: "Umm al-Qura, Makkah",
  Dubai: "Dubai",
  MoonsightingCommittee: "Moonsighting Committee",
  Kuwait: "Kuwait",
  Qatar: "Qatar",
  Singapore: "Singapore",
  Turkey: "Diyanet, Turkey",
  Tehran: "Tehran",
};
export const METHOD_SHORT = { NorthAmerica: "ISNA", MuslimWorldLeague: "MWL", Egyptian: "Egyptian", Karachi: "Karachi", UmmAlQura: "Umm al-Qura", Dubai: "Dubai", MoonsightingCommittee: "Moonsighting", Kuwait: "Kuwait", Qatar: "Qatar", Singapore: "Singapore", Turkey: "Diyanet", Tehran: "Tehran" };
/** ʿAsr method labels, keyed by settings.asr (wording in strings.js). */
export const ASR = ASR_LABEL;

/** Used until the user shares a location. */
export const FALLBACK_LOCATION = { lat: 41.8781, lng: -87.6298, label: "Chicago, IL" };

/*
 * High latitudes (review A2, 1 Jan 2027). Above about 48° in summer the twilight never goes at the method's angle, so
 * an angle-based Fajr and ʿIshāʾ don't exist (London at 18° from late May to late July; Oslo from mid April to late
 * August). Until now adhan's default filled them in with the middle of the night, so ʿIshāʾ and Fajr met (London
 * 21 June: both 01:02). settings.highLat chooses the rule (Settings → Prayer times → High latitudes, shown above
 * HIGH_LAT_FROM):
 *   "nearestNormal"  Nearest normal night, the default (the owner, 2 Jan 2027): where the angle isn't reached, or
 *              ʿIshāʾ would begin after the middle of the night, ʿIshāʾ and Fajr take the clock times of the nearest
 *              night on which ʿIshāʾ begins before its middle (nearestNormalTimes). London 21 June (Karachi 18°):
 *              ʿIshāʾ 23:39, Fajr 02:35 BST (1 August's night), where the literal nearest day left 12 minutes.
 *   "nearest"  Nearest day, literal (aqrab al-ayyām): the Fajr / ʿIshāʾ clock time of the nearest day on which the
 *              method's angle is reached at all (nearestDayTimes). The default from 1 to 2 Jan 2027.
 *   "auto"     adhan's HighLatitudeRule.recommended: one-seventh of the night above 48°, else the middle of the night.
 *   "middle"   the middle of the night (adhan's default, what Zad did before).
 *   "seventh"  one-seventh of the night.
 *   "angle"    twilight angle (a portion of the night in proportion to the angle).
 * Inside the polar circles (no sunrise or sunset at all) every rule takes sunrise and sunset from the nearest day
 * that has them (PolarCircleResolution.AqrabYaum), so no time is ever missing (review A5).
 * The Moonsighting Committee method has its own seasonal rule for high latitudes; the setting doesn't change it.
 */
export const HIGH_LAT_RULES = ["nearestNormal", "nearest", "auto", "middle", "seventh", "angle"];
/** The default high-latitude rule: one constant (the owner's choice, 2 Jan 2027). */
export const HIGH_LAT_DEFAULT = "nearestNormal";
/** Settings shows the High latitudes choice only for a location further from the equator than this (degrees). */
export const HIGH_LAT_FROM = 45;
/** The rule in use: settings.highLat when it's one of HIGH_LAT_RULES, else the default. */
export const highLatOf = settings => (HIGH_LAT_RULES.includes(settings?.highLat) ? settings.highLat : HIGH_LAT_DEFAULT);

function params(settings, coords) {
  const make = CalculationMethod[settings.method] || CalculationMethod.NorthAmerica;
  const p = make();
  // settings.asr wins; without it the madhhab decides (Hanafi default → the later ʿAsr)
  const asr = settings.asr || asrMethod(settings.madhhab);
  p.madhab = asr === "hanafi" ? Madhab.Hanafi : Madhab.Shafi;
  const rule = highLatOf(settings);
  // "nearestNormal" and "nearest" start from the middle of the night too; nearestNormalTimes / nearestDayTimes then
  // replace what the angle can't give
  p.highLatitudeRule = rule === "seventh" ? HighLatitudeRule.SeventhOfTheNight : rule === "angle" ? HighLatitudeRule.TwilightAngle
    : rule === "auto" ? HighLatitudeRule.recommended(coords) : HighLatitudeRule.MiddleOfTheNight;
  p.polarCircleResolution = PolarCircleResolution.AqrabYaum;
  return p;
}

/* ---------- Nearest day (aqrab al-ayyām) ----------
 * Whether the sun gets `angle` degrees below the horizon during a night is decided at its lowest point (the lower
 * culmination, about solar midnight), where its altitude is |latitude + declination| - 90. So the angle is reached
 * when |latitude + declination| <= 90 - angle. The declination comes from the standard low-precision solar
 * position (about 0.01°, far finer than a day's change near the limit).
 */
const RAD = Math.PI / 180;
/** The sun's declination in degrees at epoch ms `t`. */
export function sunDeclination(t) {
  const n = t / 864e5 - 10957.5; // days since J2000.0 (1 Jan 2000, 12:00 UT)
  const L = 280.460 + 0.9856474 * n, g = (357.528 + 0.9856003 * n) * RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD, eps = (23.439 - 4e-7 * n) * RAD;
  return Math.asin(Math.sin(eps) * Math.sin(lambda)) / RAD;
}
/** Whether, in the night that follows the local calendar day `date`, the sun gets `angle` degrees below the horizon. */
export function angleReached(date, angle, lat, lng) {
  const midnight = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + 1) - (lng / 15) * 36e5; // solar midnight
  return Math.abs(lat + sunDeclination(midnight)) <= 90 - angle;
}
/** The nearest day (offset in days, the earlier one first at the same distance) whose night passes `ok`, or null. */
function nearestNight(date, ok) {
  for (let k = 1; k <= 183; k++) for (const s of [-k, k]) if (ok(addDays(date, s))) return s;
  return null;
}
/**
 * "nearest": where the method's angle isn't reached, Fajr and ʿIshāʾ take the clock time (solar, as adhan's own
 * AqrabYaum does) of the nearest day on which it is. ʿIshāʾ of `date` belongs to the night after it, Fajr of `date`
 * to the night before it. A time that wouldn't fit the day's order (ʿIshāʾ not after Maghrib, Fajr not before
 * sunrise) keeps adhan's middle-of-the-night value.
 */
function nearestDayTimes(t, date, coords, p) {
  if (p.method === "MoonsightingCommittee") return t;
  const { latitude: lat, longitude: lng } = coords;
  const shifted = (d, pick) => { const x = new PrayerTimes(coords, addDays(date, d), p)[pick]; return new Date(x.getTime() - d * 864e5); };
  if (!(p.ishaInterval > 0) && !angleReached(date, p.ishaAngle, lat, lng)) {
    const d = nearestNight(date, x => angleReached(x, p.ishaAngle, lat, lng));
    const isha = d == null ? null : shifted(d, "isha");
    if (isha && isha > t.Maghrib) t.Isha = isha;
  }
  if (!angleReached(addDays(date, -1), p.fajrAngle, lat, lng)) {
    // Fajr of day x needs the night before x: look for x whose previous night reaches the angle
    const d = nearestNight(date, x => angleReached(addDays(x, -1), p.fajrAngle, lat, lng));
    const fajr = d == null ? null : shifted(d, "fajr");
    if (fajr && fajr < t.Sunrise) t.Fajr = fajr;
  }
  return t;
}

/* ---------- Nearest normal night (the default) ----------
 * A night (the one after calendar day N) is normal when the method's angles are reached in it (Fajr's, and ʿIshāʾ's
 * unless ʿIshāʾ is a fixed interval after Maghrib) and ʿIshāʾ begins before its middle (Maghrib to the next Fajr,
 * rules/madhhab.js middleOfNight). adhan's MiddleOfTheNight rule caps ʿIshāʾ at the middle of sunset to sunrise,
 * which is later than that middle, so a capped ʿIshāʾ is never counted normal.
 * Which nights are normal depends only on the place and the method, so it is kept per place, method and year
 * (NIGHTS: one byte a night, 0 not worked out yet, 1 normal, 2 not), each night worked out the first time it's asked.
 */
const NIGHTS = new Map(), NIGHTS_MAX = 8;
const yearDay = d => Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 1)) / 864e5);
function normalNight(N, coords, p, tag) {
  const id = `${tag}|${N.getFullYear()}`;
  let a = NIGHTS.get(id);
  if (!a) {
    if (NIGHTS.size >= NIGHTS_MAX) NIGHTS.delete(NIGHTS.keys().next().value);
    NIGHTS.set(id, (a = new Uint8Array(366)));
  }
  const i = yearDay(N);
  if (!a[i]) a[i] = nightIsNormal(N, coords, p) ? 1 : 2;
  return a[i] === 1;
}
function nightIsNormal(N, coords, p) {
  const { latitude: lat, longitude: lng } = coords;
  if (!angleReached(N, p.fajrAngle, lat, lng)) return false;
  if (!(p.ishaInterval > 0) && !angleReached(N, p.ishaAngle, lat, lng)) return false;
  const a = new PrayerTimes(coords, N, p), b = new PrayerTimes(coords, addDays(N, 1), p);
  return valid(a.maghrib) && valid(a.isha) && valid(b.fajr) && a.isha < middleOfNight(a.maghrib, b.fajr);
}
/**
 * "nearestNormal": ʿIshāʾ of `date` (the night after it) and Fajr of `date` (the night before it) each come, as a
 * pair with its night's other time, from the nearest normal night (the earlier at the same distance), at the same
 * solar clock time (as nearestDayTimes). No normal night within half a year (only near the poles), or a time that
 * wouldn't fit the day's order: adhan's middle-of-the-night value stays.
 */
function nearestNormalTimes(t, date, coords, p, tag) {
  if (p.method === "MoonsightingCommittee") return t;
  const ok = x => normalNight(x, coords, p, tag);
  const shifted = (d, pick) => { const x = new PrayerTimes(coords, addDays(date, d), p)[pick]; return new Date(x.getTime() - d * 864e5); };
  if (!(p.ishaInterval > 0) && !ok(date)) {
    const d = nearestNight(date, ok);
    const isha = d == null ? null : shifted(d, "isha");
    if (isha && valid(isha) && isha > t.Maghrib) t.Isha = isha;
  }
  const prev = addDays(date, -1);
  if (!ok(prev)) {
    // the night before `date` isn't normal: the nearest normal night's Fajr (the morning after it), moved to `date`
    const d = nearestNight(prev, ok);
    const fajr = d == null ? null : shifted(d, "fajr");
    if (fajr && valid(fajr) && fajr < t.Sunrise) t.Fajr = fajr;
  }
  return t;
}

const valid = d => d instanceof Date && !isNaN(d.getTime());
const allValid = t => ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"].every(k => valid(t[k]));
function compute(date, settings, loc) {
  const coords = new Coordinates(loc.lat, loc.lng), p = params(settings, coords);
  const run = () => {
    const pt = new PrayerTimes(coords, date, p);
    return { Fajr: pt.fajr, Sunrise: pt.sunrise, Dhuhr: pt.dhuhr, Asr: pt.asr, Maghrib: pt.maghrib, Isha: pt.isha };
  };
  let t = run();
  // Review A5: AqrabYaum finds no day with a sunrise within half a year only very near the poles; then take the
  // nearest latitude that has one (AqrabBalad), so a time is never Invalid Date ("NaN:NaN", widgets with no times)
  if (!allValid(t)) { p.polarCircleResolution = PolarCircleResolution.AqrabBalad; t = run(); }
  const rule = highLatOf(settings);
  if (rule === "nearest" && allValid(t)) t = nearestDayTimes(t, date, coords, p);
  if (rule === "nearestNormal" && allValid(t)) t = nearestNormalTimes(t, date, coords, p, `${loc.lat}|${loc.lng}|${settings.method}|${p.polarCircleResolution}`);
  // Umm al-Qura: ʿIshāʾ is 120 minutes after Maghrib on the nights of Ramadan (90 otherwise), by the Umm al-Qura
  // calendar itself. The night after `date` is the next Hijri day's (the first night is the eve of 1 Ramadan).
  if (settings.method === "UmmAlQura" && valid(t.Maghrib) && calcParts(dayNum(dkey(date)) + 1)?.m === 9) t.Isha = new Date(t.Maghrib.getTime() + 120 * 60000);
  return t;
}

/* ---------- Adjust times (settings.timeAdjust) ----------
 * Minutes added to each calculated time to match a local masjid's timetable (Settings → Prayer times → Adjust
 * times), e.g. { Fajr: 2, Maghrib: 3 }. Whole minutes from -ADJUST_MAX to +ADJUST_MAX; 0 and anything else is left
 * out (adjustOf). Applied in timesFor after everything else (high latitudes, Umm al-Qura's Ramadan ʿIshāʾ), so every
 * reader of times (Today, calendar, reminders, windows, suḥūr and ifṭār, the widgets' snapshot) follows it.
 * The order never changes: each time stays at least a minute after the one before it (a later time is moved on, Fajr
 * never moves), and ʿIshāʾ never goes past the next Fajr.
 */
export const ADJUST_KEYS = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"];
export const ADJUST_MAX = 30;
/** The valid adjustments in settings: { Fajr: 2, ... } with only non-zero whole minutes in range. */
export function adjustOf(settings) {
  const a = settings?.timeAdjust, out = {};
  if (!a || typeof a !== "object") return out;
  for (const k of ADJUST_KEYS) {
    const v = typeof a[k] === "number" ? Math.round(a[k]) : NaN;
    if (Number.isFinite(v) && v !== 0) out[k] = Math.max(-ADJUST_MAX, Math.min(ADJUST_MAX, v));
  }
  return out;
}
/** Whether any time is adjusted (the "adjusted" marker beside the method). */
export const isAdjusted = settings => Object.keys(adjustOf(settings)).length > 0;
const MIN = 60000;
/** `t` (a day's calculated times) with the adjustments, in order; `nextFajr`: the next day's calculated Fajr. */
function applyAdjust(t, adj, nextFajr) {
  const out = { ...t };
  let prev = null;
  for (const k of ADJUST_KEYS) {
    if (!valid(t[k])) { prev = null; continue; }
    let x = t[k].getTime() + (adj[k] || 0) * MIN;
    if (prev != null && x < prev + MIN) x = prev + MIN;
    out[k] = new Date(x);
    prev = x;
  }
  const nf = valid(nextFajr) ? nextFajr.getTime() + (adj.Fajr || 0) * MIN : NaN;
  if (valid(out.Isha) && out.Isha.getTime() > nf) out.Isha = new Date(Math.max(nf, valid(out.Maghrib) ? out.Maghrib.getTime() + MIN : nf));
  return out;
}

/*
 * timesFor is called many times per redraw (each row, each rule), and every call runs the whole astronomy
 * (adhan). The answer only depends on the calendar date, the place, the method, the ʿAsr rule, the high-latitude
 * rule and the adjustments, so the last few answers are kept (the calculated times and the adjusted ones, each
 * under its own key). Each call returns a new object (the Dates inside are shared; nothing changes them).
 */
const memo = new Map();
const MEMO_MAX = 48;
function remember(id, make) {
  let t = memo.get(id);
  if (!t) {
    t = make();
    if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
    memo.set(id, t);
  }
  return t;
}
/** Prayer start times (plus sunrise) for a local calendar date, with the adjustments (settings.timeAdjust). */
export function timesFor(date, settings) {
  const loc = settings.location || FALLBACK_LOCATION;
  const place = `${loc.lat}|${loc.lng}|${settings.method}|${settings.asr}|${settings.madhhab}|${highLatOf(settings)}`;
  const base = d => remember(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}|${place}`, () => compute(d, settings, loc));
  const adj = adjustOf(settings), sig = ADJUST_KEYS.filter(k => adj[k]).map(k => `${k}${adj[k]}`).join(",");
  if (!sig) return { ...base(date) };
  const t = remember(`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}|${place}|${sig}`,
    () => applyAdjust(base(date), adj, base(addDays(date, 1)).Fajr));
  return { ...t };
}

/** True when prayer `p` on the day `date` hasn't started yet at `now` (it can't be logged until it starts). */
export function notStarted(date, p, settings, now = new Date()) {
  const start = timesFor(date, settings)[p];
  return !!start && now < start;
}

/** When a prayer's window closes (Fajr at sunrise, Isha at next Fajr, others at the next prayer). */
export function windowEnd(date, p, settings, t = timesFor(date, settings)) {
  if (p === "Fajr") return t.Sunrise;
  if (p === "Isha") return timesFor(addDays(date, 1), settings).Fajr;
  return t[PRAYERS[PRAYERS.indexOf(p) + 1]];
}

/**
 * The prayer whose window contains `now`, as {p, date, end}. Before today's
 * Fajr that is last night's Isha (dated yesterday), or last night's Maghrib while
 * that ʿIshāʾ hasn't begun (high latitudes in summer: it can begin after midnight, review A4).
 * Between sunrise and Dhuhr nothing is due, so it returns null.
 * The widgets mirror this (src/widgets.js widgetModel, WidgetModel.java, WidgetModel.swift).
 */
export function currentWindow(now, settings) {
  const t = timesFor(now, settings);
  if (now < t.Fajr) {
    const yd = addDays(now, -1), y = timesFor(yd, settings);
    if (now < y.Isha) return now >= y.Maghrib ? { p: "Maghrib", date: yd, end: y.Isha } : null;
    return { p: "Isha", date: yd, end: t.Fajr };
  }
  for (let i = PRAYERS.length - 1; i >= 0; i--) {
    const p = PRAYERS[i];
    if (now >= t[p]) {
      const end = windowEnd(now, p, settings, t);
      return now < end ? { p, date: now, end } : null;
    }
  }
  return null;
}

/**
 * The next prayer to begin: { p, time, tomorrow, date } (date: local midnight of the day the prayer belongs to).
 * Before today's Fajr that can be last night's ʿIshāʾ when it begins after midnight (date = yesterday, review A4).
 */
export function nextPrayer(now, settings) {
  const t = timesFor(now, settings);
  if (now < t.Fajr) {
    const yd = addDays(now, -1), y = timesFor(yd, settings);
    if (y.Isha > now) return { p: "Isha", time: y.Isha, tomorrow: false, date: yd };
  }
  const p = PRAYERS.find(x => t[x] > now);
  if (p) return { p, time: t[p], tomorrow: false, date: addDays(now, 0) };
  const td = addDays(now, 1);
  return { p: "Fajr", time: timesFor(td, settings).Fajr, tomorrow: true, date: td };
}

/* ---------- The Hijri day begins at Maghrib ----------
 * The owner (1 Jan 2027): the Hijri date shown changes at Maghrib, not midnight. hijriDayDate gives the Gregorian
 * day whose Hijri date is in progress at `now` (tomorrow's from today's Maghrib on), for what's SHOWN now: Home,
 * the calendar's today, the widgets' snapshot, notifications. Date-keyed logic keeps the Hijri of a Gregorian day
 * (hijri.js hijriParts / hijriLabel of a key or Date), unchanged: a fast is the Hijri date of its daytime.
 */
export const HIJRI_DAY_AT_MAGHRIB = true;
/** Local midnight of the day whose Hijri date is in progress at `now`. */
export function hijriDayDate(now, settings) {
  if (!HIJRI_DAY_AT_MAGHRIB) return addDays(now, 0);
  const m = timesFor(now, settings).Maghrib;
  return addDays(now, valid(m) && now >= m ? 1 : 0);
}
/** {y, m, d, source} of the Hijri date in progress at `now` (st: the Hijri settings, as hijriParts). */
export const hijriNow = (now, settings, st) => hijriParts(hijriDayDate(now, settings), st);
/** "1 Ramadan 1448" in progress at `now` (from the evening before, after Maghrib). */
export const hijriNowLabel = (now, settings, st) => hijriLabel(hijriDayDate(now, settings), st);

/* ---------- ʿIshāʾ "best before" and Made up deadline ---------- */

/**
 * ʿIshāʾ "best before": the middle of the night, counted from Maghrib to the next Fajr
 * (docs/madhhab-rules.md). `date` is the calendar day the ʿIshāʾ belongs to.
 * Null when that isn't after ʿIshāʾ begins (high latitudes in summer; review A10): there is no "best before" then.
 */
export function ishaBestBefore(date, settings) {
  const t = timesFor(date, settings), best = middleOfNight(t.Maghrib, timesFor(addDays(date, 1), settings).Fajr);
  return valid(best) && best > t.Isha ? best : null;
}

/**
 * "Made up" means prayed after its window ended but before the next Fajr. This is that Fajr
 * (the day after `date`) for every prayer of `date`. The status itself is stored as-is; the UI uses
 * this to offer "I made it up" and the make-up nudge only while it's still true.
 */
export function madeUpDeadline(date, settings) {
  return timesFor(addDays(date, 1), settings).Fajr;
}

/** Whether a prayer of `date` can still be marked "Made up" at `now` (its window is over and the next Fajr hasn't come). */
export function canStillMakeUp(date, p, now, settings) {
  return now >= windowEnd(date, p, settings) && now < madeUpDeadline(date, settings);
}

/** Prayers of `date` whose start time has passed at `now` (all five for past days, none for future days). */
export function startedPrayers(date, now, settings) {
  const k = dkey(date), today = dkey(now);
  // yesterday is checked too: its ʿIshāʾ can begin after midnight (high latitudes in summer, review A4)
  if (k < dkey(addDays(now, -1))) return PRAYERS.slice();
  if (k > today) return [];
  const t = timesFor(date, settings);
  return PRAYERS.filter(p => t[p] <= now);
}

/**
 * When excused mode ends now (Home's "End", or Settings switching to brother): today's prayers already begun,
 * minus the one whose window is still open, since she can still pray it. store.endExcused stores these as "excused".
 */
export function excusedSoFar(now, settings) {
  const key = dkey(now), cur = currentWindow(now, settings);
  return startedPrayers(now, now, settings).filter(p => !(cur && dkey(cur.date) === key && cur.p === p));
}

/* ---------- weeks (Sunday first) ----------
 * Zad's weeks (This week on Home, Progress, the weekly content rotation) start on Sunday (user, 14 Nov 2026).
 * Day index within the week: Sun 0, Mon 1, … Sat 6.
 * The Hizb al-Aʿzam keeps its own traditional week: Saturday = manzil 1 (HIZB_WEEK_START).
 */
export const WEEK_START = 0; // Date.getDay() of Sunday
export const HIZB_WEEK_START = 6; // Date.getDay() of Saturday

/** 0..6 position of a date in its week (Sunday = 0 by default; pass start = 1 for Monday-first). */
export function weekIndex(date, start = WEEK_START) { return (date.getDay() - start + 7) % 7; }

/** Local midnight of the first day of the week containing `date`, shifted by `offset` weeks. */
export function weekStartDate(date, offset = 0, start = WEEK_START) { return addDays(date, -weekIndex(date, start) + offset * 7); }

/** The seven dates of the week containing `date` (shifted by `offset` weeks), first day first. */
export function weekDates(date, offset = 0, start = WEEK_START) {
  const first = weekStartDate(date, offset, start);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

/** Stable key of a week: the dkey of its first day (e.g. "2026-11-08" for Sun 8 Nov). */
export function weekKey(date, start = WEEK_START) { return dkey(weekStartDate(date, 0, start)); }

/** Whole weeks between the week of `a` and the week of `b` (b later → positive). Useful for weekly rotation. */
export function weeksBetween(a, b, start = WEEK_START) {
  return Math.round((weekStartDate(b, 0, start) - weekStartDate(a, 0, start)) / (7 * 864e5));
}

/** Short label of a week, e.g. "Sun 8 – Sat 14 Nov" or "Sun 29 Nov – Sat 5 Dec". */
export function weekRangeLabel(date, offset = 0, start = WEEK_START) {
  const DOW3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const d = weekDates(date, offset, start), a = d[0], b = d[6];
  const m = x => MON[x.getMonth()].slice(0, 3);
  return a.getMonth() === b.getMonth()
    ? `${DOW3[a.getDay()]} ${a.getDate()} – ${DOW3[b.getDay()]} ${b.getDate()} ${m(b)}`
    : `${DOW3[a.getDay()]} ${a.getDate()} ${m(a)} – ${DOW3[b.getDay()]} ${b.getDate()} ${m(b)}`;
}

/** Hizb al-Aʿzam manzil (1..7) for a date: Saturday = 1 … Friday = 7. */
export function manzilFor(date) { return weekIndex(date, HIZB_WEEK_START) + 1; }

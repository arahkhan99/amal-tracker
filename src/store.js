import { PRAYERS, dkey, ymKey, roundCoord, parseKey, addDays } from "./util.js";
import { DEED_NAME, DEED_HINT } from "./strings.js";
import { DEFAULT_MADHHAB, MADHHABS, asrMethod, madhhabOf, witrInQada, sunnahFor, sunnahAllowed, itemById, chipLabel, tierLabel, witrLabel, witrRule, DAY_NAFL } from "./rules/madhhab.js";
import { defaultFeatures, normalizeFeatures } from "./features.js";
import { mergeTb, tbChanged } from "./tasbih.js";
import { normalizeGoals, mergeGoals, mergeDayG, dayGChanged } from "./goals-data.js";
import { ramadanInfo, ramadanOn, FAST_STATUSES, FAST_REASONS } from "./ramadan.js";

const KEY = "amal-tracker-v1";
/** Data version. 2 = madhhab, new statuses, sunnah logging, Witr, excused days, feature modules (Nov 2026). */
export const VERSION = 2;

/** Prayer statuses, in display order. Stored as day.prayers[p]. */
export const STATUSES = ["congregation", "ontime", "madeup", "missed", "excused"];
/** Statuses that count as prayed. */
export const PRAYED = ["congregation", "ontime", "madeup"];
export const isPrayed = s => s === "congregation" || s === "ontime" || s === "madeup";
/** Witr states (day.witr). */
export const WITR_STATUSES = ["done", "madeup", "missed"];

export const DEFAULT_AMAL = [
  { id: "quran", name: DEED_NAME.quran, hint: "", detail: "quran", builtin: true },
  { id: "morning", name: DEED_NAME.morning, hint: DEED_HINT.morning, detail: "none", builtin: true },
  { id: "evening", name: DEED_NAME.evening, hint: DEED_HINT.evening, detail: "none", builtin: true },
  { id: "salawat", name: DEED_NAME.salawat, hint: "", detail: "count", builtin: true },
  { id: "sadaqah", name: DEED_NAME.sadaqah, hint: DEED_HINT.sadaqah, detail: "note", builtin: true },
];
// Names and hints the built-ins had before v2; renamed only if the user never changed them
const OLD_AMAL = {
  quran: { name: "Quran recitation" }, morning: { name: "Morning adhkar" },
  evening: { name: "Evening adhkar", hint: "After Asr" }, salawat: { name: "Salawat", also: ["Salawāt", "Durūd"] },
};

export function defaultState(now = new Date()) {
  return {
    version: VERSION,
    createdKey: dkey(now),
    profile: { name: "", onboarded: false, consent: null, dataConsent: null, gender: null }, // consent: { version, at } of the terms agreed to at sign-in; dataConsent: { version, at, scope: "cloud-backup-sensitive" }, the explicit consent to back up religious/health data (separate from the terms); gender: "m" | "f" | null (applyGender)
    settings: {
      preQada: true, leadMin: 15, prayerAlerts: false, evening: true,
      method: "Karachi", // new installs; saved states keep their method (the old default was "NorthAmerica")
      madhhab: DEFAULT_MADHHAB, // "hanafi" | "shafii" | "maliki" | "hanbali"
      asr: asrMethod(DEFAULT_MADHHAB), // "hanafi" | "shafi"; follows the madhhab unless the user overrides it
      location: null, // {lat, lng, label, source: "gps" | "city" | "unknown" (older saves)}
      autoLocation: true, // "Update location when I travel" (src/travel.js); only for source "gps"
      carryQuran: true, reflection: true, seerah: false, lock: false,
      jumuah: true, // on Friday, Dhuhr shows the Jumu'ah sunnah list
      sunnahGhayr: true, // show ghayr mu'akkadah chips (outlined)
      sunnahNafl: false, // show nafl chips (hidden by default)
      naflShow: ["ishraq", "duha", "awwabin", "tahajjud"], // the nafl add-on in the Good deeds sheet (madhhab.NAFL_ADDON keys)
      seerahNotify: true, // the Friday sīrah notification (Settings → Reminders)
      excusedDays: true, // offer excused days (hayd / nifas)
      makeupNudge: true, // "Still time to make up Asr today"
      features: defaultFeatures(), // module switches, see features.js
      hiddenTools: [], // tool ids hidden on their own, see features.js
      provisions: defaultProvisions(), // provisions & levels (points.js), off by default
    },
    amalList: DEFAULT_AMAL.map(a => ({ ...a })),
    days: {},
    lastQuran: "",
    excusedMode: null, // { since: "YYYY-MM-DD" } while excused mode is on
    qada: { Fajr: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0, Witr: 0, fasts: 0, goal: 20, fastGoal: 2, monthLog: {}, dayLog: {}, addedLog: {} },
  };
}

/**
 * Provisions & levels settings (see points.js). on: the Features switch; homeFull: "Prayer at home counts
 * in full" (sisters: on time earns the jamāʿah amount); home / tracker: the Home chip and Tracker chip;
 * best: the highest level ever shown (levels never go down); weights: the WEIGHTS version; offered: the
 * one-time Home offer has been shown. sig (set later, absent by default): the scoring settings the level was
 * last checked with (provisions.scoringSig), so a re-count caused by a settings change isn't a level-up.
 */
export function defaultProvisions() {
  return { on: false, homeFull: false, home: false, tracker: false, best: 1, weights: "v1", offered: false };
}
function normalizeProvisions(p) {
  const d = defaultProvisions();
  if (!p || typeof p !== "object") return d;
  const out = { ...d, ...p };
  for (const k of ["on", "homeFull", "home", "tracker", "offered"]) out[k] = !!out[k];
  out.best = Number.isFinite(out.best) ? Math.max(1, Math.floor(out.best)) : 1;
  if (typeof out.weights !== "string" || !out.weights) out.weights = d.weights;
  return out;
}

/** Remember a level as shown; levels never go down. Returns true when it is a new best (show the level-up). */
export function recordLevel(S, level) {
  const p = S.settings.provisions || (S.settings.provisions = defaultProvisions());
  if (!(level > (p.best || 1))) return false;
  p.best = Math.floor(level);
  return true;
}

/**
 * Madhhab migration (v1 → v2). Keyed on the fields, not the version number, so it is safe to run
 * on any copy (including one an older app re-saved as version 1).
 * - Already has a madhhab: nothing to do.
 * - asr "hanafi": that was an explicit choice (the old default was "shafi") → Hanafi, kept as chosen.
 * - asr "shafi": the old default, so we can't tell if it was chosen. Hanafi is now the default (and the
 *   later ʿAsr is the safe side), so switch to Hanafi, remember the old value, and for a set-up user raise
 *   settings.madhhabAsk so the UI asks once (keep Hanafi, or pick another madhhab).
 * - Nothing saved: the defaults (Hanafi).
 */
function migrateMadhhab(raw, out) {
  const rs = raw.settings || {};
  if (MADHHABS.includes(rs.madhhab)) return;
  out.settings.madhhab = DEFAULT_MADHHAB;
  if (rs.asr === "hanafi") { out.settings.asr = "hanafi"; out.settings.asrChosen = true; return; }
  out.settings.asr = asrMethod(DEFAULT_MADHHAB);
  if (rs.asr === "shafi") {
    out.settings.asrBefore = "shafi";
    if (raw.profile?.onboarded) out.settings.madhhabAsk = true;
  }
}

const LOC_SOURCES = ["gps", "city", "unknown"];

/** Fill in anything missing from older or partial saves, and migrate older versions. Never drops fields, except
 *  settings.crashReports: that choice is per phone (crashChoice), so a backup, a restore or a merge never carries it. */
export function normalize(s, now = new Date()) {
  const d = defaultState(now);
  const out = { ...d, ...s };
  out.profile = { ...d.profile, ...(s.profile || {}) };
  if (!GENDERS.includes(out.profile.gender)) out.profile.gender = null; // older saves: not set (no prompt)
  out.settings = { ...d.settings, ...(s.settings || {}) };
  delete out.settings.crashReports; // this phone's own answer was moved to its own key by load() (crashChoice)
  // A set-up user whose save has no method was on the old default: keep it (only new installs get Karachi)
  if (s.settings && !s.settings.method && s.profile?.onboarded) out.settings.method = "NorthAmerica";
  migrateMadhhab(s, out);
  out.settings.carryQuran = true; // 20 Nov 2026: always on (the Settings switch is gone); older saves with it off too
  out.settings.features = normalizeFeatures(out.settings.features);
  out.settings.hiddenTools = Array.isArray(out.settings.hiddenTools) ? out.settings.hiddenTools : [];
  if (!Array.isArray(out.settings.naflShow)) out.settings.naflShow = d.settings.naflShow.slice();
  out.settings.provisions = normalizeProvisions(out.settings.provisions);
  // Only approximate location is kept (about 1 km); round anything saved before that rule
  const loc = out.settings.location;
  // source: older saves didn't record how the location was chosen and it can't be told apart afterwards, so a
  // missing source is "unknown": since it may be a hand-picked city, the travel check (src/travel.js) never replaces
  // it silently; it asks once a day ("Use here"). "Use my current location" sets "gps" (travel updates on), searching a
  // city sets "city".
  if (loc && typeof loc.lat === "number") out.settings.location = { ...loc, lat: roundCoord(loc.lat), lng: roundCoord(loc.lng), source: LOC_SOURCES.includes(loc.source) ? loc.source : "unknown" };
  out.settings.autoLocation = out.settings.autoLocation !== false;
  out.qada = { ...d.qada, ...(s.qada || {}) };
  if (!out.qada.dayLog || typeof out.qada.dayLog !== "object") out.qada.dayLog = {};
  out.amalList = Array.isArray(s.amalList) ? s.amalList.map(migrateAmal) : d.amalList;
  out.days = s.days || {};
  out.excusedMode = s.excusedMode?.since ? s.excusedMode : null;
  if (s.goals !== undefined) out.goals = normalizeGoals(s.goals); // personal goals (src/goals-data.js): only once there are some
  out.version = VERSION;
  // Every counted reading the readers' own history holds goes into the day log too (backfillReads; on load, a restored
  // backup and a cloud copy taken in a merge), so a sync can trim that history without changing a count. Idempotent;
  // if it fails it is only skipped (the next sync's trim fills before it cuts), never the load.
  try { return backfillReads(out, { today: dkey(now) }); } catch (e) { return out; }
}

/**
 * The daily good deeds (19 Nov 2026: "Good deeds · n of m" counts only these), as Good deeds sheet item ids:
 * Read items (morning, evening, quran, durud, hizb, mulk, …), the user's own deeds (sadaqah, custom ids) and nafl
 * keys (ishraq, duha, awwabin, tahajjud). Chosen in the sheet ("Choose daily deeds", settings.dailyDeeds); until
 * then the deeds list itself (S.amalList; the merged salawāt deed is the Read item "durud"). Nafl only if chosen.
 */
export const DEED_ITEM_ID = { salawat: "durud" };
export function dailyIds(S) {
  const d = S.settings?.dailyDeeds;
  if (Array.isArray(d)) return d;
  return (S.amalList || []).map(a => DEED_ITEM_ID[a.id] || a.id);
}

/** Built-in good deeds get the new names (light transliteration) unless the user renamed them. */
function migrateAmal(a) {
  const old = a && a.builtin && OLD_AMAL[a.id];
  if (!old) return a;
  const x = { ...a };
  // Salawāt: since 19 Nov 2026 the one merged item "Durūd / Salawāt" (the deed and the forty durūd reading)
  if (x.name === old.name || old.also?.includes(x.name)) x.name = DEED_NAME[a.id];
  if (old.hint && x.hint === old.hint) x.hint = DEED_HINT[a.id];
  return x;
}

/** True unless the profile records agreement to terms of `version` or later (versions are dates, compared as strings). */
export function needsConsent(profile, version) {
  const v = profile?.consent?.version;
  return typeof v !== "string" || v < version;
}

/** Scope of the explicit consent to back up religious and health data (privacy audit A1). */
export const DATA_CONSENT_SCOPE = "cloud-backup-sensitive";
/** True unless the profile records the explicit cloud-backup consent of `version` or later. Nothing may be
 *  uploaded while this is true (cloud.js). */
export function needsDataConsent(profile, version) {
  const c = profile?.dataConsent;
  return !c || c.scope !== DATA_CONSENT_SCOPE || typeof c.version !== "string" || c.version < version;
}
/** The better of two consent records ({ version, at, scope? }): one with a version and (when `scope` is given) that
 *  scope first, then the newer version, then the later time. Ties keep `a`. */
function newerConsent(a, b, scope = "") {
  if (!a || !b) return a || b || null;
  const rank = c => {
    const v = typeof c.version === "string";
    return [v && (!scope || c.scope === scope) ? 1 : 0, v ? 1 : 0, v ? c.version : "", String(c.at || "")];
  };
  const ra = rank(a), rb = rank(b);
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return rb[i] > ra[i] ? b : a;
  return a;
}

export function load(storage = globalThis.localStorage, now = new Date()) {
  try {
    const raw = storage?.getItem(KEY);
    if (raw) { const s = JSON.parse(raw); moveCrashChoice(s, storage); return normalize(s, now); } // normalize fills day.reads (backfillReads)
  } catch (e) { /* fall through to a fresh state */ }
  return defaultState();
}

/*
 * Crash reports (src/crash.js) are asked and switched per phone: a "yes" on one phone must not turn them on for
 * another after a restore or a sync. So the choice lives in this phone's own key, never in S (never backed up, synced,
 * merged or restored). "1" yes, "0" no, missing: not asked yet (off). Saves from before 24 Dec 2026 kept it in
 * S.settings.crashReports: load() moves this phone's own saved answer over once, before any merge this session can
 * bring in another phone's, and normalize() leaves it out of S from then on.
 */
export const CRASH_KEY = "zad-crash-reports";
/** This phone's answer: true, false, or undefined (never asked: off). */
export function crashChoice(storage = globalThis.localStorage) {
  try { const v = storage?.getItem(CRASH_KEY); return v === "1" ? true : v === "0" ? false : undefined; } catch (e) { return undefined; }
}
/** Record this phone's answer (true / false; null or undefined forgets it, so set-up asks again). */
export function setCrashChoice(on, storage = globalThis.localStorage) {
  try { if (on == null) storage?.removeItem(CRASH_KEY); else storage?.setItem(CRASH_KEY, on ? "1" : "0"); } catch (e) { /* storage blocked: stays off */ }
}
function moveCrashChoice(raw, storage) {
  const v = raw?.settings?.crashReports;
  if (typeof v === "boolean" && crashChoice(storage) === undefined) setCrashChoice(v, storage);
}

/** Set (by app.replaceState: restore, reset) when the whole state was swapped out on this phone; the next cloud sync
 *  then reads the whole cloud copy instead of trusting its cheap "nothing changed" check (cloud.js). */
export const FULL_SYNC_KEY = "zad-sync-full";
export function markFullSync(storage = globalThis.localStorage) {
  // A new value each time, so a sync can tell a restore made while it ran from the one it started with
  try { storage?.setItem(FULL_SYNC_KEY, `${Date.now()}.${Math.random().toString(36).slice(2, 8)}`); } catch (e) { /* storage blocked: the daily full read still catches up */ }
}

export function save(S, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage full or blocked */ }
}

/* ---------- madhhab ---------- */

/** Switch madhhab. ʿAsr follows it (the user can still override with setAsr). Past logs are untouched. */
export function setMadhhab(S, madhhab) {
  if (!MADHHABS.includes(madhhab)) return false;
  S.settings.madhhab = madhhab;
  S.settings.asr = asrMethod(madhhab);
  S.settings.madhhabChosen = true;
  delete S.settings.asrChosen;
  delete S.settings.madhhabAsk;
  return true;
}

/** Override the ʿAsr method alone ("hanafi" | "shafi"). */
export function setAsr(S, asr) {
  if (asr !== "hanafi" && asr !== "shafi") return false;
  S.settings.asr = asr;
  S.settings.asrChosen = true;
  return true;
}

/** Answer the one-time "Zad now uses Hanafī ʿAsr" question: pass the madhhab picked (or "hanafi" to keep it). */
export function answerMadhhabAsk(S, madhhab = DEFAULT_MADHHAB) {
  setMadhhab(S, madhhab);
  delete S.settings.asrBefore;
}

/* ---------- brother / sister ---------- */

/** profile.gender values; null = not set / prefer not to say. */
export const GENDERS = ["m", "f"];
export const genderOf = S => (GENDERS.includes(S?.profile?.gender) ? S.profile.gender : null);

/**
 * Set who Zad is set up for ("m" | "f" | null) and the defaults that follow. Each stays its own switch after.
 * - "f" (sister): excused days on, Jumuʿah off, "prayer at home counts in full" (provisions) on.
 * - "m" (brother): excused days off, Jumuʿah on, home-in-full off. Excused mode is ended (today is unflagged);
 *   past excused days are never unflagged (they stay out of the stats as before).
 * - null (prefer not to say): today's behaviour, excused days and Jumuʿah on; home-in-full is left as it is,
 *   because by then it is the user's own switch (Settings → "Prefer not to say" must not quietly undo it).
 *   undoHomeFull: true turns it off as well: onboarding passes it when its own Sister tap had switched it on
 *   and the user then pressed Skip, so a skipped question leaves no sister default behind.
 * Logs are never changed except ending excused mode. Returns the value stored.
 */
export function applyGender(S, g, { todayKey: key, excusedPrayers = [], undoHomeFull = false } = {}, now = new Date()) {
  const v = GENDERS.includes(g) ? g : null;
  S.profile.gender = v;
  const st = S.settings;
  const prov = st.provisions || (st.provisions = defaultProvisions());
  if (v === "f") { st.excusedDays = true; st.jumuah = false; prov.homeFull = true; }
  else if (v === "m") {
    st.excusedDays = false; st.jumuah = true; prov.homeFull = false;
    if (S.excusedMode?.since) endExcused(S, key || dkey(now), { excusedPrayers }, now);
  } else { st.excusedDays = true; st.jumuah = true; if (undoHomeFull) prov.homeFull = false; }
  return v;
}

/* ---------- day records ----------
 * day = {
 *   prayers: { Fajr: "ontime", ... }   // STATUSES; missing = not logged
 *   amal: { quran: { done, detail } }, note: "",
 *   at?: { Fajr: ms }                  // when each status was logged ("made up at 7:40 AM")
 *   sunnah?: { "fajr-b2": true, ... }  // sunnah chips logged, keyed by madhhab item id
 *   witr?: "done"|"madeup"|"missed"    // Witr, tracked for every madhhab
 *   witrQ?: true                       // the missed Witr was added to make-ups (Hanafi at the time)
 *   witrAuto?: true                    // Witr was marked missed automatically because ʿIshāʾ was missed
 *   excused?: true                     // excused day (hayd / nifas): unlogged prayers count as excused
 *   remember?: { Fajr: true, ... }     // remembrance at prayer time, only on excused prayers (setRemember)
 *   reads?: { hizb: true, mulk: true, kahf: true, manzil: true, yasinAm: true, yasinPm: true, durud: true } // readings done in Read and the readers (setRead, backfillReads; points.readsByDay)
 *   quran?: { pages: ["indopak15:12"], sec: { [phone]: s }, manual: [{ id, unit, n, at, e } | { id, del }] } // Qurʾān goal reading (src/quran-goal.js, mergeQuranDay)
 *   tb?: { "fatimah.subhan": 33, ... }, tbu?: ms  // tasbīḥ counts of the day by unit, and when they changed (src/tasbih.js, mergeTb)
 *   tba?: { "three.durud": 300, "c-k3f9": 33, ... } // the tasbīḥ amounts that day was said at (src/tasbih.js), merged with tb
 *   g?: { [goalId]: n }, gu?: ms       // personal goals' numbers entered by hand, and when they changed (src/goals-data.js, mergeDayG)
 *   first?: ms                        // when the user first logged anything for this day; set once (markLogged)
 *   u: ms                              // last edit, for cloud merges
 * }
 */

/**
 * Stamp day.first the first time the user logs anything for the day (a prayer status, Witr, a sunnah chip,
 * a good deed, remembrance). Never overwritten; only viewing a day never sets it. The cloud merge keeps
 * the earlier of two copies' stamps.
 * Kept for the planned leaderboard's rule that a day counts only if it was logged within 2 days, so only an
 * explicit user log stamps it: writes the app makes on its own (endExcused storing "excused", a reader ticking
 * its good deed, Witr marked missed with ʿIshāʾ) pass { auto: true } to the setters and leave it alone.
 */
export function markLogged(day, now = new Date()) {
  if (day && !(day.first > 0)) day.first = now.getTime();
}
export function getDay(S, key) { return S.days[key] || { prayers: {}, amal: {}, note: "" }; }
export function ensureDay(S, key) {
  if (!S.days[key]) S.days[key] = { prayers: {}, amal: {}, note: "" };
  return S.days[key];
}

/** The status of a prayer on a day: what's logged, else "excused" on an excused day, else null. */
export function statusOf(day, p) { return day?.prayers?.[p] || (day?.excused ? "excused" : null); }
export function prayerStatus(S, key, p) { return statusOf(S.days[key], p); }

/** Add n to a make-up balance (prayer key or "Witr") and to today's "+n today" log. */
function qadaAdd(S, k, n, now) {
  const today = dkey(now);
  S.qada[k] = Math.max(0, (S.qada[k] || 0) + n);
  S.qada.addedLog[today] = (S.qada.addedLog[today] || 0) + n;
}

/**
 * Log a prayer status for a day (one of STATUSES, or null to clear).
 * - Missed adds one to make-ups; changing away from Missed (to anything, or clearing) removes it again.
 * - Made up / On time / In jamāʿah / Excused never touch make-ups.
 * - Hanafi: marking ʿIshāʾ missed also marks an unlogged Witr missed (owed); undone if ʿIshāʾ changes back.
 * Sunnah logs are kept as they are; reads filter them by status (a missed fard's chips don't count).
 * opts.auto: the app writes it on its own (not the user), so day.first isn't stamped (markLogged).
 * Returns the previous stored status.
 */
export function setPrayer(S, key, p, status, now = new Date(), { auto = false } = {}) {
  const day = ensureDay(S, key);
  const was = day.prayers[p] || null;
  if (was === "missed" && status !== "missed") qadaAdd(S, p, -1, now);
  if (status === "missed" && was !== "missed") qadaAdd(S, p, 1, now);
  if (status) {
    day.prayers[p] = status;
    (day.at ||= {})[p] = now.getTime();
    if (!auto) markLogged(day, now);
  } else {
    delete day.prayers[p];
    if (day.at) delete day.at[p];
  }
  if (p === "Isha") linkWitr(S, key, day, was, status, now);
  day.u = Date.now();
  return was;
}

// Witr follows ʿIshāʾ on its own (auto): only ʿIshāʾ's own setPrayer stamps day.first, if the user made it.
function linkWitr(S, key, day, was, status, now) {
  if (status === "missed" && was !== "missed" && !day.witr && witrInQada(madhhabOf(S))) {
    setWitr(S, key, "missed", now, { auto: true });
    day.witrAuto = true;
  } else if (was === "missed" && status !== "missed" && day.witrAuto) {
    setWitr(S, key, null, now, { auto: true });
  } else if (status === "excused" && day.witr === "missed") {
    setWitr(S, key, null, now, { auto: true });
  }
}

/**
 * Log Witr for a day: "done" | "madeup" | "missed" | null.
 * Missed adds one to make-ups (qada.Witr) only where Witr is owed (Hanafi: wājib); changing away removes it.
 * opts.auto: as setPrayer (day.first isn't stamped).
 */
export function setWitr(S, key, status, now = new Date(), { auto = false } = {}) {
  const day = ensureDay(S, key);
  const was = day.witr || null;
  if (was === "missed" && status !== "missed" && day.witrQ) { qadaAdd(S, "Witr", -1, now); delete day.witrQ; }
  if (status === "missed" && was !== "missed" && witrInQada(madhhabOf(S))) { qadaAdd(S, "Witr", 1, now); day.witrQ = true; }
  if (status) { day.witr = status; if (!auto) markLogged(day, now); } else delete day.witr;
  delete day.witrAuto;
  day.u = Date.now();
  return was;
}

/* ---------- sunnah ---------- */

/**
 * Visibility options from settings, for madhhab.sunnahFor. ramadanNight: the evening of `key` is a Ramadan night
 * (src/ramadan.js: from the evening before fast 1 to the evening before the last fast; never the night before Eid),
 * so Tarāwīḥ shows on ʿIshāʾ that day. Ramadan mode Off (settings.ramadan.mode) hides it.
 */
export function sunnahOpts(S, key) {
  const st = S.settings;
  const ramadanNight = !!key && ramadanOn(S) && !!ramadanInfo(key)?.night;
  return { date: key ? parseKey(key) : null, jumuah: st.jumuah !== false, ghayr: st.sunnahGhayr !== false, nafl: !!st.sunnahNafl, ramadanNight };
}

/* ---------- the fasts log (Ramadan, src/ramadan.js) ---------- */
export { FAST_REASONS };
/** Add n to the make-up fasts owed. Unlike qadaAdd it leaves qada.addedLog alone (the "+n today" prayer counter). */
function fastAdd(S, n) { S.qada.fasts = Math.max(0, (S.qada.fasts || 0) + n); }
/**
 * Log a Ramadan day's fast: "fasted" | "notFasting" (with a reason, FAST_REASONS) | null to clear.
 * Not fasting adds one make-up fast (every reason: illness, travel, hayḍ / nifās, and "other"); changing away from it
 * (to fasted, or clearing) removes it again, symmetrical like a Missed prayer. Only a Ramadan day accepts it
 * (ramadanInfo(key).day): returns false otherwise, else true. opts.auto: written by the app (excused mode), so
 * day.first isn't stamped and the day remembers it (day.fastAuto), to take it back when the excused day is undone.
 */
export function setFast(S, key, status, why = null, now = new Date(), { auto = false } = {}) {
  if (status && !FAST_STATUSES.includes(status)) return false;
  if (!ramadanInfo(key)?.day) return false;
  const day = ensureDay(S, key);
  const was = day.fast || null;
  if (was === "notFasting" && status !== "notFasting") fastAdd(S, -1);
  if (status === "notFasting" && was !== "notFasting") fastAdd(S, 1);
  if (status) {
    day.fast = status;
    if (status === "notFasting") day.fastWhy = FAST_REASONS.includes(why) ? why : "other"; else delete day.fastWhy;
    if (auto) day.fastAuto = true; else { delete day.fastAuto; markLogged(day, now); }
  } else { delete day.fast; delete day.fastWhy; delete day.fastAuto; }
  day.u = Date.now();
  return true;
}
/** The fast logged for a day: { status: "fasted" | "notFasting" | null, why }. */
export function fastOf(S, key) {
  const d = S.days[key];
  return { status: FAST_STATUSES.includes(d?.fast) ? d.fast : null, why: d?.fast === "notFasting" ? (FAST_REASONS.includes(d.fastWhy) ? d.fastWhy : "other") : null };
}

/**
 * Log (done=true) or unlog a sunnah chip. Refused (returns false) when the fard's status doesn't allow
 * chips: Missed / Excused, or Made up for anything but Fajr's "2 before". Unlogging is always allowed.
 */
export function setSunnah(S, key, id, done, now = new Date()) {
  const item = itemById(id, madhhabOf(S));
  if (!item) return false;
  const day = ensureDay(S, key);
  if (done) {
    if (!sunnahAllowed(item, item.prayer ? statusOf(day, item.prayer) : null, { excusedDay: !!day.excused })) return false;
    (day.sunnah ||= {})[id] = true;
    markLogged(day, now);
  } else if (day.sunnah) delete day.sunnah[id];
  day.u = Date.now();
  return true;
}

/** Whether a sunnah counts as done on a day (logged AND still allowed by its fard's status). */
export function sunnahDone(S, key, id) {
  const day = S.days[key];
  if (!day?.sunnah?.[id]) return false;
  const item = itemById(id, madhhabOf(S));
  return !!item && sunnahAllowed(item, item.prayer ? statusOf(day, item.prayer) : null, { excusedDay: !!day.excused });
}

/**
 * The chips to draw for one fard on a day (empty when its status allows none, e.g. Missed):
 * [{ id, prayer, when, rakahs, tier, label: "2 before", display: "solid"|"outline"|"hidden", tierName, done }]
 * Pass { all: true } to get the chips even when disallowed (each then has allowed: false).
 */
export function sunnahChips(S, key, prayer, { all = false } = {}) {
  const day = getDay(S, key), status = statusOf(day, prayer);
  const items = prayer === "day" ? (S.settings.sunnahNafl ? DAY_NAFL : []) : sunnahFor(madhhabOf(S), prayer, sunnahOpts(S, key));
  return items
    .map(x => {
      const allowed = sunnahAllowed(x, x.prayer ? status : null, { excusedDay: !!day.excused });
      const t = tierLabel(x.tier);
      return { ...x, label: chipLabel(x), display: t.display, tierName: t.name, allowed, done: allowed && !!day.sunnah?.[x.id] };
    })
    .filter(x => all || x.allowed);
}

/**
 * The Witr chip for a day (shown on ʿIshāʾ):
 * { status: "done"|"madeup"|"missed"|null, done, inQada, rakahs, chip, tag, line, row, tier, allowed }
 * Not allowed on an excused day.
 */
export function witrChip(S, key) {
  const day = getDay(S, key), m = madhhabOf(S), w = witrRule(m);
  const allowed = !day.excused && statusOf(day, "Isha") !== "excused";
  return { ...witrLabel(m), status: day.witr || null, done: day.witr === "done" || day.witr === "madeup", inQada: w.inQada, rakahs: w.rakahs, allowed };
}

/* ---------- excused days (hayd / nifas) ---------- */

/**
 * Flag one day as excused (or not). Turning it on clears Missed prayers and a missed Witr on that day
 * (their make-ups come off) so they read as excused; prayers already prayed stay as logged.
 * Turning it off only removes the flag: prayers explicitly marked "excused" stay excused.
 * A Ramadan day (ramadan.js) with no fast logged is marked not fasting (hayḍ / nifās) on its own, adding a make-up
 * fast: unlike prayers, fasts missed then are made up (spec §2.1). Unflagging takes that back (a day marked by
 * mistake), except with opts.keepFast: endExcused, when she becomes pure during the day and the day still needs a
 * make-up. A fast she logged herself is left as it is. Nothing of this shows outside the app.
 */
export function setExcusedDay(S, key, on, now = new Date(), { keepFast = false } = {}) {
  const day = ensureDay(S, key);
  if (on) {
    day.excused = true;
    for (const p of PRAYERS) if (day.prayers[p] === "missed") setPrayer(S, key, p, null, now);
    if (day.witr === "missed") setWitr(S, key, null, now);
    if (!day.fast && ramadanOn(S)) setFast(S, key, "notFasting", "hayd", now, { auto: true });
  } else {
    delete day.excused;
    if (day.fastAuto && !keepFast) setFast(S, key, null, null, now, { auto: true });
  }
  day.u = Date.now();
}

/** Flag (or unflag) every day from fromKey to toKey inclusive. Returns the number of days. */
export function setExcusedRange(S, fromKey, toKey, on, now = new Date()) {
  let n = 0;
  if (fromKey > toKey) [fromKey, toKey] = [toKey, fromKey];
  for (let d = parseKey(fromKey); dkey(d) <= toKey; d = addDays(d, 1)) { setExcusedDay(S, dkey(d), on, now); n++; }
  return n;
}

/** Start excused mode from a day (usually today). The flag then carries forward day by day (syncExcusedMode). */
export function startExcused(S, key, now = new Date()) {
  S.excusedMode = { since: key };
  setExcusedDay(S, key, true, now);
}

/**
 * Keep excused mode's days flagged up to today. Call on start-up and at midnight rollover.
 * Returns how many days were newly flagged.
 */
export function syncExcusedMode(S, todayKey) {
  if (!S.excusedMode?.since) return 0;
  let n = 0;
  for (let d = parseKey(S.excusedMode.since); dkey(d) <= todayKey; d = addDays(d, 1)) {
    const k = dkey(d);
    if (!S.days[k]?.excused) { setExcusedDay(S, k, true); n++; }
  }
  return n;
}

/**
 * End excused mode on `key` (usually today). That day is unflagged so the rest of its prayers are due again;
 * pass the prayers that had already started while excused (times.startedPrayers, minus any still open
 * you want her to pray) as `excusedPrayers`, and those unlogged ones are stored as "excused" explicitly.
 */
export function endExcused(S, key, { excusedPrayers = [] } = {}, now = new Date()) {
  S.excusedMode = null;
  const day = ensureDay(S, key);
  for (const p of excusedPrayers) if (!day.prayers[p]) setPrayer(S, key, p, "excused", now, { auto: true }); // not the user's log: no day.first
  setExcusedDay(S, key, false, now, { keepFast: true }); // a Ramadan day's fast stays a make-up (ramadan.js)
}

export const isExcusedDay = (S, key) => !!S.days[key]?.excused;

/**
 * Tick (or untick) "Remembrance at prayer time" for one prayer: wuḍūʾ and dhikr in the prayer place,
 * about the length of the prayer. Only allowed while that prayer's status is excused (statusOf) and, since
 * the store can't work out prayer times, while the caller's opts.allowed says its time has begun: a boolean,
 * or a function (key, p) => boolean (logging.canLog bound to S and now); left out, nothing extra is checked.
 * Unticking is always allowed. Returns false when refused.
 */
export function setRemember(S, key, p, on, now = new Date(), { allowed } = {}) {
  if (!PRAYERS.includes(p)) return false;
  if (on) {
    if (statusOf(S.days[key], p) !== "excused") return false;
    if (allowed === false || (typeof allowed === "function" && !allowed(key, p))) return false; // not begun yet
    const day = ensureDay(S, key);
    (day.remember ||= {})[p] = true;
    markLogged(day, now);
    day.u = Date.now();
    return true;
  }
  const day = S.days[key];
  if (day?.remember?.[p]) {
    delete day.remember[p];
    if (!Object.keys(day.remember).length) delete day.remember;
    day.u = Date.now();
  }
  return true;
}
/**
 * The readings kept in the day log (day.reads): the ones that count as one good deed each in Provisions
 * (points.READ_IDS) and durūd (a durūd tick or the forty durūd finished, which counts as the salawāt deed when that
 * deed isn't ticked too: points.countedReads).
 */
export const DAY_READS = ["hizb", "mulk", "kahf", "manzil", "yasinAm", "yasinPm", "waqiah", "dukhan", "durud"];
/**
 * Mark (or unmark) a reading with no good deed of its own (Hizb, al-Mulk, al-Kahf, the Manzil, Yā-Sīn, ...) or durūd
 * as done on day `key`. Read's ticks and the readers call it next to their own state, so Provisions keep counting it
 * after that state is pruned or trimmed (points.readsByDay). Not a user log of the day: day.first isn't stamped.
 */
export function setRead(S, key, id, on) {
  if (!DAY_READS.includes(id)) return false;
  if (on) {
    const day = ensureDay(S, key);
    if (day.reads?.[id]) return true;
    (day.reads ||= {})[id] = true;
    day.u = Date.now();
    return true;
  }
  const day = S.days[key];
  if (day?.reads?.[id]) {
    delete day.reads[id];
    if (!Object.keys(day.reads).length) delete day.reads;
    day.u = Date.now();
  }
  return true;
}

const isDayKey = k => /^\d{4}-\d{2}-\d{2}$/.test(k);
/**
 * The counted readings the readers' own dated state holds: { "YYYY-MM-DD": ["mulk", "hizb", ...] } (each id once a
 * day), from S.tools.read[day] (al-Mulk, al-Kahf and ad-Dukhān under their Friday, Yā-Sīn, al-Wāqiʿah, a durūd tick),
 * S.tools.manzil[day] (morning or evening), S.tools.durud[day].done (the forty durūd finished) and the Hizb weeks
 * (S.tools.hizb.weeks[saturday].read[m]: manzil m is the one due on the week's m-th day). The order of the ids is the
 * order points.readsByDay has always listed them in.
 */
export function toolReads(t) {
  const out = {};
  if (!isObj(t)) return out;
  const add = (k, id) => { if (!isDayKey(k)) return; const l = (out[k] ||= []); if (!l.includes(id)) l.push(id); };
  const read = isObj(t.read) ? t.read : {};
  for (const [k, r] of Object.entries(read)) for (const id of ["mulk", "kahf", "yasinAm", "yasinPm", "waqiah", "dukhan"]) if (r?.[id]) add(k, id);
  for (const [k, m] of Object.entries(isObj(t.manzil) ? t.manzil : {})) if (m?.morning || m?.evening) add(k, "manzil");
  for (const [k, r] of Object.entries(read)) if (r?.durud) add(k, "durud");
  for (const [k, d] of Object.entries(isObj(t.durud) ? t.durud : {})) if (d?.done) add(k, "durud");
  for (const [wk, w] of Object.entries(isObj(t.hizb?.weeks) ? t.hizb.weeks : {})) {
    if (!isDayKey(wk)) continue;
    for (const [m, at] of Object.entries(isObj(w?.read) ? w.read : {})) {
      const n = Number(m);
      if (at && n >= 1 && n <= 7) add(dkey(addDays(parseKey(wk), n - 1)), "hizb");
    }
  }
  return out;
}

/**
 * How many keys of its dated progress in S.tools each reader keeps: its own prune (views/tools, reading.js; the same in
 * every app version), and what a sync keeps (cloud-docs.trimTools). hizbWeeks counts weeks. clearedReads relies on no
 * copy ever keeping fewer.
 */
export const READER_KEEP = { adhkar: 40, afterSalah: 14, read: 40, manzil: 40, durud: 14, hizbWeeks: 30 };

/** The reading a done stamp's path counts for: { k: day, id, wk? } (toolReads' mapping), or null. */
const READ_STAMP_IDS = new Set(["mulk", "kahf", "yasinAm", "yasinPm", "waqiah", "dukhan", "durud"]);
function readOfPath(p) {
  const s = String(p).split("/");
  if (s.length === 3 && s[0] === "read" && READ_STAMP_IDS.has(s[2])) return { k: s[1], id: s[2] };
  if (s.length === 3 && s[0] === "manzil" && (s[2] === "morning" || s[2] === "evening")) return { k: s[1], id: "manzil" };
  if (s.length === 3 && s[0] === "durud" && s[2] === "done") return { k: s[1], id: "durud" };
  if (s.length === 5 && s[0] === "hizb" && s[1] === "weeks" && s[3] === "read" && isDayKey(s[2])) {
    const n = Number(s[4]);
    if (n >= 1 && n <= 7) return { k: dkey(addDays(parseKey(s[2]), n - 1)), id: "hizb", wk: s[2] };
  }
  return null;
}
/** How many of `sorted` (ascending) are greater than k. */
function newerThan(sorted, k) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] <= k) lo = mid + 1; else hi = mid; }
  return sorted.length - lo;
}
/**
 * The readings unticked since they were done: { day: Set(ids) } for each positive note in S.tools.cleared (an untick,
 * an Undo, a Restart: clearToolStamp / restoreTools) on a stamp path of that reading, when no stamp of it is left
 * (toolReads) AND the history still covers that day. "Covers": a reader's map can only have lost a key to a newest-N
 * prune or trim (READER_KEEP) if N newer keys were there, and from then on every copy of it holds at least N newer keys
 * (keys only get added at today, and a merge joins both copies' maps). So with fewer than N newer keys, nothing of
 * that day was ever cut and a missing stamp means it was cleared. With N or more, the note may be older than a stamp
 * that was cut (read again on another phone or the other path), so the day log is kept as it is: never a lost count.
 * Pure: the same tools give the same answer on every phone, whatever its clock.
 */
export function clearedReads(t, found = toolReads(t)) {
  const out = {};
  if (!isObj(t) || !isObj(t.cleared)) return out;
  const sorted = {};
  const keys = name => (sorted[name] ||= Object.keys(name === "hizb" ? (isObj(t.hizb?.weeks) ? t.hizb.weeks : {}) : (isObj(t[name]) ? t[name] : {})).sort());
  const covers = (name, k, n) => newerThan(keys(name), k) < n;
  for (const [p, v] of Object.entries(t.cleared)) {
    if (!(typeof v === "number" && v > 0)) continue;
    const r = readOfPath(p);
    if (!r || !isDayKey(r.k) || found[r.k]?.includes(r.id)) continue;
    const ok = r.id === "hizb" ? covers("hizb", r.wk, READER_KEEP.hizbWeeks)
      : r.id === "manzil" ? covers("manzil", r.k, READER_KEEP.manzil)
      : r.id === "durud" ? covers("read", r.k, READER_KEEP.read) && covers("durud", r.k, READER_KEEP.durud)
      : covers("read", r.k, READER_KEEP.read);
    if (ok) (out[r.k] ||= new Set()).add(r.id);
  }
  return out;
}
/** A day with these readings instead (day.reads dropped when empty) and its `u` one step on. */
function withReads(d, reads) {
  const x = { ...d, u: (Number(d.u) || 0) + 1 };
  if (Object.keys(reads).length) x.reads = reads; else delete x.reads;
  return x;
}
const readKeys = r => (isObj(r) ? Object.keys(r).filter(id => r[id]).sort().join() : "");

/**
 * Keep the day log's readings (day.reads) in step with the readers' own history, so that history can be cut to the
 * few days the readers use (cloud-docs.trimTools) without changing a count:
 * - every counted reading the history holds (toolReads) is copied in. Days after `today` are left until they come (a
 *   Hizb manzil read ahead counts from its own day, as hizb.js does); the trim never cuts the newest keys.
 * - a reading unticked since (clearedReads: a note, no stamp, a day the history still covers) is taken out. Read's
 *   ticks and the readers already do that themselves (markRead); this is for an app version that doesn't know
 *   day.reads.durud (its durūd untick leaves it).
 * Runs in normalize (load, a restored backup, a cloud copy taken in a merge) and in trimTools before it cuts anything
 * (after each cloud merge, where another phone's history comes in).
 *
 * Returns S itself when nothing changes (so a second run changes nothing). Otherwise a copy: S.days copied and each
 * changed day a new object (S's own day objects are never modified).
 *
 * Sync: a changed day's `u` goes up by exactly 1, not to now. Two phones changing the same day from the same copy get
 * the same day (same reads, same u), so they agree and nothing bounces. The +1 makes the changed copy win over the
 * same version of that day (from an older app version, which merges whole days by u, or a phone that hasn't run this
 * yet); a real edit on another phone has a far later `u` and still wins (mergeStates joins both copies' readings).
 * S.updatedAt isn't touched: this is not a user change, and a newer updatedAt would let this phone's settings override
 * a newer change made on another phone.
 */
export function backfillReads(S, { today } = {}) {
  if (!isObj(S)) return S;
  const found = toolReads(S.tools), gone = clearedReads(S.tools, found), src = isObj(S.days) ? S.days : {};
  let days = null;
  for (const k of new Set([...Object.keys(found), ...Object.keys(gone)])) {
    const d = src[k];
    if (d && !isObj(d)) continue;
    const have = isObj(d?.reads) ? d.reads : {};
    const add = today && k > today ? [] : (found[k] || []).filter(id => !have[id]);
    const del = [...(gone[k] || [])].filter(id => have[id]);
    if (!add.length && !del.length) continue;
    const reads = { ...have };
    for (const id of add) reads[id] = true;
    for (const id of del) delete reads[id];
    (days ||= { ...src })[k] = d ? withReads(d, reads) : { prayers: {}, amal: {}, note: "", reads, u: 1 };
  }
  return days ? { ...S, days } : S;
}

/**
 * Both copies' readings of a day (day.reads), without the ones unticked since (`gone`, clearedReads of the merged
 * tools). Like day.quran: a phone's reading is never lost because the other phone's later edit of that day wins.
 * Ids in DAY_READS order, then any others (a newer app version's) sorted, so every phone builds the same object.
 */
function joinReads(a, b, gone) {
  const ra = isObj(a) ? a : {}, rb = isObj(b) ? b : {};
  const extra = [...new Set([...Object.keys(ra), ...Object.keys(rb)])].filter(id => !DAY_READS.includes(id)).sort();
  const out = {};
  for (const id of [...DAY_READS, ...extra]) if (!gone?.has(id) && (ra[id] || rb[id])) out[id] = ra[id] || rb[id];
  return out;
}

/** Whether remembrance at prayer time counts for a prayer (ticked and the prayer is still excused). */
export const remembered = (day, p) => !!day?.remember?.[p] && statusOf(day, p) === "excused";

/**
 * The good deeds list for a day. On an excused day "Qurʾān recitation" becomes "Listen to Qurʾān"
 * (its own id "listen"), and "Duʿāʾ & istighfār" (id "dua") is added. Other days: S.amalList as is.
 * Items carry `swappedFrom: "quran"` / `excusedOnly: true` so Progress can show recitation as excused.
 */
export function amalForDay(S, key) {
  if (!S.days[key]?.excused) return S.amalList;
  const list = S.amalList.map(a => a.id === "quran"
    ? { ...a, id: "listen", name: DEED_NAME.listen, hint: DEED_HINT.listen, detail: "note", builtin: true, swappedFrom: "quran" }
    : a);
  if (!list.some(a => a.id === "dua")) list.push({ id: "dua", name: DEED_NAME.dua, hint: DEED_HINT.dua, detail: "none", builtin: true, excusedOnly: true });
  return list;
}

export function setAmal(S, key, id, done, detail = "", now = new Date()) {
  const day = ensureDay(S, key);
  if (done) { day.amal[id] = { done: true, detail }; markLogged(day, now); }
  else delete day.amal[id];
  day.u = Date.now();
}

/* ---------- make-ups (qada) ---------- */

export function monthLog(S, now = new Date()) {
  const k = ymKey(now);
  return S.qada.monthLog[k] || { prayers: 0, fasts: 0 };
}

/** Pray back one owed prayer (a prayer key, or "Witr"). Counts toward this month's goal. */
export function madeUpPrayer(S, p, now = new Date()) {
  if (!(S.qada[p] > 0)) return false;
  S.qada[p]--;
  logMadeUp(S, "prayers", now);
  return true;
}

export function madeUpFast(S, now = new Date()) {
  if (S.qada.fasts <= 0) return false;
  S.qada.fasts--;
  logMadeUp(S, "fasts", now);
  return true;
}

/** Count one completed make-up in qada.monthLog (per month, unchanged) and qada.dayLog (per day, for provisions). */
function logMadeUp(S, field, now) {
  const k = ymKey(now);
  const m = S.qada.monthLog[k] || (S.qada.monthLog[k] = { prayers: 0, fasts: 0 });
  m[field]++;
  const dl = S.qada.dayLog || (S.qada.dayLog = {});
  const d = dl[dkey(now)] || (dl[dkey(now)] = { prayers: 0, fasts: 0 });
  d[field] = (d[field] || 0) + 1;
}

/** The make-up rows to show: the five prayers, plus Witr where it is owed (Hanafi). */
export function qadaKeys(S) { return witrInQada(madhhabOf(S)) ? [...PRAYERS, "Witr"] : PRAYERS.slice(); }
/** Total prayers owed (Witr included only where it is owed). */
export function qadaOwed(S) { return qadaKeys(S).reduce((s, p) => s + (S.qada[p] || 0), 0); }
/** Fard owed and Witr owed separately: { fard, witr }. */
export function qadaSplit(S) { return { fard: PRAYERS.reduce((s, p) => s + (S.qada[p] || 0), 0), witr: witrInQada(madhhabOf(S)) ? S.qada.Witr || 0 : 0 }; }
export function addedToday(S, now = new Date()) { return Math.max(0, S.qada.addedLog[dkey(now)] || 0); }

/** Most recent detail recorded for an amal, searching back from `beforeKey` (exclusive when strict). */
export function lastDetail(S, id, beforeKey, strict = true) {
  const keys = Object.keys(S.days).sort().reverse();
  for (const k of keys) {
    if (beforeKey && (strict ? k >= beforeKey : k > beforeKey)) continue;
    const a = S.days[k].amal?.[id];
    if (a?.done && a.detail) return { key: k, detail: a.detail };
  }
  return null;
}

/* ---------- cloud merge ---------- */
/**
 * Combine this phone's state with the cloud copy. Each day keeps whichever side edited it last
 * (day.u), except that day.first keeps the earlier stamp of the two, day.quran and day.reads join both copies, day.tb by its own stamp (src/tasbih.js mergeTb), day.g (goal numbers) by its own (src/goals-data.js mergeDayG), personal goals one by one (mergeGoals) (reads:
 * minus the ones unticked since, clearedReads) and settings.provisions.best the higher; tool progress (S.tools) is combined by mergeTools; everything else (profile, settings incl.
 * features, amal list, qada, excusedMode) comes from the side saved last. A side that hasn't finished
 * onboarding never overrides one that has.
 */
export function mergeStates(local, remote) {
  if (!remote) return local;
  return keepDeviceLocation(keepNewestConsent(mergeCore(local, remote), local, remote), local);
}
/**
 * A location from "Use my current location" (source "gps") belongs to the phone that read it: two signed-in
 * phones in different places must not keep flipping each other's prayer times (travel.js updates it per
 * phone). So this phone keeps its own GPS location whatever the cloud copy says, and never takes another
 * phone's GPS fix over the location it already has. A searched city (source "city") still syncs as before,
 * and a phone with no location yet takes the cloud copy's (travel updates correct it later).
 */
function keepDeviceLocation(out, local) {
  if (out === local || !local.profile?.onboarded) return out;
  const mine = local.settings?.location, theirs = out.settings?.location;
  const hasMine = !!mine && typeof mine.lat === "number";
  const keep = hasMine && (mine.source === "gps" || theirs?.source === "gps");
  if (!keep || JSON.stringify(mine) === JSON.stringify(theirs)) return out;
  return { ...out, settings: { ...out.settings, location: { ...mine } } };
}
/** Consent records never go backwards: an older phone or an older cloud copy can't remove or downgrade them. */
function keepNewestConsent(out, local, remote) {
  for (const k of ["consent", "dataConsent"]) {
    const scope = k === "dataConsent" ? DATA_CONSENT_SCOPE : "";
    const best = newerConsent(newerConsent(local.profile?.[k], remote.profile?.[k], scope), out.profile?.[k], scope);
    if (!best || JSON.stringify(best) === JSON.stringify(out.profile?.[k])) continue;
    if (out === local) out = { ...local, profile: { ...local.profile } };
    out.profile = { ...out.profile, [k]: JSON.parse(JSON.stringify(best)) };
  }
  return out;
}
function mergeCore(local, remote) {
  if (!local.profile.onboarded && remote.profile?.onboarded) return normalize(remote);
  if (local.profile.onboarded && !remote.profile?.onboarded) return local;
  const newer = (remote.updatedAt || 0) > (local.updatedAt || 0) ? normalize(remote) : local;
  const out = JSON.parse(JSON.stringify(newer));
  const tools = mergeTools(newer === local ? local.tools : remote.tools, newer === local ? remote.tools : local.tools);
  const gone = clearedReads(tools); // readings unticked since, from the merged tools' notes
  out.days = {};
  for (const k of new Set([...Object.keys(local.days), ...Object.keys(remote.days || {})])) {
    const a = local.days[k], b = remote.days?.[k];
    let d = !a ? b : !b ? a : (b.u || 0) > (a.u || 0) ? b : (a.u || 0) > (b.u || 0) ? a : newer === local ? a : b;
    // day.first: the earliest stamp from either copy wins, whichever side's edit is kept
    const first = [a?.first, b?.first].filter(x => x > 0).sort((x, y) => x - y)[0];
    if (first && d.first !== first) d = { ...d, first };
    // day.quran (the Qurʾān goal's reading): both copies' pages, each phone's minutes and the "I read…" entries stay,
    // also when only one copy has it (the other side's newer edit of the day, e.g. a prayer log, must not drop it)
    if ((a?.quran || b?.quran) && a !== b) d = { ...d, quran: a?.quran && b?.quran ? mergeQuranDay(a.quran, b.quran) : JSON.parse(JSON.stringify(a?.quran || b?.quran)) };
    // day.reads (the readings Provisions count; the readers' own history behind them is trimmed): both copies' readings,
    // minus the ones unticked since (clearedReads). When that changes the day kept, its u goes one step on, so an older
    // app version (whole days by u) takes it too; the same inputs give the same day on every phone.
    if (isObj(d) && (a?.reads || b?.reads || gone[k])) {
      const r = joinReads(a?.reads, b?.reads, gone[k]);
      if (readKeys(r) !== readKeys(d.reads)) d = withReads(d, r);
    }
    // day.tb (tasbīḥ counts, src/tasbih.js): joined by their own stamp (tbu), so the other phone's later edit of the day
    // never drops a count and an Undo isn't undone by the cloud's older count; a changed day's u goes one step on (as reads)
    if (isObj(d) && (a?.tb || b?.tb) && a !== b) {
      const m = mergeTb(a, b);
      if (tbChanged(d, m)) {
        // day.tba (the amounts the day was said at) goes with the counts: the later tbu's copy (mergeTb)
        const { tba: _drop, ...rest } = d;
        d = { ...rest, tb: m.tb, tbu: m.tbu, ...(m.tba ? { tba: m.tba } : {}), u: (Number(d.u) || 0) + 1 };
      }
    }
    // day.g (numbers entered by hand for personal goals, src/goals-data.js): joined by their own stamp (gu), like day.tb
    if (isObj(d) && (a?.g || b?.g) && a !== b) {
      const m = mergeDayG(a, b);
      if (dayGChanged(d, m)) d = { ...d, g: m.g, gu: m.gu, u: (Number(d.u) || 0) + 1 };
    }
    out.days[k] = d;
  }
  // Personal goals (src/goals-data.js): each goal by its own u, so a change on one phone never undoes another's
  const goals = mergeGoals(local.goals, remote.goals);
  if (goals) out.goals = goals;
  // Levels never go down: keep the higher best level shown on either phone
  const bestOf = x => x?.settings?.provisions?.best || 1;
  if (out.settings?.provisions) out.settings.provisions.best = Math.max(bestOf(local), bestOf(remote), out.settings.provisions.best || 1);
  out.createdKey = [local.createdKey, remote.createdKey].filter(Boolean).sort()[0];
  out.updatedAt = Math.max(local.updatedAt || 0, remote.updatedAt || 0);
  if (tools) out.tools = tools;
  return out;
}

const isObj = v => v && typeof v === "object" && !Array.isArray(v);

/**
 * Two copies of a day's Qurʾān reading (day.quran, src/quran-goal.js), joined: the pages read in the reader (both
 * lists), each phone's active seconds (the higher count per phone: a phone only ever adds to its own), and the
 * "I read…" entries by id (the later edit wins; a removed entry, { id, del }, stays removed).
 */
export function mergeQuranDay(a, b) {
  if (!isObj(a)) return isObj(b) ? JSON.parse(JSON.stringify(b)) : b;
  if (!isObj(b)) return JSON.parse(JSON.stringify(a));
  const out = {};
  const pages = [...new Set([...(a.pages || []), ...(b.pages || [])])];
  if (pages.length) out.pages = pages;
  const sec = {};
  for (const src of [a.sec, b.sec]) if (isObj(src)) for (const [dev, v] of Object.entries(src)) if (Number.isFinite(v)) sec[dev] = Math.max(sec[dev] || 0, v);
  if (Object.keys(sec).length) out.sec = sec;
  const byId = new Map();
  for (const m of [...(a.manual || []), ...(b.manual || [])]) {
    if (!m?.id) continue;
    const cur = byId.get(m.id);
    if (cur?.del) continue;
    if (!cur || m.del || (m.e || 0) > (cur.e || 0)) byId.set(m.id, { ...m });
  }
  if (byId.size) out.manual = [...byId.values()].sort((x, y) => (x.at || x.del || 0) - (y.at || y.del || 0));
  return out;
}

/* ---------- cleared tool stamps (sync tombstones) ----------
 * The readers keep "done" as a time stamp in S.tools: adhkar[day][set].done, manzil[day][slot], read[day][id],
 * hizb.weeks[week].read[m], durud[day].done, afterSalah[day][prayer].done. mergeTools joins both copies' maps, so a
 * stamp that was simply deleted on this phone came straight back from the cloud copy on the next sync (an untick, or
 * the Undo of a tick, that "comes back as done" a few seconds later).
 * So removing a stamp leaves a note: S.tools.cleared["adhkar/2026-11-18/evening/done"] = when it was cleared (ms).
 * The merge drops a stamp that is not newer than its note; ticking again later writes a newer stamp, which stays.
 * A negative note (-ms) says the clear was undone at ms (Undo right after an untick): of two notes for the same
 * stamp, the later one wins. Notes are kept for CLEARED_MS.
 */
export const CLEARED_MS = 60 * 86400e3;
const atPath = (obj, keys) => keys.reduce((o, k) => (isObj(o) ? o[k] : undefined), obj);

/** Both copies' notes, the later one per stamp, without the expired ones. */
function joinNotes(a, b, now = Date.now()) {
  const out = {};
  for (const src of [a, b]) {
    if (!isObj(src)) continue;
    for (const [p, v] of Object.entries(src)) {
      if (!Number.isFinite(v) || v === 0 || now - Math.abs(v) > CLEARED_MS) continue;
      if (!(p in out) || Math.abs(v) > Math.abs(out[p])) out[p] = v;
    }
  }
  return out;
}

/** Drop every stamp in tools `t` that a (positive) note says was cleared after it was set. */
/** A done stamp is a time in ms; counters (khatms, page numbers, adhkār counts) are small numbers and never stamps. */
const isStamp = v => typeof v === "number" && v > 1e12;
function applyNotes(t, notes) {
  for (const [p, at] of Object.entries(notes)) {
    if (!(at > 0)) continue;
    const keys = p.split("/"), last = keys.pop(), parent = atPath(t, keys);
    if (isObj(parent) && isStamp(parent[last]) && parent[last] <= at) delete parent[last];
  }
}

/**
 * Remove a reader's done stamp (path into S.tools, "/"-separated, e.g. "manzil/2026-11-18/evening") and note when,
 * so the cloud copy can't bring it back. Returns the stamp that was there (or undefined). Caller saves.
 */
export function clearToolStamp(S, path, now = Date.now()) {
  const t = (S.tools ||= {}), keys = path.split("/"), last = keys.pop(), parent = atPath(t, keys);
  const had = isObj(parent) ? parent[last] : undefined;
  if (isObj(parent)) delete parent[last];
  const notes = joinNotes(t.cleared, null, now);
  notes[path] = Math.max(now, typeof had === "number" ? had : 0, notes[path] > 0 ? notes[path] : 0);
  t.cleared = notes;
  return had;
}

/**
 * A done stamp at `path` was just set again (a tick after an untick): turn its note into "set again" (negative,
 * later than the clear), so the merge keeps the new stamp whichever clock wrote it. Caller saves.
 */
export function noteToolSet(S, path, now = Date.now()) {
  const n = S.tools?.cleared?.[path];
  if (n > 0) S.tools.cleared[path] = -Math.max(now, n + 1);
}

/** The numeric leaves of a tools tree (the done stamps among them), by path. Arrays and the notes are left out. */
function stampLeaves(t, prefix = "", out = new Map()) {
  if (!isObj(t)) return out;
  for (const [k, v] of Object.entries(t)) {
    if (!prefix && (k === "cleared" || k === "prefs")) continue;
    const p = prefix ? `${prefix}/${k}` : k;
    if (isStamp(v)) out.set(p, v); // done stamps only: an Undo that drops a counter must not tombstone it
    else if (isObj(v)) stampLeaves(v, p, out);
  }
  return out;
}

/**
 * Put S.tools back to an earlier copy (an Undo), noting what that removes (cleared now) and what it puts back over
 * a clear (the clear undone), so the next sync keeps exactly the restored state. Caller saves.
 */
export function restoreTools(S, snap, now = Date.now()) {
  const cur = isObj(S.tools) ? S.tools : {}, next = isObj(snap) ? JSON.parse(JSON.stringify(snap)) : {};
  const notes = joinNotes(cur.cleared, next.cleared, now);
  const before = stampLeaves(cur), after = stampLeaves(next);
  for (const [p, v] of before) if (!after.has(p)) notes[p] = Math.max(now, v);
  for (const [p] of after) if (!before.has(p) && notes[p] > 0) notes[p] = -Math.max(now, notes[p] + 1);
  if (Object.keys(notes).length) next.cleared = notes; else delete next.cleared;
  S.tools = next;
}

/**
 * Tool progress (S.tools: adhkar counts, durūd read, Hizb weeks, Qurʾān position and pages read) from both
 * phones. Maps keyed by day or week are combined, so reading on one phone never erases reading on the other;
 * for the same field the side saved last wins, except "read" lists (pages, durūd) which are joined and the
 * Hizb khatm count, which keeps the higher number. A done stamp cleared on either phone stays cleared unless it was
 * set again after the clear (S.tools.cleared, clearToolStamp).
 */
export function mergeTools(newer, older) {
  if (!isObj(older)) return isObj(newer) ? JSON.parse(JSON.stringify(newer)) : newer;
  if (!isObj(newer)) return JSON.parse(JSON.stringify(older));
  const out = deepTools(newer, older);
  const notes = joinNotes(newer.cleared, older.cleared);
  if (Object.keys(notes).length) { out.cleared = notes; applyNotes(out, notes); } else delete out.cleared;
  return out;
}
function deepTools(newer, older) {
  const deep = (a, b, key, parent) => {
    if (a === undefined) return JSON.parse(JSON.stringify(b));
    if (b === undefined) return JSON.parse(JSON.stringify(a));
    if ((key === "read" || parent === "read") && Array.isArray(a) && Array.isArray(b)) return [...new Set([...a, ...b])];
    if (key === "khatms" && typeof a === "number" && typeof b === "number") return Math.max(a, b);
    if (isObj(a) && isObj(b)) {
      const o = {};
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) o[k] = deep(a[k], b[k], k, key);
      return o;
    }
    return JSON.parse(JSON.stringify(a));
  };
  return deep(newer, older, "", "");
}

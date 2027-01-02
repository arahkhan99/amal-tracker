import { PRAYERS, dkey, ymKey, roundCoord, parseKey, addDays } from "./util.js";
import { DEED_NAME, DEED_HINT } from "./strings.js";
import { DEFAULT_MADHHAB, MADHHABS, asrMethod, madhhabOf, witrInQada, sunnahFor, sunnahAllowed, itemById, chipLabel, tierLabel, witrLabel, witrRule, DAY_NAFL } from "./rules/madhhab.js";
import { defaultFeatures, normalizeFeatures } from "./features.js";
import { mergeTb } from "./tasbih.js";
import { normalizeGoals, mergeGoals, mergeDayG } from "./goals-data.js";
import { ramadanInfo, ramadanOn, previewOn, FAST_STATUSES, FAST_REASONS } from "./ramadan.js";
import { adjustOf } from "./times.js";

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
  // Adjust times (times.js adjustOf): whole minutes in range, no zeros; nothing adjusted, no key
  const adj = adjustOf(out.settings);
  if (Object.keys(adj).length) out.settings.timeAdjust = adj; else delete out.settings.timeAdjust;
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

/** Where load() keeps a saved state it could not read, before the fresh state replaces it (one copy, the latest). */
export const BROKEN_PREFIX = "zad-broken-";
export function load(storage = globalThis.localStorage, now = new Date()) {
  let raw = null;
  try {
    raw = storage?.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (!isObj(s)) throw new Error("not a state");
      moveCrashChoice(s, storage);
      return normalize(s, now); // normalize fills day.reads (backfillReads)
    }
  } catch (e) { keepBroken(storage, raw, now); }
  return defaultState();
}
/** Keep a copy of a saved state that couldn't be read (zad-broken-<time>), so it can still be recovered by hand: the
 *  next save overwrites the original. Older copies are dropped first (they may be what fills the storage). */
function keepBroken(storage, raw, now) {
  if (!raw || !storage) return;
  try {
    for (let i = (storage.length || 0) - 1; i >= 0; i--) { const k = storage.key?.(i); if (k && k.startsWith(BROKEN_PREFIX)) storage.removeItem(k); }
    storage.setItem(BROKEN_PREFIX + (+now || Date.now()), raw);
  } catch (e) { /* no room: nothing more can be done here */ }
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

/**
 * Save the state. Returns true when it was written, false when the phone refused it (storage full or blocked): the
 * caller (app.js) then shows a warning until a save works again (saveStatus). Nothing is lost from memory; the next
 * save tries again.
 */
export function save(S, storage = globalThis.localStorage) {
  if (soon.timer) { clearTimeout(soon.timer); soon.timer = 0; } // this save covers a pending saveSoon
  if (!storage) return false;
  let ok = true;
  try { storage.setItem(KEY, JSON.stringify(S)); saveStatus.failed = 0; }
  catch (e) { ok = false; saveStatus.failed = Date.now(); saveStatus.error = String(e?.name || e?.message || e); }
  try { saveStatus.listener?.(ok); } catch (e) { /* the warning's own problem */ }
  return ok;
}
/** The last save's outcome: failed = when it failed (ms), 0 while saves work; listener(ok) after every save (app.js
 *  shows a warning while saves fail). */
export const saveStatus = { failed: 0, error: "", listener: null };
/**
 * Save soon instead of now (tasbīh taps, reader position: review finding 7): at most one full save every SAVE_EVERY ms.
 * app.js calls flushSave when the app goes to the background or closes; any save() in between covers it.
 */
export const SAVE_EVERY = 500;
const soon = { timer: 0, S: null, storage: undefined };
export function saveSoon(S, storage = globalThis.localStorage) {
  soon.S = S; soon.storage = storage;
  if (!soon.timer) soon.timer = setTimeout(() => { soon.timer = 0; save(soon.S, soon.storage); }, SAVE_EVERY);
}
/** Write a pending saveSoon now (hide, close). True if there was one. */
export function flushSave() {
  if (!soon.timer) return false;
  save(soon.S, soon.storage);
  return true;
}

/* ---------- edit stamps ----------
 * Every merge stamp (S.updatedAt, day.u, day.at[...], day.tbu / tbs, day.gu / gs, goal u) goes through nextStamp: the later of the
 * clock and one past the stamp it replaces. So after a clock that was ahead is put right, a new edit still comes out
 * later than the one it replaces (it used to lose to it in the cloud merge, review finding 3). */
export const nextStamp = (prev, now = Date.now()) => Math.max(Number(now) || 0, (Math.abs(Number(prev)) || 0) + 1);
/** Move a day's edit stamp on (day.u). Returns the day. */
export function touchDay(day, now = Date.now()) { if (day) day.u = nextStamp(day.u, now); return day; }
/**
 * Stamp one field of a day for the cloud merge (mergeDay), after its value was set or removed. The stamp says when
 * (ms); a cleared field keeps minus that time as a tombstone in day.at, so the other phone's older copy can't bring it
 * back. Keys and where the stamp lives (kept small: the year documents carry every day):
 *   "Fajr" ... "Isha"  day.at[p] (also "made up at")      "Witr" day.at.Witr      "x" (excused day) day.at.x
 *   "n" (note) day.at.n                                    "s:<sunnah id>" the value itself: day.sunnah[id] = ms
 *   "r:<prayer>" the value itself: day.remember[p] = ms    "a:<deed id>" day.amal[id].t
 *   "v:fast" a Ramadan day's fast (fast, fastWhy, fastAuto) day.at["v:fast"]      "v:fitr" Sadaqat al-Fitr day.at["v:fitr"]
 * (a cleared sunnah chip, remembrance or deed: day.at["s:<id>"] / ["r:<p>"] / ["a:<id>"] = -ms). Older app versions
 * read those values by truthiness (true or a time) and never see the stamps. The day's own values ("v:") have a
 * prefix because a version from before them reads a key without one as a prayer's; one with a prefix it doesn't know it
 * leaves alone (the copy edited last keeps it). `after`: a stamp the new one must pass
 * (restoreDay). Also moves day.u on. Returns the day.
 */
/** A field's stamp as stored (see markKey): pass it as markKey's `after` when the value is changed first. */
export function stampOf(day, k) { const f = isObj(day) ? fieldOf(k) : null; return f ? rawStamp(day, f[0], f[1], k) : undefined; }
export function markKey(day, k, present, now = Date.now(), after = 0) {
  if (!day) return day;
  const f = fieldOf(k);
  if (!f) return day;
  const at = isObj(day.at) ? day.at : (day.at = {});
  const s = nextStamp(Math.max(Math.abs(num(rawStamp(day, f[0], f[1], k))), Math.abs(num(after))), now);
  const g = f[0];
  if (g === "s" || g === "r") {
    const map = g === "s" ? "sunnah" : "remember";
    if (present) { (day[map] = isObj(day[map]) ? day[map] : {})[f[1]] = s; delete at[k]; }
    else at[k] = -s;
  } else if (g === "a") {
    if (present && isObj(day.amal?.[f[1]])) { day.amal[f[1]].t = s; delete at[k]; }
    else if (!present) at[k] = -s;
  } else at[k] = present ? s : -s;
  if (!Object.keys(at).length) delete day.at;
  day.u = nextStamp(day.u, now);
  return day;
}
/** Set a day's note (stamped for the merge). Caller commits. */
export function setNote(S, key, text, now = Date.now()) {
  const day = ensureDay(S, key);
  day.note = String(text ?? "");
  return markKey(day, "n", true, now);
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
 *   amal: { quran: { done, detail, t? } }, note: "",   // t: when it was ticked (the merge stamp, markKey)
 *   at?: { Fajr: ms }                  // when each status was logged ("made up at 7:40 AM"), and each field's merge
 *                                      // stamp (markKey): Witr, x (excused), n (note); minus = cleared then (a
 *                                      // tombstone), also "s:<id>" / "a:<id>" / "r:<prayer>" for a cleared chip / deed
 *   sunnah?: { "fajr-b2": ms, ... }    // sunnah chips logged, keyed by madhhab item id; the value is when (true from
 *                                      // older versions): read it by truthiness
 *   witr?: "done"|"madeup"|"missed"    // Witr, tracked for every madhhab
 *   witrQ?: true                       // the missed Witr was added to make-ups (Hanafi at the time)
 *   witrAuto?: true                    // Witr was marked missed automatically because ʿIshāʾ was missed
 *   excused?: true                     // excused day (hayd / nifas): unlogged prayers count as excused
 *   remember?: { Fajr: ms, ... }       // remembrance at prayer time, only on excused prayers (setRemember); value: when
 *   reads?: { hizb: true, mulk: true, kahf: true, manzil: true, yasinAm: true, yasinPm: true, durud: true } // readings done in Read and the readers (setRead, backfillReads; points.readsByDay)
 *   quran?: { pages: ["indopak15:12"], sec: { [phone]: s }, manual: [{ id, unit, n, at, e } | { id, del }] } // Qurʾān goal reading (src/quran-goal.js, mergeQuranDay)
 *   tb?: { "fatimah.subhan": 33, ... }, tbu?: ms  // tasbīh counts of the day by unit, and when they changed (src/tasbih.js, mergeTb)
 *   tbs?: { "fatimah.subhan": [ms, 33] }  // each unit's own stamp, with the count it stamped (src/tasbih.js)
 *   tba?: { "three.durud": 300, "c-k3f9": 33, ... } // the tasbīh amounts that day was said at (src/tasbih.js), merged with tb
 *   g?: { [goalId]: n }, gu?: ms       // personal goals' numbers entered by hand, and when they changed (src/goals-data.js, mergeDayG)
 *   gs?: { [goalId]: [ms, n] }         // each goal's own stamp, with the number it stamped (src/goals-data.js)
 *   fast?, fastWhy?, fastAuto?, fitr?  // a Ramadan day's fast and Sadaqat al-Fitr (src/ramadan.js; setFast, setFitr)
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
  // day.at[p]: when it was logged (shown as "made up at"), and the prayer's own stamp for the merge; minus when cleared
  if (status) {
    day.prayers[p] = status;
    if (!auto) markLogged(day, now);
  } else delete day.prayers[p];
  markKey(day, p, !!status, now.getTime());
  if (p === "Isha") linkWitr(S, key, day, was, status, now);
  touchDay(day);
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
  markKey(day, "Witr", !!status, now.getTime());
  touchDay(day);
  return was;
}

/* ---------- sunnah ---------- */

/**
 * Visibility options from settings, for madhhab.sunnahFor. ramadanNight: the evening of `key` is a Ramadan night
 * (src/ramadan.js: from the evening before fast 1 to the evening before the last fast; never the night before Eid),
 * so Tarāwīh shows on ʿIshāʾ that day. Ramadan mode Off (settings.ramadan.mode) hides it.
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
 * Not fasting adds one make-up fast (every reason: illness, travel, hayd / nifās, and "other"); changing away from it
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
  markKey(day, "v:fast", !!status, now.getTime()); // its own stamp, so another phone's later edit of the day keeps it
  touchDay(day);
  return true;
}
/** Sadaqat al-Fitr given (or not) on day `key` (day.fitr), stamped for the merge. A user log (day.first). Caller commits. */
export function setFitr(S, key, on, now = new Date()) {
  const day = ensureDay(S, key);
  if (on) { day.fitr = true; markLogged(day, now); } else delete day.fitr;
  markKey(day, "v:fitr", !!on, now.getTime());
  touchDay(day);
  return day;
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
  const day = ensureDay(S, key), prev = stampOf(day, "s:" + id);
  if (done) {
    if (!sunnahAllowed(item, item.prayer ? statusOf(day, item.prayer) : null, { excusedDay: !!day.excused })) return false;
    (day.sunnah ||= {})[id] = true;
    markLogged(day, now);
  } else if (day.sunnah) delete day.sunnah[id];
  markKey(day, "s:" + id, !!done, now.getTime(), prev);
  touchDay(day);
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
 * A Ramadan day (ramadan.js) with no fast logged is marked not fasting (hayd / nifās) on its own, adding a make-up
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
    // not in the hidden Ramadan preview: its Ramadan days are pretend, and a make-up fast would be real (and sync)
    if (!day.fast && ramadanOn(S) && !previewOn()) setFast(S, key, "notFasting", "hayd", now, { auto: true });
  } else {
    delete day.excused;
    if (day.fastAuto && !keepFast) setFast(S, key, null, null, now, { auto: true });
  }
  markKey(day, "x", !!on, now.getTime());
  touchDay(day);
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
 * Tick (or untick) "Remembrance at prayer time" for one prayer: wudūʾ and dhikr in the prayer place,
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
    const day = ensureDay(S, key), prev = stampOf(day, "r:" + p);
    (day.remember ||= {})[p] = true;
    markLogged(day, now);
    markKey(day, "r:" + p, true, now.getTime(), prev);
    touchDay(day);
    return true;
  }
  const day = S.days[key];
  if (day?.remember?.[p]) {
    const prev = stampOf(day, "r:" + p);
    delete day.remember[p];
    if (!Object.keys(day.remember).length) delete day.remember;
    markKey(day, "r:" + p, false, now.getTime(), prev);
    touchDay(day);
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
    touchDay(day);
    return true;
  }
  const day = S.days[key];
  if (day?.reads?.[id]) {
    delete day.reads[id];
    if (!Object.keys(day.reads).length) delete day.reads;
    touchDay(day);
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
  const day = ensureDay(S, key), prev = stampOf(day, "a:" + id);
  if (done) { day.amal[id] = { done: true, detail }; markLogged(day, now); }
  else delete day.amal[id];
  markKey(day, "a:" + id, !!done, now.getTime(), prev);
  touchDay(day);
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

/* ---------- cloud merge ----------
 * Two phones signed in to the same account must never undo each other's work (review of 1 Jan 2027, finding 2). So the
 * merge goes field by field instead of taking whole copies:
 *
 * DAYS (mergeDay), each field by its own stamp in day.at (markKey): a prayer by at[p] (when it was logged; minus when
 *   it was cleared, a tombstone), Witr (with witrQ / witrAuto) by at.Witr, the excused flag by at.x, the note by at.n,
 *   each sunnah chip by at["s:<id>"], each good deed by at["a:<id>"], each remembrance by at["r:<prayer>"], a Ramadan
 *   day's fast (fast, fastWhy, fastAuto) by at["v:fast"], Sadaqat al-Fitr by at["v:fitr"]. So a prayer
 *   logged on one phone and another prayer, a deed or a note on the other, on the same day, all stay. day.first keeps the
 *   earlier stamp, day.quran and day.reads join both copies (reads minus the ones unticked since, clearedReads), day.tb
 *   unit by unit (day.tbs, else tbu; src/tasbih.js mergeTb: the later phone's count of the same unit wins, by design;
 *   day.tba with the later tbu), day.g goal by goal (day.gs, else gu; src/goals-data.js mergeDayG).
 *   Fields this version doesn't know come from the copy edited last (day.u).
 *   Older app versions don't stamp: a field neither copy stamped is taken from the copy edited last (day.u), exactly as
 *   before; a field whose value disagrees with its stamp was changed by such a version after the stamp, so it counts as
 *   changed at that copy's day.u. A field one copy stamped and the other simply lacks is kept (never a loss; at worst an
 *   untick made on an older version comes back once). A merged day that differs from both copies gets u = the later
 *   u + 1, so an older version (whole days by u) takes it over both.
 *
 * EVERYTHING ELSE (profile, settings, the deeds list, make-ups, excused mode, ...) is merged three ways against `base`,
 *   what the cloud held at this phone's last sync (syncBase, kept by cloud.js with what it last saw): a field changed on
 *   one side only is taken from that side; changed on both, from the side saved last (S.updatedAt). settings.features,
 *   settings.tasbih, settings.provisions, settings.ramadan and settings.timeAdjust go key by key, the deeds list (S.amalList) and the custom tasbīhāt
 *   (settings.tasbih.custom) item by item by id, so adding, renaming or removing one on each phone all stay.
 *   Make-up balances: base + both phones' changes. A prayer marked missed adds to its balance on the phone that marked
 *   it, so the balance is corrected by the merged days' missed prayers (missCounts): a Fajr marked missed on both
 *   phones counts once, and a missed one changed to prayed on the other phone comes off again. The make-up fasts the
 *   same way, by the Ramadan days logged not fasting (from a base that counted them: miss.fasts). The make-up logs (month,
 *   day, added) add both phones' changes for the days the base covers, else keep the higher number.
 *   Without a base (first sync of this account on this phone, or after the record was lost): `prefer` ("local" |
 *   "remote", see firstSyncChoice; else the side saved last) wins each field that differs, lists join by id, the logs
 *   keep the higher number.
 * Tool progress (S.tools) is combined by mergeTools, goals one by one (mergeGoals), the best level the higher. A side that
 * hasn't finished onboarding never overrides one that has.
 *
 * opts: { base, prefer, remoteMiss (missCounts of the cloud's days when they weren't read: remote.days is then empty),
 *   remoteMain: false when the cloud copy has no state of its own (too big to save: this phone's stood in) }.
 */
export function mergeStates(local, remote, opts = {}) {
  if (!remote) return local;
  return keepDeviceLocation(keepNewestConsent(mergeCore(local, remote, opts || {}), local, remote), local);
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

/* ----- helpers: canonical comparison, three-way values ----- */
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
function canonStr(v) {
  if (Array.isArray(v)) return "[" + v.map(canonStr).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + canonStr(v[k])).join(",") + "}";
  return v === undefined ? "u" : JSON.stringify(v);
}
/** Deep equality, object key order ignored (what canonStr compares, without building strings). */
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  let n = 0;
  for (const k in a) {
    if (a[k] === undefined) continue;
    n++;
    if (!same(a[k], b[k])) return false;
  }
  for (const k in b) if (b[k] !== undefined) n--;
  return n === 0;
}
/** One value three ways: changed on one side only → that side; on both (or no base) → `aWins` ? a : b. */
function merge3(a, b, base, hasBase, aWins) {
  if (same(a, b)) return clone(a);
  if (hasBase) { if (same(a, base)) return clone(b); if (same(b, base)) return clone(a); }
  return clone(aWins ? a : b);
}
/** An object key by key (nested: { key: (a, b, base) => value } for keys merged their own way). */
function merge3Obj(a, b, base, hasBase, aWins, nested = {}) {
  if (!isObj(a) && !isObj(b)) return merge3(a, b, base, hasBase, aWins);
  const A = isObj(a) ? a : {}, B = isObj(b) ? b : {}, Z = isObj(base) ? base : {};
  const out = {};
  for (const k of new Set([...Object.keys(aWins ? A : B), ...Object.keys(aWins ? B : A), ...(hasBase ? Object.keys(Z) : [])])) {
    const v = nested[k] ? nested[k](A[k], B[k], Z[k]) : merge3(A[k], B[k], Z[k], hasBase, aWins);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
/**
 * A list of items with ids ({ id, ... }) three ways, item by item: added on either side → kept; removed on one side and
 * unchanged on the other → removed; changed on one side → that side's; on both → aWins. Without a base, both sides'
 * items join. Order: the winning side's, then the other's new items after the item they followed there.
 */
function mergeList3(a, b, base, hasBase, aWins) {
  if (!Array.isArray(a) && !Array.isArray(b)) return merge3(a, b, base, hasBase, aWins);
  const A = Array.isArray(a) ? a : [], B = Array.isArray(b) ? b : [], Z = Array.isArray(base) ? base : [];
  const idOf = x => (isObj(x) && (typeof x.id === "string" || typeof x.id === "number") ? String(x.id) : null);
  if ([...A, ...B].some(x => idOf(x) === null)) return merge3(a, b, base, hasBase, aWins); // not a list of items
  const byA = new Map(A.map(x => [idOf(x), x])), byB = new Map(B.map(x => [idOf(x), x])), byZ = new Map(Z.map(x => [idOf(x), x]));
  const first = aWins ? A : B, second = aWins ? B : A;
  const order = first.map(idOf);
  second.forEach((x, i) => {
    const id = idOf(x);
    if (order.includes(id)) return;
    const after = i > 0 ? order.indexOf(idOf(second[i - 1])) : -1;
    if (after >= 0) order.splice(after + 1, 0, id); else if (i === 0) order.unshift(id); else order.push(id);
  });
  const out = [];
  for (const id of order) {
    const x = byA.get(id), y = byB.get(id), z = hasBase ? byZ.get(id) : undefined;
    let v;
    if (x && y) v = merge3(x, y, z, hasBase && !!z, aWins);
    else {
      const one = x || y;
      // only one side has it: added there (keep), or removed on the other side (drop, unless this side changed it since)
      v = hasBase && z && same(one, z) ? undefined : clone(one);
    }
    if (v !== undefined) out.push(v);
  }
  return out;
}

/* ----- make-ups ----- */
export const QADA_BAL = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha", "Witr", "fasts"];
const QADA_LOGS = ["monthLog", "dayLog", "addedLog"];
/**
 * The missed prayers the days hold, per make-up balance (their +1 on the phone that marked them): { Fajr, ..., Witr,
 * fasts } (fasts: the Ramadan days logged not fasting, setFast).
 */
export function missCounts(days) {
  const m = { Fajr: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0, Witr: 0, fasts: 0 };
  for (const d of Object.values(isObj(days) ? days : {})) {
    if (!isObj(d)) continue;
    if (isObj(d.prayers)) for (const p of PRAYERS) if (d.prayers[p] === "missed") m[p]++;
    if (d.witr === "missed" && d.witrQ) m.Witr++;
    if (d.fast === "notFasting") m.fasts++;
  }
  return m;
}
/** How many days of make-up logs the base keeps (older keys merge by the higher number). */
export const BASE_LOG_DAYS = 62;
/**
 * What the cloud held at this sync, for the next three-way merge (cloud.js keeps it with what it last saw): the state
 * without days, tool progress and goals (merged their own ways), the make-up logs cut to the last BASE_LOG_DAYS, and
 * missCounts of the days (`miss`, or pass one already counted).
 */
export function syncBase(S, now = new Date(), miss = null) {
  if (!isObj(S)) return null;
  const { days, tools, goals, updatedAt, createdKey, version, ...main } = S;
  const b = clone(main);
  const from = dkey(addDays(now, -BASE_LOG_DAYS));
  if (isObj(b.qada)) {
    for (const k of ["dayLog", "addedLog"]) if (isObj(b.qada[k])) b.qada[k] = Object.fromEntries(Object.entries(b.qada[k]).filter(([d]) => d >= from));
    if (isObj(b.qada.monthLog)) b.qada.monthLog = Object.fromEntries(Object.entries(b.qada.monthLog).filter(([m]) => m >= from.slice(0, 7)));
  }
  b.logFrom = from;
  b.miss = miss || missCounts(days);
  return b;
}
const num = v => (Number.isFinite(v) ? v : Number.isFinite(Number(v)) ? Number(v) : 0);
/** `obj` with its keys in `ref`'s order first (the rest after, as they are). */
function orderLike(obj, ref) {
  if (!isObj(obj) || !isObj(ref)) return obj;
  const out = {};
  for (const k of Object.keys(ref)) if (k in obj) out[k] = obj[k];
  for (const k of Object.keys(obj)) if (!(k in out)) out[k] = obj[k];
  return out;
}
/** A log entry (a number, or { prayers, fasts }) three ways, or the higher of the two without a base for that key. */
function mergeLogEntry(a, b, z, useBase) {
  const sum = (x, y, w) => (useBase ? Math.max(0, num(x) + num(y) - num(w)) : Math.max(num(x), num(y)));
  if (!isObj(a) && !isObj(b) && !isObj(z)) return sum(a, b, z);
  const A = isObj(a) ? a : {}, B = isObj(b) ? b : {}, Z = isObj(z) ? z : {}, out = {};
  for (const f of new Set([...Object.keys(A), ...Object.keys(B), ...Object.keys(Z)])) out[f] = sum(A[f], B[f], Z[f]);
  return out;
}
function mergeLog(a, b, z, logFrom, hasBase, isMonth) {
  const A = isObj(a) ? a : {}, B = isObj(b) ? b : {}, Z = isObj(z) ? z : {}, out = {};
  const edge = isMonth ? String(logFrom || "").slice(0, 7) : String(logFrom || "");
  for (const k of [...new Set([...Object.keys(A), ...Object.keys(B)])].sort()) {
    const useBase = hasBase && (k in Z || (!!edge && k >= edge));
    if (useBase && k in Z && ((!(k in A) && same(B[k], Z[k])) || (!(k in B) && same(A[k], Z[k])))) continue; // removed on one side, untouched on the other
    out[k] = mergeLogEntry(A[k], B[k], Z[k], useBase);
  }
  return out;
}
/**
 * S.qada of two copies: each balance is base + this phone's change + the other's, corrected by the merged days'
 * missed prayers and not-fasting days (a miss both phones counted counts once; one undone on the other phone comes off).
 * Without a base: the preferred side's balance, corrected the same way for the days the other side brought. The fasts
 * are corrected only with counts that include them (a base or a cloud count from before miss.fasts: as before, not
 * corrected). Logs: mergeLog. Other fields (goal, fastGoal, ...): three ways.
 */
function mergeQada(L, R, base, aWins, miss) {
  const a = isObj(L.qada) ? L.qada : {}, b = isObj(R.qada) ? R.qada : {};
  const hasBase = isObj(base?.qada), z = hasBase ? base.qada : {};
  const own = Object.fromEntries([...QADA_BAL, ...QADA_LOGS].map(k => [k, () => undefined]));
  const out = merge3Obj(a, b, z, hasBase, aWins, own);
  const fin = v => typeof v === "number" && Number.isFinite(v);
  for (const k of QADA_BAL) {
    const mM = num(miss.merged?.[k]), mA = num(miss.local?.[k]), mB = num(miss.remote?.[k]), mZ = num(base?.miss?.[k]);
    // prayers: always counted; fasts: only once the other side's count (and the base's) has them
    const known = k !== "fasts" || (fin(miss.remote?.[k]) && (!hasBase || fin(base?.miss?.[k])));
    const v = hasBase ? num(a[k]) + num(b[k]) - num(z[k]) + (known ? mM - mA - mB + mZ : 0)
      : aWins ? num(a[k]) + (mM - mA) : num(b[k]) + (known ? mM - mB : 0);
    out[k] = Math.max(0, Math.round(v));
  }
  for (const k of QADA_LOGS) out[k] = orderLike(mergeLog(a[k], b[k], hasBase ? z[k] : null, base?.logFrom, hasBase, k === "monthLog"), (aWins ? a : b)[k]);
  return orderLike(out, aWins ? a : b);
}

/* ----- the first sync of an account on this phone ----- */
/** Sum of the make-up balances owed (prayers, Witr where owed, fasts). */
export const qadaTotal = S => qadaOwed(S) + num(S?.qada?.fasts);
const daysLogged = S => Object.values(isObj(S?.days) ? S.days : {}).filter(d => isObj(d) && (Object.keys(d.prayers || {}).length || Object.keys(d.amal || {}).length || d.witr || d.excused)).length;
/**
 * The first sync of an account on a phone that is already set up (Settings → sign in, review finding 1): whose
 * profile, settings and make-ups to keep (days always merge one by one; lists join). "remote" | "local" | "ask":
 * - the make-up balances are the same (or both none): the side with more days logged (the backup when as many);
 * - only one side has make-ups owed: that side (a phone just set up never wipes a backup's 1,200 make-ups);
 * - both have make-ups and they differ: "ask" (cloud.js asks once: Use the backup · Keep this phone's).
 */
export function firstSyncChoice(local, remote) {
  if (!remote?.profile?.onboarded) return "local";
  if (!local?.profile?.onboarded) return "remote";
  const bal = S => QADA_BAL.map(k => num(S.qada?.[k]));
  const a = bal(local), b = bal(remote);
  const some = v => v.some(x => x > 0);
  if (a.every((x, i) => x === b[i])) return daysLogged(local) > daysLogged(remote) ? "local" : "remote";
  if (!some(a)) return "remote";
  if (!some(b)) return "local";
  return "ask";
}

/* ----- days ----- */
const tsOf = v => (typeof v === "number" && Number.isFinite(v) && v > 1 ? v : undefined);
/** Each field: get = its content (stamps left out), stamp = its raw stamp (see markKey for where it lives). */
const FIELD = {
  p: { get: (d, id) => d.prayers?.[id] || undefined, stamp: (d, id, k) => d.at?.[k] },
  Witr: { get: d => (d.witr ? { witr: d.witr, witrQ: d.witrQ, witrAuto: d.witrAuto } : undefined), stamp: (d, id, k) => d.at?.[k] },
  x: { get: d => (d.excused ? true : undefined), stamp: (d, id, k) => d.at?.[k] },
  n: { get: d => (typeof d.note === "string" ? d.note : ""), stamp: (d, id, k) => d.at?.[k], always: true },
  r: { get: (d, id) => (d.remember?.[id] ? true : undefined), stamp: (d, id, k) => (d.remember?.[id] ? tsOf(d.remember[id]) ?? d.at?.[k] : d.at?.[k]) },
  s: { get: (d, id) => (d.sunnah?.[id] ? true : undefined), stamp: (d, id, k) => (d.sunnah?.[id] ? tsOf(d.sunnah[id]) ?? d.at?.[k] : d.at?.[k]) },
  a: {
    get: (d, id) => { const v = d.amal?.[id]; if (!isObj(v)) return undefined; const { t, ...rest } = v; return rest; },
    stamp: (d, id, k) => (isObj(d.amal?.[id]) ? tsOf(d.amal[id].t) ?? d.at?.[k] : d.at?.[k]),
  },
  v: { get: (d, id) => DAY_VALUES[id].get(d), stamp: (d, id, k) => d.at?.[k] },
};
/** The day's own values stamped as "v:<id>" (group v): get = the content, put = write it (undefined: remove it). */
const DAY_VALUES = {
  fast: {
    get: d => (d.fast ? { fast: d.fast, ...(d.fastWhy ? { fastWhy: d.fastWhy } : {}), ...(d.fastAuto ? { fastAuto: d.fastAuto } : {}) } : undefined),
    put: (o, v) => { delete o.fast; delete o.fastWhy; delete o.fastAuto; if (v) Object.assign(o, clone(v)); },
  },
  fitr: { get: d => (d.fitr ? true : undefined), put: (o, v) => { if (v) o.fitr = true; else delete o.fitr; } },
};
/** The field of a stamp key: ["p", "Fajr"], ["Witr"], ["x"], ["n"], ["s", id], ["a", id], ["r", prayer], ["v", "fast"];
 *  null if unknown (a newer version's: left as the copy edited last has it). */
function fieldOf(k) {
  const i = k.indexOf(":");
  if (i > 0) {
    const g = k.slice(0, i), id = k.slice(i + 1);
    if (g === "v") return Object.prototype.hasOwnProperty.call(DAY_VALUES, id) ? ["v", id] : null;
    return FIELD[g] && g !== "p" ? [g, id] : null;
  }
  if (k === "Witr" || k === "x" || k === "n") return [k];
  return ["p", k];
}
const rawStamp = (d, g, id, k) => FIELD[g]?.stamp(d, id, k);
/** The keys of every field either copy has (values or stamps). */
function fieldKeys(list) {
  const keys = new Set(["Witr", "x", "n", ...Object.keys(DAY_VALUES).map(id => "v:" + id)]);
  for (const d of list) {
    for (const p of Object.keys(isObj(d.prayers) ? d.prayers : {})) keys.add(p);
    for (const [m, g] of [["remember", "r"], ["sunnah", "s"], ["amal", "a"]]) for (const id of Object.keys(isObj(d[m]) ? d[m] : {})) keys.add(`${g}:${id}`);
    for (const k of Object.keys(isObj(d.at) ? d.at : {})) keys.add(k);
  }
  return keys;
}
/** A field's stamp on copy d (null: none, or only an older version's write): when its current value was set or cleared. */
function effStamp(d, k, present, always, s) {
  if (typeof s !== "number" || !Number.isFinite(s) || s === 0) return null;
  if (always ? s > 0 : (s > 0) === present) return Math.abs(s);
  return Math.max(Math.abs(s), num(d.u)); // changed after the stamp by a version that doesn't stamp: at most at its u
}
/** Which copy's value of field k wins: "a" or "b" (symmetric: swapping the copies swaps the answer). */
function pickField(a, b, k, va, vb, sa, sb, always) {
  // has a value of its own (the note: not empty); a note is always there, so its stamp is never a tombstone
  const pa = always ? !!va : va !== undefined, pb = always ? !!vb : vb !== undefined;
  if (same(va, vb)) return Math.abs(num(sa)) >= Math.abs(num(sb)) ? "a" : "b";
  const ea = effStamp(a, k, pa, always, sa), eb = effStamp(b, k, pb, always, sb);
  const ua = num(a.u), ub = num(b.u);
  if (ea !== null && eb !== null) { if (ea !== eb) return ea > eb ? "a" : "b"; }
  else if (ea !== null) { if (!pb) return "a"; if (ub !== ea) return ub > ea ? "b" : "a"; }
  else if (eb !== null) { if (!pa) return "b"; if (ua !== eb) return ua > eb ? "a" : "b"; }
  else if (ua !== ub) return ua > ub ? "a" : "b"; // neither stamped it: the copy edited last, as before
  if (pa !== pb) return pa ? "a" : "b";
  return canonStr(va) >= canonStr(vb) ? "a" : "b";
}
/** Put field (g, id) of copy `w` (content v, raw stamp s) into day `out`, with w's stamp for it. */
function putField(out, g, id, v, w, k, s, always) {
  const present = always || v !== undefined;
  const e = effStamp(w, k, always ? true : present, always, s);
  const at = isObj(out.at) ? out.at : (out.at = {});
  delete at[k];
  if (g === "p") { if (v) out.prayers[id] = v; else delete out.prayers[id]; }
  else if (g === "Witr") { delete out.witr; delete out.witrQ; delete out.witrAuto; if (v) { out.witr = v.witr; if (v.witrQ) out.witrQ = v.witrQ; if (v.witrAuto) out.witrAuto = v.witrAuto; } }
  else if (g === "x") { if (v) out.excused = true; else delete out.excused; }
  else if (g === "n") out.note = v;
  else if (g === "v") DAY_VALUES[id].put(out, v);
  else {
    const map = g === "r" ? "remember" : g === "s" ? "sunnah" : "amal";
    if (present) {
      const m = (out[map] = isObj(out[map]) ? out[map] : {});
      if (g === "a") { m[id] = clone(v); if (e !== null) m[id].t = e; }
      else m[id] = e !== null ? e : true; // the chip's value is its stamp (true: an older version's, not stamped)
    } else if (isObj(out[map])) { delete out[map][id]; if (map === "remember" && !Object.keys(out.remember).length) delete out.remember; }
    if (present) return; // the stamp is in the value; day.at keeps only tombstones of these
  }
  if (e !== null) at[k] = present ? e : -e;
}
/** day.quran with its lists in a fixed order, for comparing only. */
const quranCanon = q => (isObj(q) ? { ...q, pages: Array.isArray(q.pages) ? [...q.pages].sort() : q.pages,
  manual: Array.isArray(q.manual) ? [...q.manual].sort((x, y) => (String(x?.id) < String(y?.id) ? -1 : 1)) : q.manual } : q);
/**
 * Two copies of one day, field by field (see the header). `gone`: the readings unticked since (clearedReads). Pure and
 * symmetric: mergeDay(a, b) and mergeDay(b, a) give the same day, so two phones merging the same copies agree.
 */
export function mergeDay(a, b, gone) {
  if (!isObj(a) || !isObj(b)) return isObj(a) ? a : b;
  const ua = num(a.u), ub = num(b.u);
  if (ua === ub && same(a, b)) return a;
  if (same({ ...a, u: 0 }, { ...b, u: 0 })) return ua >= ub ? a : b; // the same day, only stamped again
  const newer = ub > ua ? b : ua > ub ? a : canonStr(a) >= canonStr(b) ? a : b;
  const out = clone(newer);
  out.prayers = isObj(out.prayers) ? out.prayers : {};
  out.amal = isObj(out.amal) ? out.amal : {};
  if (typeof out.note !== "string") out.note = "";
  for (const k of fieldKeys([a, b])) {
    const f = fieldOf(k);
    if (!f) continue;
    const [g, id] = f, spec = FIELD[g], always = !!spec.always;
    const va = spec.get(a, id), vb = spec.get(b, id), sa = spec.stamp(a, id, k), sb = spec.stamp(b, id, k);
    const wa = pickField(a, b, k, va, vb, sa, sb, always) === "a";
    putField(out, g, id, wa ? va : vb, wa ? a : b, k, wa ? sa : sb, always);
  }
  if (isObj(out.at) && !Object.keys(out.at).length) delete out.at;
  // day.first: the earliest stamp from either copy
  const first = [a.first, b.first].filter(x => x > 0).sort((x, y) => x - y)[0];
  if (first) out.first = first;
  // day.quran (the Qurʾān goal's reading): both copies' pages, each phone's minutes and the "I read…" entries
  if (a.quran || b.quran) {
    const q = a.quran && b.quran ? mergeQuranDay(a.quran, b.quran) : clone(a.quran || b.quran);
    // the join lists pages and entries in its own order: the newer copy's reading as it is when nothing was added
    out.quran = newer.quran && same(quranCanon(q), quranCanon(newer.quran)) ? clone(newer.quran) : q;
  }
  // day.reads (the readings Provisions count): both copies', minus the ones unticked since
  if (a.reads || b.reads || gone) { const r = joinReads(a.reads, b.reads, gone); if (Object.keys(r).length) out.reads = r; else delete out.reads; }
  // day.tb (tasbīh counts) unit by unit by their own stamps, and day.tba (that day's tasbīh amounts) as mergeTb joins
  // them (the later tbu's; equal: the higher per unit), so both phones keep the same amounts
  const put = (k, v) => { if (v === undefined || v === null) delete out[k]; else out[k] = v; };
  if (a.tb || b.tb) { const m = mergeTb(a, b); if (m) { out.tb = m.tb; out.tbu = m.tbu; put("tbs", m.tbs); put("tba", m.tba); } }
  // day.g (numbers entered by hand for personal goals) goal by goal by their own stamps
  if (a.g || b.g) { const m = mergeDayG(a, b); if (m) { out.g = m.g; out.gu = m.gu; put("gs", m.gs); } }
  out.u = Math.max(ua, ub);
  if (!same(out, newer)) out.u += 1; // differs from both: an older version (whole days by u) takes it
  return out;
}
/**
 * Put a day back to an earlier copy (an Undo), stamping every field that changes (a tombstone for what it removes), so
 * the next sync keeps exactly the restored day and the cloud's copy can't bring the undone log back. `snap` undefined or
 * null: the day didn't exist (it comes back empty). Caller commits.
 */
export function restoreDay(S, key, snap, now = Date.now()) {
  const cur = isObj(S.days[key]) ? S.days[key] : { prayers: {}, amal: {}, note: "" };
  const next = isObj(snap) ? clone(snap) : { prayers: {}, amal: {}, note: "" };
  const u = Math.max(num(cur.u), num(next.u));
  for (const k of fieldKeys([cur, next])) {
    const f = fieldOf(k); if (!f) continue;
    const [g, id] = f, spec = FIELD[g];
    const vc = spec.get(cur, id), vn = spec.get(next, id), sc = spec.stamp(cur, id, k);
    if (same(vc, vn)) {
      // unchanged: the stamp it has now (the snapshot's may be older)
      if (g === "s" || g === "r") { const m = g === "s" ? "sunnah" : "remember"; if (vn) next[m][id] = cur[m][id]; }
      else if (g === "a") { if (vn) { if (cur.amal[id].t !== undefined) next.amal[id].t = cur.amal[id].t; else delete next.amal[id].t; } }
      if (isObj(cur.at) && k in cur.at) (next.at = isObj(next.at) ? next.at : {})[k] = cur.at[k];
      else if (isObj(next.at)) delete next.at[k];
      continue;
    }
    markKey(next, k, !!spec.always || vn !== undefined, now, Math.max(Math.abs(num(sc)), Math.abs(num(spec.stamp(next, id, k)))));
  }
  if (isObj(next.at) && !Object.keys(next.at).length) delete next.at;
  next.u = nextStamp(u, now);
  S.days[key] = next;
  return next;
}

function mergeCore(local, remote, { base = null, prefer = null, remoteMiss = null, remoteMain = true } = {}) {
  if (!local.profile.onboarded && remote.profile?.onboarded) return normalize(remote);
  if (local.profile.onboarded && !remote.profile?.onboarded) return local;
  const R = normalize(remote);
  const hasBase = isObj(base) && remoteMain;
  // Which side wins a field both changed (without a base: any field that differs)
  const aWins = !remoteMain || prefer === "local" ? true : prefer === "remote" ? false : !((R.updatedAt || 0) > (local.updatedAt || 0));
  const newer = aWins ? local : R, older = aWins ? R : local;
  // the newer copy's fields in their own order (the main document is compared as text: no needless re-upload)
  const out = {};
  for (const k of Object.keys(newer)) out[k] = k === "days" ? null : clone(newer[k]);
  const tools = mergeTools(newer.tools, older.tools);
  const gone = clearedReads(tools); // readings unticked since, from the merged tools' notes
  out.days = {};
  for (const k of new Set([...Object.keys(local.days || {}), ...Object.keys(R.days || {})])) {
    const a = local.days?.[k], b = R.days?.[k];
    let d = a && b ? mergeDay(a, b, gone[k]) : a || b;
    if (isObj(d) && !(a && b) && (d.reads || gone[k])) { // one copy only: still drop the readings unticked since
      const r = joinReads(d.reads, null, gone[k]);
      if (readKeys(r) !== readKeys(d.reads)) d = withReads(d, r);
    }
    out.days[k] = d;
  }
  // The rest of the state: three ways against the base (or the preferred side), see the header
  if (remoteMain) {
    const Z = hasBase ? base : {};
    const own = new Set(["days", "tools", "goals", "updatedAt", "createdKey", "version", "qada", "profile", "settings", "amalList"]);
    for (const k of new Set([...Object.keys(local), ...Object.keys(R), ...(hasBase ? Object.keys(Z).filter(x => x !== "miss" && x !== "logFrom") : [])])) {
      if (own.has(k)) continue;
      const v = merge3(local[k], R[k], Z[k], hasBase, aWins);
      if (v === undefined) delete out[k]; else out[k] = v;
    }
    out.profile = merge3Obj(local.profile, R.profile, Z.profile, hasBase, aWins);
    const sub = (x, y, z) => merge3Obj(x, y, z, hasBase, aWins);
    out.settings = merge3Obj(local.settings, R.settings, Z.settings, hasBase, aWins, {
      features: sub, provisions: sub, ramadan: sub, timeAdjust: sub, // Adjust times prayer by prayer (times.js adjustOf)
      tasbih: (x, y, z) => merge3Obj(x, y, z, hasBase, aWins, { custom: (p, q, r) => mergeList3(p, q, r, hasBase, aWins) }),
    });
    out.amalList = mergeList3(local.amalList, R.amalList, Z.amalList, hasBase, aWins);
    const miss = { local: missCounts(local.days), remote: remoteMiss || missCounts(R.days), merged: missCounts(out.days) };
    out.qada = mergeQada(local, R, hasBase ? base : null, aWins, miss);
  }
  // Personal goals (src/goals-data.js): each goal by its own u, so a change on one phone never undoes another's
  const goals = mergeGoals(local.goals, R.goals);
  if (goals) out.goals = goals;
  // Levels never go down: keep the higher best level shown on either phone
  const bestOf = x => x?.settings?.provisions?.best || 1;
  if (out.settings?.provisions) out.settings.provisions.best = Math.max(bestOf(local), bestOf(R), out.settings.provisions.best || 1);
  out.createdKey = [local.createdKey, R.createdKey].filter(Boolean).sort()[0];
  out.updatedAt = Math.max(local.updatedAt || 0, R.updatedAt || 0);
  if (tools) out.tools = tools; else delete out.tools;
  return out;
}

/* ----- clocks ----- */
/** A stamp this far past the server's time of the write means the writing phone's clock was ahead. */
export const FUTURE_SLACK = 10 * 60e3;
/**
 * Bring a copy's merge stamps that are later than `max` (ms) back to `max` (review finding 3): a phone whose clock was
 * ahead wrote them, and they would beat every real later edit. cloud.js passes the server's time of the write
 * (savedAt) + FUTURE_SLACK for what it reads, and this phone's own clock + FUTURE_SLACK for its own state (a stamp
 * can't be later than now: it was written while the clock was ahead). Changes `st` in place; returns how many moved.
 * Covers S.updatedAt, goals' u, and each day's u, at[...] (sign kept), tbu, gu, first and each unit's / goal's stamp
 * (tbs, gs).
 */
export function clampStamps(st, max, { days = true, main = true, shift = 0, to = max } = {}) {
  if (!isObj(st) || !(max > 0)) return 0;
  let n = 0;
  // to: what a stamp past max becomes (the server's time of the write); shift: it goes back by this much instead (a
  // clock measured ahead by `shift`), never later than `to`
  const cap = v => {
    if (typeof v !== "number" || !(Math.abs(v) > max)) return v;
    n++;
    const a = Math.min(to, shift > 0 ? Math.abs(v) - shift : to);
    return v < 0 ? -a : a;
  };
  if (main) {
    if (typeof st.updatedAt === "number") st.updatedAt = cap(st.updatedAt);
    for (const g of Object.values(isObj(st.goals?.list) ? st.goals.list : {})) if (isObj(g)) { if (typeof g.u === "number") g.u = cap(g.u); if (typeof g.del === "number") g.del = cap(g.del); }
  }
  if (days) for (const d of Object.values(isObj(st.days) ? st.days : {})) {
    if (!isObj(d)) continue;
    for (const f of ["u", "tbu", "gu", "first"]) if (typeof d[f] === "number") d[f] = cap(d[f]);
    if (isObj(d.at)) for (const k of Object.keys(d.at)) d.at[k] = cap(d.at[k]);
    // the stamps kept in the values (markKey): a sunnah chip's or remembrance's time, a deed's t
    for (const m of ["sunnah", "remember"]) if (isObj(d[m])) for (const k of Object.keys(d[m])) if (typeof d[m][k] === "number") d[m][k] = cap(d[m][k]);
    if (isObj(d.amal)) for (const v of Object.values(d.amal)) if (isObj(v) && typeof v.t === "number") v.t = cap(v.t);
    // a tasbīh unit's or a goal's own stamp: [ms, count]
    for (const m of ["tbs", "gs"]) if (isObj(d[m])) for (const v of Object.values(d[m])) if (Array.isArray(v) && typeof v[0] === "number") v[0] = cap(v[0]);
  }
  return n;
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

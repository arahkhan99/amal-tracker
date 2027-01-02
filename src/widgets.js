/*
 * Home-screen widgets: the snapshot the app hands to the native widgets, and the reference logic the
 * widgets run on it. No DOM here, so tests can import it (the bridge to the native plugin is
 * widget-bridge.js).
 *
 * The widgets (Android: android/app/src/main/java/com/zad/app/widget, iOS: ios/App/ZadWidget) only
 * ever read this snapshot. They work out "now / next prayer" and the countdown themselves from the
 * times in it, so they stay right while the app is closed. widgetModel() below is the specification
 * of that logic; the Java (android/.../widget/WidgetModel.java) and Swift (ios/App/ZadWidget/WidgetModel.swift) ports follow it line by line.
 *
 * Snapshot format (version 1), all times are epoch milliseconds:
 * {
 *   v: 1, generatedAt, date: "YYYY-MM-DD" (today when written),
 *   tz: the phone's zone id when written ("Europe/London"), tzOffset: its minutes east of UTC then (review A14: in
 *     another zone the widgets say "Open Zad to update"; optional, still version 1),
 *   days: [ // yesterday, today, and the next 2 days
 *     { date, hijri, names: {Fajr..Isha}, times: {Fajr, Sunrise, Dhuhr, Asr, Maghrib, Isha} (a time that isn't a number
 *       is left out: such a day isn't used, review A5), ishaBest (left out when there is none: times.ishaBestBefore),
 *       status: {Fajr: "congregation"|"ontime"|"madeup"|"missed"|"excused"|null, ...},
 *       sunnah: {Fajr: true|false|null, ...}, excused,
 *       jumuah (Zuhr shows as Jumuʿah that day: strings.prayerName's rule; its log buttons then read Jumuʿah and
 *         Prayed Zuhr, logButtons) }
 *   ],
 *   makeups: number | null (null when the Make-ups module is off),
 *   deeds: { date, done, total, items: [{ name, done }] (first 6) } | null (Good Deeds module off),
 *   labels: { ... } English UI words, so the widgets don't hard-code them,
 *   // One-tap logging (all optional, still version 1; older readers ignore them):
 *   gender: "m" | "f" | null (null is treated as "m": Jamāʿah and On time; "f": On time only; on Jumuʿah everyone it
 *     shows for gets Jumuʿah and Prayed Zuhr: logButtons),
 *   excused: bool (today, when the snapshot was built, is an excused day; kept for older readers. The widgets read
 *     days[].excused, which is right for every day in the snapshot, including the days excused mode carries to),
 *   showTimesOnly: bool (no status, dots or buttons anywhere), ongoingNow: bool (Android "Now" notification),
 *   lockDots: bool (iPhone lock-screen rectangular widget shows the five dots; default times only),
 *   days[].remember: { Asr: true, ... } remembrance at prayer time ticked (excused prayers only)
 *   // Sunnah chips (one tap on the widgets; still version 1):
 *   sunnahOn: bool (the Sunnah option),
 *   days[].sunnahChips: { Asr: [{ id: "asr-b4", label: "4 before", done?: true, nafl?: true }],
 *     Isha: [..., { id: "witr", label: "Witr", witr: true, done?: true }] }: exactly the chips Today shows for each
 *     fard, in its order (store.sunnahChips; Witr as witr.js witrShown, so it is there even with the Sunnah option
 *     off where Witr is owed). done / nafl / witr only when true (the snapshot stays small). None on an excused day
 *     or for a missed / excused fard; yesterday only has ʿIshāʾ's (last night's, before Fajr). A tap queues
 *     { status: "sunnah", chip, on } (src/pending.js). The widgets offer them only while the fard is open
 *     (widgetModel chips).
 *   // The tasbīh +1 (still version 1): tasbih: { v: 1, cur, step, defs, days, hidden, vibrate, notify, session,
 *   //   sessionKey, merged, labels } | null (the Adhkār tool hidden). Format and logic: src/tasbih-widget.js.
 *   // The Goals widget (still version 1; the +1 / ✓ on hand-entered goals since 2 Jan 2027): goals: { v: 1, hidden,
 *   //   any, days: [{ date, done, of, items }], merged, labels } | null (goals off). Format and logic: src/goals-widget.js.
 * }
 */
import { timesFor, ishaBestBefore, weekDates } from "./times.js";
import * as store from "./store.js";
import { hijriLabel } from "./hijri.js";
import { PRAYERS, dkey, addDays, parseKey } from "./util.js";
import { isOn, toolVisible } from "./features.js";
import { buildTasbihSnapshot } from "./tasbih-widget.js";
import { buildGoalsSnapshot } from "./goals-widget.js";
import { prayerName, PRAYER_NAME, NOTIFY, DEEDS, STATUS_EXTRA, HOME_X, TODAY, WITR_UI, SHORTCUTS, VOICE } from "./strings.js";
import { witrShown } from "./witr.js";

export const SNAPSHOT_VERSION = 1;
/** Days in the snapshot, relative to today. Yesterday is there for last night's ʿIshāʾ (before Fajr). */
export const DAY_OFFSETS = [-1, 0, 1, 2];
export const MAX_DEEDS = 6;

/** English UI words for the widgets (sent in the snapshot so the native code doesn't hard-code them). {n} is a number. */
export const WIDGET_LABELS = {
  next: HOME_X.next,
  now: "Now",
  left: "left",
  until: "until",
  toMiddle: "to middle of night",
  prayed: STATUS_EXTRA.prayed,
  logToday: "Log today",
  goodDeeds: DEEDS.title,
  makeups: "{n} make-ups left",
  makeupsOne: "{n} make-up left",
  addDeed: "+ Add deed",
  prayers: "prayers",
  nextPrayer: "Next prayer",
  stale: "Open Zad to update",
  // One-tap logging (widgets, tile, notifications). {p} is a prayer name, {t} a time.
  onTime: "On time",
  congregation: "Congregation", // a logged status (the large widget's rows); the button reads jamaah
  // The log buttons (31 Dec 2026, the reminders' words: NOTIFY): Jamāʿah and On time; on Jumuʿah, Jumuʿah and Prayed Zuhr
  jamaah: NOTIFY.jamaahAction,
  jumuah: NOTIFY.jumuahAction,
  prayedZuhr: NOTIFY.prayedZuhrAction,
  begins: "{p} begins {t}",
  beginsShort: "Begins {t}",
  remembrance: "Remembrance at prayer time",
  remembranceShort: "Remembrance",
  notLogged: "Not logged",
  madeup: "Made up",
  missed: "Missed",
  excused: "Excused",
  logOnTime: "Log {p} · on time",
  logTile: "Log {p}",
  nothingOpen: "Nothing to log now",
  ends: "{p} · ends {t}",
  nextAt: "Next {p} {t}",
  // Sunnah chips: "Sunnah · 4 before" when there is only one; what a screen reader says ({t}: the chip's label)
  sunnahWord: TODAY.sunnahWord,
  chipOff: "{p} sunnah, {t}: tap when prayed",
  chipOn: "{p} sunnah, {t}: prayed, tap to clear",
  witrOff: "Witr: tap when prayed",
  witrOn: "Witr: prayed, tap to clear",
  // App-icon shortcut when no prayer is open (Android names the open one itself with logTile: "Log ʿAsr")
  logAny: SHORTCUTS.logAny,
  logAnyShort: SHORTCUTS.logAnyShort,
  // Siri's replies (iPhone App Intents; src/voice.js is the reference). {p} a prayer name, {t} a time or "on time"
  voiceLogged: VOICE.logged("{p}", "{t}"),
  voiceOnTime: VOICE.onTime,
  voiceCongregation: VOICE.congregation,
  voiceAlready: VOICE.already("{p}"),
  voiceNotYet: VOICE.notYet("{p}", "{t}"),
  voiceEnded: VOICE.ended("{p}"),
  voiceNone: VOICE.none("{p}", "{t}"),
  voiceStale: VOICE.stale,
  // Android's one quiet note when the phone's time zone changes (review A14; the widgets then say "Open Zad to update")
  tzTitle: "Time zone changed",
  tzBody: "Open Zad to update prayer times.",
};

/** The phone's time zone id ("Europe/London"), or "" when the engine can't tell. */
export function zoneId() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { return ""; }
}

/** Whether day `key` is excused: flagged, or covered by excused mode (it carries forward day by day, store.syncExcusedMode). */
const excusedOn = (S, key) => !!S.days?.[key]?.excused || (!!S.excusedMode?.since && key >= S.excusedMode.since);

/** The sunnah chips of each fard on one day, as Today shows them (see the snapshot format above). */
function chipsOfDay(S, key, excused, sunnahOn, prayers = PRAYERS) {
  const out = {};
  if (excused) return out;
  const day = S.days?.[key];
  const chip = (id, label, done, extra) => ({ id, label, ...(done ? { done: true } : {}), ...extra });
  for (const p of prayers) {
    const st = store.statusOf(day, p);
    if (st === "missed" || st === "excused") continue; // SUNNAH_UI.notAfterMissed; Today's hero shows none either
    const list = sunnahOn ? store.sunnahChips(S, key, p).map(c => chip(c.id, c.label, c.done, c.tier === "nafl" ? { nafl: true } : {})) : [];
    if (p === "Isha") { const w = witrShown(S, key); if (w) list.push(chip("witr", WITR_UI.name, w.done, { witr: true })); }
    if (list.length) out[p] = list;
  }
  return out;
}

/**
 * Build the snapshot from the app state. Pure: pass `now` (a Date). opts (the tasbīh part, src/tasbih-widget.js):
 * { tbSession: the counting session, tbMerged: tasbīh queue ids just merged }; the goals part: { glMerged: the goals
 * queue ids just merged } (src/goals-widget.js).
 */
export function buildSnapshot(S, now = new Date(), { tbSession = null, tbMerged = [], glMerged = [] } = {}) {
  const settings = S.settings || {};
  const jumuah = settings.jumuah !== false;
  const sunnahOn = isOn(S, "sunnah");
  const todayKey = dkey(now);
  const days = DAY_OFFSETS.map(off => {
    const d = addDays(now, off), key = dkey(d);
    const t = timesFor(d, settings);
    const day = S.days?.[key];
    // A time that isn't a number is left out (review A5: it was NaN, so JSON null, and the iPhone widgets' decode
    // failed); a day without all six is one the widgets don't use (widgetModel usable)
    const status = {}, sunnah = {}, names = {}, times = {};
    if (Number.isFinite(+t.Sunrise)) times.Sunrise = +t.Sunrise;
    for (const p of PRAYERS) {
      if (Number.isFinite(+t[p])) times[p] = +t[p];
      names[p] = prayerName(p, { date: d, jumuah });
      status[p] = store.statusOf(day, p) || null;
      const chips = sunnahOn ? store.sunnahChips(S, key, p) : [];
      sunnah[p] = chips.length ? chips.some(c => c.done) : null;
    }
    const remember = {};
    for (const p of PRAYERS) if (store.remembered(day, p)) remember[p] = true;
    const excused = excusedOn(S, key);
    // ishaBest: left out when there is none (it would fall before ʿIshāʾ begins: times.ishaBestBefore, review A10)
    const best = ishaBestBefore(d, settings);
    return { date: key, hijri: hijriLabel(d), names, times, ...(best && Number.isFinite(+best) ? { ishaBest: +best } : {}), status, sunnah, excused, remember,
      sunnahChips: chipsOfDay(S, key, excused, sunnahOn, off < 0 ? ["Isha"] : PRAYERS), jumuah: names.Dhuhr === PRAYER_NAME.Jumuah };
  });
  let deeds = null;
  if (isOn(S, "deeds")) {
    const list = store.amalForDay(S, todayKey), dayAmal = store.getDay(S, todayKey).amal || {};
    const items = list.map(a => ({ name: a.name, done: !!dayAmal[a.id]?.done }));
    deeds = { date: todayKey, done: items.filter(x => x.done).length, total: items.length, items: items.slice(0, MAX_DEEDS) };
  }
  return {
    v: SNAPSHOT_VERSION,
    generatedAt: +now,
    date: todayKey,
    // The zone the times were worked out in (review A14): the widgets say "Open Zad to update" in another one
    tz: zoneId(), tzOffset: -now.getTimezoneOffset(),
    days,
    makeups: isOn(S, "makeups") ? store.qadaOwed(S) : null,
    deeds,
    labels: { ...WIDGET_LABELS },
    gender: store.genderOf(S),
    excused: !!S.days?.[todayKey]?.excused,
    showTimesOnly: !!settings.showTimesOnly,
    ongoingNow: !!settings.ongoingNow,
    lockDots: !!settings.lockDots,
    sunnahOn,
    tasbih: buildTasbihSnapshot(S, now, { session: tbSession, merged: tbMerged, visible: toolVisible(S, "adhkar") }),
    goals: buildGoalsSnapshot(S, now, { merged: glMerged }),
  };
}

/**
 * A cheap signature of everything buildSnapshot reads, so the bridge can skip rebuilding it on redraws that
 * change nothing (the 20 s tick, view switches). Same signature means the same snapshot, generatedAt aside.
 * Covers: today's date (day change), the settings (location, method, ʿAsr, madhhab, Jumuʿah, excused days,
 * Hijri, features, sunnah options), the four days' records, the deeds list, make-ups, and the Hijri labels
 * (a moon-sighting committee's months can arrive without S changing). The snapshot has no time-of-day
 * content (the widgets work out now / next from its times), so nothing else changes at a prayer boundary.
 * The goals part (src/goals-widget.js) also reads the goals (S.goals), this week's days (a weekly goal's week so far), the
 * Qurʾān reader's state (S.tools.quran: pages read, a plan's start) and the forty durūd reader's (S.tools.durud).
 * Keep this in step with buildSnapshot when it starts reading something new.
 */
export function snapshotInputSig(S, now = new Date(), { tbSession = null, tbMerged = [], glMerged = [] } = {}) {
  const dates = DAY_OFFSETS.map(off => addDays(now, off));
  const week = S.goals ? weekDates(now).map(d => S.days?.[dkey(d)] ?? null) : null;
  return JSON.stringify([
    tbSession, tbMerged, glMerged, // the tasbīh part also reads the tasbīh day (covered by the dates and the settings: Fajr)
    SNAPSHOT_VERSION, dkey(now), zoneId(), store.genderOf(S), S.settings ?? null, S.amalList ?? null, S.qada ?? null, S.excusedMode ?? null,
    dates.map(d => S.days?.[dkey(d)] ?? null), dates.map(d => hijriLabel(d)),
    S.goals ?? null, week, S.goals ? [S.tools?.quran?.read ?? null, S.tools?.durud ?? null] : null,
  ]);
}

/**
 * Remembers the last deep link handled, so the same URL arriving twice within `windowMs` (a cold start
 * delivers it through appUrlOpen and App.getLaunchUrl) is handled once. Returns (url, nowMs) => true to handle.
 */
export function linkDeduper(windowMs = 2000) {
  let last = "", at = -Infinity;
  return (url, now = Date.now()) => {
    if (!url) return false;
    if (url === last && now - at < windowMs) return false;
    last = url; at = now;
    return true;
  };
}

/** The snapshot as the JSON string stored natively, and a signature that ignores generatedAt (to skip no-op writes). */
export function serializeSnapshot(snap) {
  const json = JSON.stringify(snap);
  const sig = JSON.stringify({ ...snap, generatedAt: 0 });
  return { json, sig };
}

/* ---------------- widget logic (reference for the native ports) ---------------- */

const PRAYED_STATUSES = ["congregation", "ontime", "madeup"];

/** "1h 24m" / "24m": minutes rounded up so it never shows 0m before the time. */
export function fmtCountdown(ms) {
  const m = Math.max(0, Math.ceil(ms / 60000));
  const h = Math.floor(m / 60);
  return `${h ? h + "h " : ""}${m % 60}m`;
}

/** Local "YYYY-MM-DD" of an epoch-ms time. */
const keyOf = ms => dkey(new Date(ms));

/** "16:05" or "4:05 PM" (the widgets follow the phone's 12/24-hour setting). */
export function fmtTime(ms, use24 = false) {
  const d = new Date(ms), h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0");
  return use24 ? `${String(h).padStart(2, "0")}:${m}` : `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

/** A label with {p} (prayer name) and {t} (a time) filled in. */
const fill = (s, p = "", t = "") => s.replace("{p}", p).replace("{t}", t);

/**
 * The one-tap log buttons of an open prayer, [{ status, label }], as the widgets and the Now notification show them
 * (the reference for WidgetModel.java / WidgetModel.swift; the reminders' own: notify.js actionTypes). Brothers (and
 * "prefer not to say"): Jamāʿah, On time; sisters: On time. On Jumuʿah (days[].jumuah, Zuhr) everyone it shows for:
 * Jumuʿah (logs congregation) and Prayed Zuhr (logs on time), as the app's Jumuʿah row. solo: room for one button (the
 * small widget, the narrowest large): On time, or on Jumuʿah Jumuʿah (the app's one tap logs congregation there).
 * L: the labels (WIDGET_LABELS with the snapshot's).
 */
export function widgetButtons(L, { sister = false, jumuah = false, solo = false } = {}) {
  const cong = { status: "congregation", label: L[jumuah ? "jumuah" : "jamaah"] };
  const on = { status: "ontime", label: L[jumuah ? "prayedZuhr" : "onTime"] };
  if (jumuah) return solo ? [cong] : [cong, on];
  return solo || sister ? [on] : [cong, on];
}

/**
 * One day of the snapshot with the unmerged one-tap queue laid over it (as src/pending.js will apply it).
 * status: what's logged per prayer; remember: remembrance ticked.
 */
function dayView(d) {
  const status = {}, remember = new Set();
  for (const p of PRAYERS) {
    if (d.status?.[p]) status[p] = d.status[p];
    if (d.remember?.[p]) remember.add(p);
  }
  // The sunnah chips with their state in the snapshot kept (base), so the queue can be laid over `done`
  const chips = {};
  for (const p of PRAYERS) {
    const list = (Array.isArray(d.sunnahChips?.[p]) ? d.sunnahChips[p] : []).filter(c => c && c.id && c.label);
    if (list.length) chips[p] = list.map(c => ({ id: c.id, label: c.label, witr: !!c.witr, nafl: !!c.nafl, done: !!c.done, base: !!c.done }));
  }
  return {
    raw: d, date: d.date, excused: !!d.excused, status, remember, chips,
    time: p => (Number.isFinite(d.times?.[p]) ? d.times[p] : 0),
    name: p => d.names?.[p] || p,
    jumuah: p => p === "Dhuhr" && !!d.jumuah,
    statusOf(p) { return this.status[p] || (this.excused ? "excused" : null); },
  };
}

/** A snapshot day the widgets can use: all six times there (review A5; the native ports check the same). */
const TIMES_SIX = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"];
const usable = d => !!d && TIMES_SIX.every(p => d.time(p) > 0);

/**
 * Lay the queue over the days: a log sets the status (or ticks remembrance); an undo reverts the latest log (never
 * a sunnah tick); a sunnah entry ticks or clears its chip (the latest wins).
 */
function overlay(byDate, pending) {
  const list = (Array.isArray(pending) ? pending : []).filter(e => e && typeof e === "object").slice().sort((a, b) => (a.at || 0) - (b.at || 0));
  const stacks = {};
  for (const e of list) {
    const d = byDate[e.date], p = e.prayer;
    if (!d || !PRAYERS.includes(p)) continue;
    const stack = (stacks[d.date + "|" + p] ||= []);
    if (e.status === "congregation" || e.status === "ontime") {
      stack.push(["status", d.status[p] || null]);
      d.status[p] = e.status;
    } else if (e.status === "remember") {
      if (d.statusOf(p) !== "excused") continue;
      stack.push(["remember", d.remember.has(p)]);
      d.remember.add(p);
    } else if (e.status === "sunnah") {
      for (const c of d.chips[p] || []) if (c.id === e.chip) c.done = !!e.on;
    } else if (e.status === "undo") {
      if (stack.length) {
        const [kind, prev] = stack.pop();
        if (kind === "status") { if (prev) d.status[p] = prev; else delete d.status[p]; }
        else if (!prev) d.remember.delete(p);
      } else if (d.remember.has(p) && d.statusOf(p) === "excused") d.remember.delete(p); // merged earlier
      else delete d.status[p];
    }
  }
}

/**
 * What the widgets, the Quick Settings tile and the ongoing "Now" notification show at `nowMs`: the reference for
 * the native ports (android/.../widget/WidgetModel.java, ios/App/ZadWidget/WidgetModel.swift). Null when the
 * snapshot doesn't cover today (the widget then says "Open Zad to update").
 * opts: { pending: the unmerged one-tap queue, use24: the phone's 24-hour setting,
 *         ignoreTimesOnly: the full picture even with "Show times only" on }.
 *
 * mode:
 * - "now": a prayer's time is in and it's open. action "log" (the buttons: Jamāʿah / On time; sisters On time; on
 *   Jumuʿah Jumuʿah / Prayed Zuhr: widgetButtons) or, on an excused day, "remember" (Remembrance at prayer time)
 *   until ticked.
 * - "next": nothing open; the next prayer, "Zuhr begins 11:50", no buttons. After a prayer's time ends, and as soon
 *   as it is logged (a one-tap log too: there is no "logged ✓ · Undo" step on the widgets, a mistaken tap is put
 *   right in the app), the widget moves straight on to the next prayer.
 * Show times only: no status, dots or buttons; the hero is the prayer whose time is in (whatever its status), else
 * the next, so nothing about what's logged shows (action null).
 *
 * { date, hijri, mode, action,
 *   focus: { p, name, date, time, end, jumuah }, focusTimeLabel, focusEndLabel,
 *   buttons: [{ status, label }]                  // the log buttons (mode "now", action "log"; else []): widgetButtons
 *   countdownTo, countdown: "1h 24m", countdownLabel: "left · until 16:05" | "to middle of night · 23:10" | "Zuhr begins 11:50",
 *   next: { p, name, time, timeLabel } | null,   // the next prayer to begin (the Now notification's "Next Maghrib 16:05")
 *   logTarget: { p, date } | null,               // what a tap on the widget opens (null: the Today sheet)
 *   gender, sister, excusedToday, showTimesOnly, ongoingNow, lockDots,
 *   prayers: [{ p, name, time, timeLabel, state, sunnah, focus, begun, jumuah }],   // jumuah: Zuhr shows as Jumuʿah
 *   prayed, deeds, makeups, nextChange,          // nextChange: the next time the widget must redraw anyway
 *   sunnahOn, chips: { p, date, name, list: [{ id, label, witr, nafl, done }] } | null }
 * chips: what the widgets offer as one-tap sunnah chips (medium in the dots' place, large under the prayer's row):
 * the open prayer's (snapshot days[].sunnahChips, the queue laid over), only before its fard is logged (mode "now",
 * action "log"); once it is logged the widget has moved on and offers none, the app is where to change them. One
 * exception: once ʿIshāʾ is logged (the widget then showing tomorrow's Fajr), its Witr chip stays until Fajr
 * when it isn't done in the app (ticked from the widget it stays, so it can be cleared again). Never with Show times
 * only, on an excused day or after a missed fard (the snapshot has none for those).
 * excusedToday comes from today's own days[].excused (the top-level flag was the day the snapshot was built).
 * state: congregation | ontime | madeup | missed | excused | now (its time is in, open) | due (begun, not logged) | upcoming
 */
export function widgetModel(snap, nowMs, { pending = [], use24 = false, ignoreTimesOnly = false, tz = zoneId() } = {}) {
  if (!snap || snap.v !== SNAPSHOT_VERSION || !Array.isArray(snap.days)) return null;
  // Made in another time zone (review A14): its days and times are for the old place, so "Open Zad to update"
  if (typeof snap.tz === "string" && snap.tz && tz && snap.tz !== tz) return null;
  const todayKey = keyOf(nowMs);
  const all = snap.days.map(dayView), byDate = Object.fromEntries(all.map(d => [d.date, d]));
  const i = all.findIndex(d => d.date === todayKey);
  // A day is used only with all six times (review A5); today without them is "Open Zad to update"
  if (i < 0 || !usable(all[i])) return null;
  const today = all[i], yesterday = usable(all[i - 1]) ? all[i - 1] : null, tomorrow = usable(all[i + 1]) ? all[i + 1] : null;
  overlay(byDate, pending);
  const L = { ...WIDGET_LABELS, ...(snap.labels || {}) };
  const t = p => today.time(p), fmt = ms => fmtTime(ms, use24);
  const showTimesOnly = !!snap.showTimesOnly && !ignoreTimesOnly;

  // The prayer whose time is in now (same rules as times.currentWindow). Before Fajr it is last night's ʿIshāʾ, or
  // last night's Maghrib while that ʿIshāʾ hasn't begun (it can begin after midnight at high latitudes, review A4).
  let cur = null;
  if (nowMs < t("Fajr")) {
    if (yesterday) cur = nowMs < yesterday.time("Isha") ? { day: yesterday, p: "Maghrib", end: yesterday.time("Isha") } : { day: yesterday, p: "Isha", end: t("Fajr") };
  } else {
    for (let k = PRAYERS.length - 1; k >= 0; k--) {
      const p = PRAYERS[k];
      if (nowMs < t(p)) continue;
      const end = p === "Fajr" ? t("Sunrise") : p === "Isha" ? (tomorrow ? tomorrow.time("Fajr") : 0) : t(PRAYERS[k + 1]);
      if (end > 0 && nowMs < end) cur = { day: today, p, end };
      break;
    }
  }

  // The next prayer to begin (last night's ʿIshāʾ when it begins after midnight, as times.nextPrayer)
  let next = null;
  const np = PRAYERS.find(p => t(p) > nowMs);
  if (yesterday && nowMs < t("Fajr") && yesterday.time("Isha") > nowMs) next = { day: yesterday, p: "Isha" };
  else if (np) next = { day: today, p: np };
  else if (tomorrow) next = { day: tomorrow, p: "Fajr" };

  let mode, action = null;
  if (cur && showTimesOnly) mode = "now";
  else if (cur && cur.day.statusOf(cur.p) == null) { mode = "now"; action = "log"; }
  else if (cur && cur.day.statusOf(cur.p) === "excused" && !cur.day.remember.has(cur.p)) { mode = "now"; action = "remember"; }
  else if (next) mode = "next";
  else return null;

  let focus, countdownTo, countdownLabel;
  if (mode !== "next") {
    const best = cur.p === "Isha" && cur.day.raw.ishaBest && nowMs < cur.day.raw.ishaBest ? cur.day.raw.ishaBest : null;
    focus = { p: cur.p, name: cur.day.name(cur.p), date: cur.day.date, time: cur.day.time(cur.p), end: cur.end, jumuah: cur.day.jumuah(cur.p) };
    countdownTo = best || cur.end;
    countdownLabel = best ? `${L.toMiddle} · ${fmt(best)}` : `${L.left} · ${L.until} ${fmt(cur.end)}`;
  } else {
    focus = { p: next.p, name: next.day.name(next.p), date: next.day.date, time: next.day.time(next.p), end: 0, jumuah: next.day.jumuah(next.p) };
    countdownTo = focus.time;
    countdownLabel = fill(L.begins, focus.name, fmt(focus.time));
  }

  const prayers = PRAYERS.map(p => {
    const s = today.statusOf(p), begun = t(p) <= nowMs;
    const inWindow = cur?.day === today && cur.p === p;
    const state = s || (inWindow ? "now" : begun ? "due" : "upcoming");
    return { p, name: today.name(p), time: t(p), timeLabel: fmt(t(p)), state, sunnah: today.raw.sunnah?.[p] ?? null, focus: focus.date === today.date && focus.p === p, begun, jumuah: today.jumuah(p) };
  });

  // Redraw at the next boundary (any prayer start, sunrise, mid-night, midnight)
  const bounds = [];
  for (const d of snap.days) bounds.push(...Object.values(d.times || {}), d.ishaBest || 0);
  bounds.push(+addDays(parseKey(todayKey), 1));
  const nextChange = Math.min(...bounds.filter(b => b > nowMs), Infinity);

  // The one-tap sunnah chips (see above)
  let chips = null;
  if (cur && !showTimesOnly) {
    const list = cur.day.chips[cur.p] || [];
    let shown = [];
    if (mode === "now" && action === "log") shown = list;
    else if (cur.p === "Isha" && PRAYED_STATUSES.includes(cur.day.statusOf("Isha"))) shown = list.filter(c => c.witr && !c.base);
    if (shown.length) chips = { p: cur.p, date: cur.day.date, name: cur.day.name(cur.p), list: shown.map(({ base, ...c }) => c) };
  }

  const deeds = snap.deeds ? (snap.deeds.date === today.date ? snap.deeds : { ...snap.deeds, done: 0, items: snap.deeds.items.map(x => ({ ...x, done: false })) }) : null;
  const gender = snap.gender === "m" || snap.gender === "f" ? snap.gender : null;
  const buttons = mode === "now" && action === "log" ? widgetButtons(L, { sister: gender === "f", jumuah: focus.jumuah }) : [];
  // The Hijri day begins at Maghrib (owner, 1 Jan 2027; times.hijriDayDate): from today's Maghrib, tomorrow's date
  const hijri = nowMs >= t("Maghrib") && tomorrow?.raw.hijri ? tomorrow.raw.hijri : today.raw.hijri;
  return {
    date: today.date, hijri, mode, action, focus, buttons,
    focusTimeLabel: fmt(focus.time), focusEndLabel: focus.end ? fmt(focus.end) : null,
    countdownTo, countdown: fmtCountdown(countdownTo - nowMs), countdownLabel,
    next: next ? { p: next.p, name: next.day.name(next.p), time: next.day.time(next.p), timeLabel: fmt(next.day.time(next.p)) } : null,
    logTarget: mode !== "next" ? { p: focus.p, date: focus.date } : null,
    gender, sister: gender === "f", excusedToday: today.excused,
    showTimesOnly, ongoingNow: !!snap.ongoingNow, lockDots: !!snap.lockDots,
    sunnahOn: !!snap.sunnahOn, chips,
    prayers,
    prayed: prayers.filter(x => PRAYED_STATUSES.includes(x.state)).length,
    deeds, makeups: snap.makeups,
    nextChange: Number.isFinite(nextChange) ? nextChange : null,
  };
}


/** Deep links the widgets and the app-icon shortcuts open (handled in widget-bridge.js). */
export const deepLink = {
  log: (p, date) => `zad://log?p=${encodeURIComponent(p)}&d=${encodeURIComponent(date)}`,
  today: () => "zad://today",
  open: view => `zad://open?v=${encodeURIComponent(view)}`,
  // App-icon shortcuts (src/shortcuts.js): the Qibla page, and the Qurʾān reader at its saved page
  qibla: () => "zad://qibla",
  read: () => "zad://read",
  // The tasbīh widgets (src/tasbih-widget.js): the counter, on the tasbīh in use
  tasbih: () => "zad://tasbih",
  // The Goals widget (src/goals-widget.js): Progress → Goals, or one goal's page
  goals: (id = "") => `zad://goals${id ? `?id=${encodeURIComponent(id)}` : ""}`,
  // Android voice (src/voice.js voiceTarget): opens the log sheet of p (one of the five), or of the prayer whose time
  // is in now (Today when none is). It never logs by itself: any app can open a link.
  voice: (p = null, congregation = false) => {
    const q = [p ? `p=${encodeURIComponent(p)}` : "", congregation ? "c=1" : ""].filter(Boolean).join("&");
    return `zad://voice${q ? "?" + q : ""}`;
  },
};

/** A spoken or typed prayer name ("ʿAsr", "zuhr", "Isha", "Asr") as its key, or null. */
const SPOKEN = { fajr: "Fajr", dhuhr: "Dhuhr", zuhr: "Dhuhr", zohr: "Dhuhr", duhr: "Dhuhr", asr: "Asr", maghrib: "Maghrib", magrib: "Maghrib", isha: "Isha", esha: "Isha" };
const squash = s => String(s || "").normalize("NFD").replace(/[^a-zA-Z]/g, "").toLowerCase();
export function prayerFromSpeech(s) { return SPOKEN[squash(s)] || null; }

/**
 * Names an assistant may pass to zad://feature?name=… (the Android "open app feature" capability in
 * res/xml/shortcuts.xml), matched without case, marks or spaces: the link each stands for.
 */
const FEATURES = {
  qibla: { kind: "qibla" }, qiblafinder: { kind: "qibla" },
  read: { kind: "read" }, quran: { kind: "read" }, continuereading: { kind: "read" }, reading: { kind: "read" },
  makeups: { kind: "open", view: "makeups" }, qada: { kind: "open", view: "makeups" },
  today: { kind: "today" }, prayers: { kind: "today" },
  log: { kind: "voice", p: null, congregation: false }, logprayer: { kind: "voice", p: null, congregation: false },
  logmyprayer: { kind: "voice", p: null, congregation: false },
};
function featureLink(name) {
  const k = squash(name);
  if (FEATURES[k]) return { ...FEATURES[k] };
  // "log asr", "Log ʿAsr in congregation", "asr"
  const m = /^(?:log)?(?:my)?([a-z]+?)(?:(?:in|with)(?:congregation|jamaah|jamaat|jamat))?$/.exec(k);
  const p = m && SPOKEN[m[1]];
  return p ? { kind: "voice", p, congregation: k !== m[1] && /(congregation|jamaah|jamaat|jamat)$/.test(k) } : null;
}

/**
 * Parse a zad:// URL. Returns { kind: "log", p, date } | { kind: "today" } | { kind: "open", view } |
 * { kind: "qibla" } | { kind: "read" } | { kind: "tasbih" } | { kind: "goals", id ("" or a goal id) } |
 * { kind: "voice", p: "Asr" | null, congregation } | null.
 * zad://feature?name=… (an assistant's "open app feature") becomes one of those.
 * Only well-formed values pass (the prayer must be one of the five, the date YYYY-MM-DD).
 */
export function parseDeepLink(url) {
  let u;
  try { u = new URL(url); } catch (e) { return null; }
  if (u.protocol !== "zad:") return null;
  // zad://log?... parses with host "log" (path empty); be lenient about zad:log or zad:///log too
  const what = (u.host || u.pathname.replace(/^\/+/, "")).toLowerCase();
  if (what === "log") {
    const p = u.searchParams.get("p"), date = u.searchParams.get("d");
    if (!PRAYERS.includes(p) || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return null;
    return { kind: "log", p, date };
  }
  if (what === "today") return { kind: "today" };
  if (what === "qibla") return { kind: "qibla" };
  if (what === "read") return { kind: "read" };
  if (what === "tasbih") return { kind: "tasbih" };
  if (what === "goals") {
    const id = u.searchParams.get("id") || "";
    return { kind: "goals", id: /^[A-Za-z0-9_-]{1,40}$/.test(id) ? id : "" };
  }
  if (what === "voice") {
    const raw = u.searchParams.get("p") || "", p = PRAYERS.includes(raw) ? raw : prayerFromSpeech(raw);
    if (raw && !p) return null;
    return { kind: "voice", p, congregation: u.searchParams.get("c") === "1" };
  }
  if (what === "feature") return featureLink(u.searchParams.get("name"));
  if (what === "open") {
    const view = u.searchParams.get("v") || "home";
    return /^[a-z]+$/.test(view) ? { kind: "open", view } : null;
  }
  return null;
}

import { Capacitor } from "@capacitor/core";
import { isNative } from "./platform.js";
import { PRAYERS, dkey, addDays, fmt12 } from "./util.js";
import { getDay, statusOf, amalForDay, genderOf } from "./store.js";
import { timesFor, windowEnd, ishaBestBefore, madeUpDeadline } from "./times.js";
import { seerahFor } from "./reflections.js";
import { NOTIFY, PRAYER_NAME, prayerName } from "./strings.js";
import { isOn, toolVisible } from "./features.js";
import { goalReminders } from "./goals.js";
import { settingsOf as tbSettings, setsDone, dayKey as tbDayKey } from "./tasbih.js";
import { ramadanInfo, ramadanOn, ramadanSettings, suhoorEnd, previewOn } from "./ramadan.js";
import { line } from "./ramadan-content.js";
import { RAMADAN } from "./strings.js";

const DAYS_AHEAD = 7;
/** Whether prayer `p` on `date` shows as Jumuʿah (exactly prayerName's rule: Zuhr, a Friday, settings.jumuah on). */
const isJumuahName = (p, date, jumuah) => prayerName(p, { date, jumuah }) === PRAYER_NAME.Jumuah;

/*
 * One-tap buttons on the reminders. The prayer-time one ("ʿAsr time"): brothers (and "prefer not to say") get
 * Jamāʿah (logs in congregation; "In congregation" was too long on the notification bar, 31 Dec 2026) and On time,
 * sisters On time. The before-it-ends one ("ʿAsr window ends in 15 min", 24 Dec 2026): On time for everyone (no
 * Jamāʿah near the end). On Jumuʿah (Zuhr on a Friday with Jumuʿah on, the rule of prayerName and today.isJumuahRow;
 * brothers by default, a sister only when she turned it on) both reminders get Jumuʿah (logs congregation) and Prayed
 * Zuhr (logs on time), as the app's own Jumuʿah row (tap: congregation; "Prayed Zuhr instead" in its sheet), and
 * Snooze while one fits (ACTION_TYPES.j / js). A button logs through the pending-log rules (pending.js:
 * not before the prayer began, day.first stamped, the same id never twice). An excused day has no reminders at all,
 * so no log buttons either (planNotifications).
 * Since 31 Dec 2026 a log button never opens the app: it logs quietly in the background, the way a widget does.
 * The native side queues the log (the pending-log queue, merged on the next open, or at once when Zad is running:
 * "pendingChanged"), takes away every other reminder of that prayer, showing or still to come (its snoozed copy and
 * the before-it-ends one too: the reminder map, reminderMap), and redraws the widgets and the Now notification.
 * Android: the buttons are broadcasts (widget/ReminderSnooze.java builds them, widget/LogActionReceiver.java handles
 * them; armSnooze gets every reminder with buttons). iOS: background actions (foreground: false), handled by ZadSnooze
 * in ZadWidgetsPlugin.swift. The queue entry's id is actionEntry's, so a tap can never apply twice.
 * onAction stays for the cases where the plugin still opens the app for one (Android: a reminder it built itself,
 * after a restart before the re-arm): it applies the log straight away and takes the prayer's other reminders still
 * showing (deliveredFor); the scheduled ones go with the reschedule the log triggers.
 */
export const NOTIFY_ACTION = {
  congregation: NOTIFY.jamaahAction, ontime: NOTIFY.onTimeAction, snooze: NOTIFY.snoozeAction,
  // on Jumuʿah: the same two statuses (congregation / ontime), their own titles
  jumuah: NOTIFY.jumuahAction, prayedZuhr: NOTIFY.prayedZuhrAction,
};
export const ACTION_TYPES = {
  m: "zad-prayer-m", // Jamāʿah, On time
  f: "zad-prayer-f", // On time
  ms: "zad-prayer-m-s", // Jamāʿah, On time, Snooze 10 min (other lengths: snoozeTypes)
  fs: "zad-prayer-f-s", // On time, Snooze 10 min
  pre: "zad-pre", // the before-window-ends reminder: On time
  pres: "zad-pre-s", // the before-window-ends reminder: On time, Snooze 10 min (until 24 Dec 2026: Snooze only)
  j: "zad-jumuah", // both Jumuʿah reminders (31 Dec 2026): Jumuʿah, Prayed Zuhr
  js: "zad-jumuah-s", // both Jumuʿah reminders: Jumuʿah, Prayed Zuhr, Snooze 10 min
};
/**
 * The snooze types for a length: { ms, fs, pres, js }. Each length has its own ids, as the button's title is fixed when
 * a type is registered: 10 min keeps the original ids ("zad-prayer-m-s"), the others add the minutes ("zad-prayer-m-s15").
 */
export function snoozeTypes(min = SNOOZE.min) {
  const sfx = min === SNOOZE.min ? "" : String(min);
  return { ms: ACTION_TYPES.ms + sfx, fs: ACTION_TYPES.fs + sfx, pres: ACTION_TYPES.pres + sfx, js: ACTION_TYPES.js + sfx };
}
/**
 * Every type, all snooze lengths at once (24). Registering all of them up front means a change of length never has to
 * re-register: a reminder already posted or scheduled with the old length keeps its type, so its button still says
 * "Snooze 10 min" and does 10 min (extra.snooze.ms), and so does its snoozed copy. Registering only the current length
 * would take the buttons off those (iOS replaces the whole set of categories on each registration). The Jumuʿah
 * types are always in the set too, whatever the day, the setting or the gender, for the same reason.
 */
export function actionTypes() {
  // No button opens the app (31 Dec 2026: the log buttons neither). iOS runs them in the background (ZadSnooze in
  // ZadWidgetsPlugin.swift: a log is queued for the app to merge); Android handles them natively
  // (widget/ReminderSnooze.java, LogActionReceiver.java). requiresAuthentication stays off: a log only queues.
  // The Jumuʿah buttons keep the ids congregation / ontime: only their titles differ (what is logged doesn't).
  const btn = (id, title) => ({ id, title, foreground: false });
  const cong = btn("congregation", NOTIFY_ACTION.congregation), ontime = btn("ontime", NOTIFY_ACTION.ontime);
  const jum = btn("congregation", NOTIFY_ACTION.jumuah), zuhr = btn("ontime", NOTIFY_ACTION.prayedZuhr);
  const out = [
    { id: ACTION_TYPES.m, actions: [cong, ontime] },
    { id: ACTION_TYPES.f, actions: [ontime] },
    { id: ACTION_TYPES.pre, actions: [ontime] },
    { id: ACTION_TYPES.j, actions: [jum, zuhr] },
    // the make-up nudge (no buttons): a type only for its hidden-preview text (review B3)
    { id: NUDGE_TYPE, actions: [] },
  ];
  for (const min of SNOOZE_MINS) {
    const snooze = btn("snooze", NOTIFY_ACTION.snooze(min)), t = snoozeTypes(min);
    out.push({ id: t.ms, actions: [cong, ontime, snooze] }, { id: t.fs, actions: [ontime, snooze] }, { id: t.pres, actions: [ontime, snooze] },
      { id: t.js, actions: [jum, zuhr, snooze] });
  }
  // iOS, previews hidden on the lock screen: a neutral line instead of the text (the title is hidden too)
  return out.map(x => ({ ...x, iosHiddenPreviewsBodyPlaceholder: NOTIFY.pubBody }));
}
/** The action type for a prayer-time notification: sisters get On time only (Jumuʿah: pluginNotification, n.jumuah). */
export const actionTypeFor = S => (genderOf(S) === "f" ? ACTION_TYPES.f : ACTION_TYPES.m);

/*
 * Snooze (Batch B, 8 Dec 2026; its length chosen in Settings → Reminders since 24 Dec 2026: settings.snoozeMin, 5, 10,
 * 15, 20 or 30 min, 10 if unset). The button re-posts the same reminder that many minutes later ("Snooze 15 min"), once
 * per tap; the new one can be snoozed again. It never goes past the prayer's end:
 * - the button is offered only while a snooze still fits: the reminder's time + the length is at least 5 min before
 *   the window ends (canSnooze). So with 10 min the before-it-ends reminder has it at "15 min" and "30 min", not at
 *   "5" or "10"; without it, it still has On time;
 * - a tap fires the new one at the earlier of now + the length and 5 min before the end; with under a minute left for
 *   that (tapped in the last ~6 minutes) it only puts the reminder away. The native code applies this at tap time
 *   from extra.snooze: { id, end, ms, margin, alt, title }, so the length is the one the reminder was made with; once
 *   no further snooze fits, the copy gets the buttons without Snooze (alt: the prayer-time ones, On time alone, or on
 *   Jumuʿah Jumuʿah and Prayed Zuhr).
 * A new length reaches the reminders with the reschedule every settings change makes (and on a second phone with the
 * reschedule after the backup brings the setting over); see actionTypes for the ones already made.
 * The snoozed reminder has one id per prayer and day (snoozeId, 6000-6499; 6000-6999 reserved), so a second snooze
 * replaces the first and nothing piles up. It is in the reminder map (a widget, tile or Siri log cancels it) and a
 * reschedule keeps it while that prayer is unlogged and its window open (snoozesToKeep).
 */
export const SNOOZE = { min: 10, marginMin: 5, base: 6000, span: 50 };
/** The lengths Settings offers (minutes). */
export const SNOOZE_MINS = [5, 10, 15, 20, 30];
/** The chosen length in minutes (settings.snoozeMin): one of SNOOZE_MINS, else 10. */
export const snoozeMinOf = st => (SNOOZE_MINS.includes(+st?.snoozeMin) ? +st.snoozeMin : SNOOZE.min);
/** The snoozed reminder's id for a prayer on a day ("YYYY-MM-DD"): 6000 + (day number mod 50) * 10 + prayer index. */
export function snoozeId(date, p) {
  const [y, m, d] = date.split("-").map(Number);
  const day = Math.floor(Date.UTC(y, m - 1, d) / 864e5);
  return SNOOZE.base + (day % SNOOZE.span) * 10 + PRAYERS.indexOf(p);
}
export const isSnoozeId = id => Number.isInteger(id) && id >= SNOOZE.base && id < SNOOZE.base + 1000;
/** Whether a reminder at `at` can offer Snooze: `min` more minutes still end 5 minutes before the window does. */
export const canSnooze = (at, end, min = SNOOZE.min) => +at + min * 60000 <= +end - SNOOZE.marginMin * 60000;

/**
 * Every notification the settings ask for over the next week, given what's already logged.
 * A prayer that already has a status (including "excused", which an excused day gives every prayer) gets no reminder,
 * nor does any prayer on a day excused mode will flag (from S.excusedMode.since on: the mode flags each day only once
 * the app sees it, so a day ahead isn’t flagged yet; the widgets and Siri read the mode the same way). So an excused
 * day never shows a log button.
 * Ids: 1000+ prayer time, 2000+ before-window-ends, 3000+ evening check-in, 4000+ Friday seerah, 5000+ make-up nudge,
 * 6000-6999 reserved for snoozed reminders (made on the phone, never planned here: snoozeId), 7000+ personal goals,
 * 8500+ the tasbīh reminder (tasbihReminders).
 * 8000-8399 Ramadan (ramadanReminders). On iOS the soonest 60 are kept, so the nearer days always win.
 * 3990 "Open Zad to keep your reminders coming" (keepComing, added by the schedule after the last one).
 * The plan starts with yesterday (review A1): rescheduled between midnight and Fajr, last night's ʿIshāʾ still has its
 * "ends in 15 min" (and, at high latitudes, even its prayer-time reminder after midnight). The prayer ids are
 * 1000 / 2000 / 5000 + slot * 10 + the prayer's index, slot 0 = today … 6, and 7 = yesterday (so at most 1074, 2074, 5074).
 */
export function planNotifications(S, now = new Date()) {
  // rOn: no Ramadan reminders while the hidden preview is on: its dates are pretend (this app run only)
  const st = S.settings, out = [], jumuah = st.jumuah !== false, min = snoozeMinOf(st), since = S.excusedMode?.since, rOn = ramadanOn(S) && !previewOn();
  // excused now (today flagged, or excused mode on): last night's ʿIshāʾ gets no reminder either
  const excusedNow = !!getDay(S, dkey(now)).excused || (!!since && dkey(now) >= since);
  for (let i = excusedNow ? 0 : -1; i < DAYS_AHEAD; i++) {
    const date = addDays(now, i), slot = i < 0 ? DAYS_AHEAD : i; // yesterday takes the slot after the last day
    const t = timesFor(date, st);
    const day = getDay(S, dkey(date));
    const statusIn = p => statusOf(day, p) || (since && dkey(date) >= since ? "excused" : null);
    PRAYERS.forEach((p, pi) => {
      const status = statusIn(p);
      const logged = !!status;
      const name = prayerName(p, { date, jumuah });
      const end = windowEnd(date, p, st, t);
      // end / sid / min / snooze: the window's end, the snoozed copy's id, the snooze length, and whether Snooze is
      // offered (canSnooze). jumuah: Zuhr shows as Jumuʿah (prayerName's rule), so both reminders' buttons read
      // Jumuʿah and Prayed Zuhr (pluginNotification), for everyone it shows for.
      const snz = { end: end.getTime(), sid: snoozeId(dkey(date), p), min, ...(isJumuahName(p, date, jumuah) ? { jumuah: true } : {}) };
      if (st.prayerAlerts && t[p] > now && !logged) {
        // p / date: what the notification's buttons log (actionTypeFor)
        const log = { p, date: dkey(date) }, more = { log, ...snz, snooze: canSnooze(t[p], end, min) };
        // ʿIshāʾ says when it is best prayed by, unless there is no such time (high latitudes in summer: review A10)
        const best = p === "Isha" ? ishaBestBefore(date, st) : null;
        if (best) out.push({ id: 1000 + slot * 10 + pi, at: t[p], title: NOTIFY.begunTitle(name), body: NOTIFY.bestBeforeBody(fmt12(best)), ...more });
        else if (p === "Isha") out.push({ id: 1000 + slot * 10 + pi, at: t[p], title: NOTIFY.begunTitle(name), body: NOTIFY.prayerBody(name), ...more });
        else out.push({ id: 1000 + slot * 10 + pi, at: t[p], title: NOTIFY.prayerTitle(name), body: NOTIFY.prayerBody(name), ...more });
      }
      if (st.preQada && !logged) {
        const at = new Date(end.getTime() - st.leadMin * 60000);
        // prayer: which prayer it is about (reminderMap) and what its On time logs (the same for brothers and sisters:
        // no Jamāʿah near the end; on Jumuʿah, Jumuʿah and Prayed Zuhr). Snoozed, its title counts the minutes left
        // again ("ends in {m} min", filled in on the phone at the tap). Never before the prayer begins (a window
        // shorter than the lead time, at high latitudes in summer).
        if (at > now && at > t[p]) out.push({ id: 2000 + slot * 10 + pi, at, title: NOTIFY.preTitle(name, st.leadMin), body: NOTIFY.preBody(name), prayer: { p, date: dkey(date) },
          ...snz, snooze: canSnooze(at, end, min), snoozeTitle: NOTIFY.preTitle(name, "{m}") });
      }
      // Make-up nudge: a prayer logged as Missed can still be marked Made up until the next Fajr
      if (st.makeupNudge !== false && isOn(S, "makeups") && status === "missed" && p !== "Isha") {
        const deadline = madeUpDeadline(date, st);
        const nine = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 21, 0);
        const at = new Date(Math.max(nine.getTime(), end.getTime() + 15 * 60000));
        // pub: what a locked screen shows instead (review B3: "Still time to make up ʿAsr" says a prayer was missed)
        if (at > now && at < new Date(deadline.getTime() - 30 * 60000))
          out.push({ id: 5000 + slot * 10 + pi, at, title: NOTIFY.nudgeTitle(name), body: NOTIFY.nudgeBody(name, fmt12(deadline)), pub: { title: NOTIFY.pubTitle, body: NOTIFY.pubBody } });
      }
    });
    if (i < 0) continue; // yesterday: only last night's prayer reminders (its check-in and sīrah moment are past)
    const rm = rOn ? ramadanInfo(date) : null;
    const excusedDay = !!day.excused || (!!since && dkey(date) >= since);
    if (st.evening) {
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 21, 30);
      const key = dkey(date);
      // a Ramadan day whose fast isn't logged yet: the same check-in, "Log today's fast and prayers" (spec §7); not on
      // an excused day (no fast to keep)
      const fastOpen = !!rm?.day && !day.fast && !excusedDay;
      const unlogged = PRAYERS.filter(p => !statusIn(p)).length + amalForDay(S, key).filter(a => !day.amal[a.id]?.done).length + (fastOpen ? 1 : 0);
      if (at > now && unlogged) out.push({ id: 3000 + i, at, title: NOTIFY.eveningTitle, body: fastOpen ? RAMADAN.eveningFastBody : NOTIFY.eveningBody });
    }
    if (rm) out.push(...ramadanReminders(S, date, i, t, rm, now, excusedDay));
    // Friday sīrah moment: Settings → Reminders → "Friday sīrah moment" (settings.seerahNotify, on unless switched off)
    if (st.seerahNotify !== false && date.getDay() === 5) {
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 9, 0);
      if (at > now) out.push({ id: 4000 + i, at, title: NOTIFY.seerahTitle, body: seerahFor(date) });
    }
  }
  // Personal goals with a reminder time (src/goals.js goalReminders): ids 7000+, at most 3 a day, none on a day the
  // goal is paused, excused or already met. They count toward the same budget (iOS keeps the soonest 60).
  try { out.push(...goalReminders(S, now, DAYS_AHEAD)); } catch (e) { console.warn("notify: goal reminders", e); }
  try { out.push(...tasbihReminders(S, now, DAYS_AHEAD)); } catch (e) { console.warn("notify: tasbih reminder", e); }
  return out;
}

/*
 * Ramadan (src/ramadan.js; Settings → Ramadan, settings.ramadan): ids 8000+ (6000-6999 are the snoozed reminders).
 *   8000 + i  suhūr ends: 30 min before it ends on a fast day       suhoorAlert (off by default); it ends at Fajr, or at
 *             Fajr less the suhūr margin (settings.ramadan.suhoorMargin, ramadan.js suhoorEnd)
 *   8100 + i  iftār: at Maghrib on a fast day                        iftarAlert (on)
 *   8200 + i  an odd night of the last ten: 30 min after ʿIshāʾ       oddNights (on)
 *   8300      Sadaqat al-Fitr: day 27 at 10:00, once                  only with its reviewed text (src/ramadan-content.js)
 * No suhūr or iftār reminder on an excused day (hayd / nifās: no fast to keep); the odd nights stay (duʿāʾ and dhikr
 * are open to her). The titles and bodies never say why. Plain words only; a reviewed line replaces the body once the
 * scholar approves it. Ramadan mode Off: none; the hidden preview on (ramadan.previewOn): none either, its dates are
 * pretend. A committee's decision reschedules (cloud.refreshHijriCommittee).
 */
export const RAMADAN_IDS = { suhoor: 8000, iftar: 8100, odd: 8200, fitr: 8300 };
function ramadanReminders(S, date, i, t, rm, now, excused) {
  const r = ramadanSettings(S), out = [];
  if (rm.day && !excused) {
    // suhūr ends at Fajr, or earlier by the suhūr margin (Fajr and its own reminders never move)
    const end = suhoorEnd(t.Fajr, S), sAt = new Date(end.getTime() - 30 * 60000);
    if (r.suhoorAlert && sAt > now) out.push({ id: RAMADAN_IDS.suhoor + i, at: sAt, title: RAMADAN.nSuhoorTitle(fmt12(end)), body: line("suhoorBody") || (r.suhoorMargin ? RAMADAN.nSuhoorBodyMargin : RAMADAN.nSuhoorBody) });
    if (r.iftarAlert && t.Maghrib > now) out.push({ id: RAMADAN_IDS.iftar + i, at: t.Maghrib, title: RAMADAN.nIftarTitle, body: line("iftarBody") || RAMADAN.nIftarBody });
  }
  if (r.oddNights && rm.oddNight) {
    const oAt = new Date(t.Isha.getTime() + 30 * 60000);
    if (oAt > now) out.push({ id: RAMADAN_IDS.odd + i, at: oAt, title: RAMADAN.nOddTitle(rm.night), body: line("oddNightBody") || RAMADAN.nOddBody });
  }
  if (rm.day === 27 && line("fitrBody")) {
    const fAt = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 10, 0);
    if (fAt > now) out.push({ id: RAMADAN_IDS.fitr, at: fAt, title: RAMADAN.nFitrTitle, body: line("fitrBody") });
  }
  return out;
}

/**
 * The tasbīh counter's daily reminder (1 Jan 2027, opt-in: settings.tasbih.remind "HH:MM", set in the counter's
 * settings): one "Tasbīh" notification a day at that time, ids 8500+ (a day each). None while the Adhkār tool is
 * hidden, and none on a day whose tasbīh day (tasbih.dayKey of the reminder's own time) already has a set done (the
 * reschedule after each commit takes it away): a set said after midnight, before Fajr, belongs to the night before
 * and leaves today's reminder alone. Excused days too (dhikr). A tap opens the counter (extra.open, onAction).
 */
export function tasbihReminders(S, now = new Date(), days = DAYS_AHEAD) {
  const at0 = tbSettings(S).remind;
  if (!at0 || !toolVisible(S, "adhkar")) return [];
  const [h, m] = at0.split(":").map(Number), out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(now, i), at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m);
    if (at <= now || setsDone(S, tbDayKey(S, at), now).length > 0) continue;
    out.push({ id: TASBIH_REMINDER_BASE + i, at, title: NOTIFY.tasbihTitle, body: NOTIFY.tasbihBody, open: "tasbih" });
  }
  return out;
}
export const TASBIH_REMINDER_BASE = 8500;

/**
 * The reminders about each prayer, { "YYYY-MM-DD|Fajr": [ids] }: the prayer-time and before-it-ends ones.
 * The phone keeps it (ZadWidgets.setReminders) so a one-tap log from a widget, the tile or the "Now" notification
 * cancels that prayer's reminders straight away, without waiting for the app to open and reschedule.
 */
export function reminderMap(list, slots = []) {
  const out = {};
  for (const n of list) {
    const k = n.log || n.prayer;
    if (k) (out[`${k.date}|${k.p}`] ||= []).push(n.id);
  }
  // A snoozed reminder may exist for any prayer still open (snoozeSlots); cancelling an id that isn't there is harmless
  for (const s of slots) {
    const ids = (out[`${s.date}|${s.p}`] ||= []);
    if (!ids.includes(s.id)) ids.push(s.id);
  }
  return out;
}

/**
 * The prayers a snoozed reminder may belong to: every unlogged prayer whose window hasn't ended, from last night's
 * ʿIshāʾ to the end of the plan. { date, p, id (snoozeId), end (ms) }.
 */
export function snoozeSlots(S, now = new Date()) {
  const st = S.settings, out = [];
  for (let i = -1; i < DAYS_AHEAD; i++) {
    const date = addDays(now, i), key = dkey(date), t = timesFor(date, st), day = getDay(S, key);
    for (const p of PRAYERS) {
      if (statusOf(day, p)) continue;
      const end = windowEnd(date, p, st, t);
      if (end > now) out.push({ date: key, p, id: snoozeId(key, p), end: end.getTime() });
    }
  }
  return out;
}

/**
 * Of the pending notifications, the snoozed reminders a reschedule keeps: their prayer is still unlogged and its window
 * open (the slot's id, day and prayer all match, so an id reused 50 days on can't pass), and their kind of reminder is
 * still on (review A15: extra.kind "prayer" needs prayerAlerts, "pre" needs preQada; one made before kinds were
 * recorded needs either). Everything else is cancelled.
 */
export function snoozesToKeep(pending, slots, settings = null) {
  const on = k => !settings || (k === "prayer" ? !!settings.prayerAlerts : k === "pre" ? !!settings.preQada : !!(settings.prayerAlerts || settings.preQada));
  return (pending || []).filter(n => isSnoozeId(n?.id) && slots.some(s => s.id === n.id && s.date === n.extra?.date && s.p === n.extra?.p) && on(n.extra?.kind));
}

/**
 * Review A13: the reminders are planned a week ahead (iOS keeps only the soonest 60, about 4–5 days), so they would
 * stop without a word if Zad isn't opened. One quiet note after the last one asks to open Zad (id 3990). Null when
 * there is nothing planned. On Android it goes to the quiet channel (zad_quiet, made natively); on iOS it is passive.
 */
export const KEEP_COMING_ID = 3990;
export function keepComing(list) {
  const last = (list || []).reduce((m, n) => (!m || n.at > m.at ? n : m), null);
  if (!last) return null;
  return { id: KEEP_COMING_ID, at: new Date(+last.at + 10 * 60000), title: NOTIFY.keepTitle, body: NOTIFY.keepBody, quiet: true };
}

/**
 * What @capacitor/local-notifications schedules for a planned reminder (typeId: actionTypeFor(S)). Both prayer
 * reminders carry the prayer and day their buttons log (extra.p / extra.date); with Snooze, the snooze types of the
 * reminder's length (n.min, snoozeTypes). Jumuʿah (n.jumuah, either reminder, brother or sister): Jumuʿah and
 * Prayed Zuhr, with Snooze while one fits, and the same two once none fits (alt).
 */
/*
 * Android channels (review C5): the prayer reminders (both kinds, and their snoozed copies, which copy the JSON) go to
 * "Prayer reminders" (zad_prayer), made natively in ZadWidgetsPlugin.load() with the settings the user gave the
 * plugin's old "Default" channel; the keep-coming note goes to a quiet one (zad_quiet). The rest stay on "default".
 * iOS ignores channelId.
 */
export const CHANNEL = { prayer: "zad_prayer", quiet: "zad_quiet" };
/** What a locked screen shows instead of a reminder's text (iOS: hiddenPreviewsBodyPlaceholder; Android: extra.pub). */
export const NUDGE_TYPE = "zad-nudge";
export function pluginNotification(n, typeId, exact) {
  const out = { id: n.id, title: n.title, body: n.body, schedule: { at: n.at, allowWhileIdle: true }, isExactNotification: exact, iconColor: "#0F3D2E" };
  const min = SNOOZE_MINS.includes(n.min) ? n.min : SNOOZE.min, st = snoozeTypes(min);
  let alt = null;
  const k = n.log || n.prayer;
  // kind: which setting the reminder belongs to (snoozesToKeep); end: its prayer's end, so Android takes it down then (A7)
  if (k) { out.extra = { p: k.p, date: k.date, kind: n.log ? "prayer" : "pre", ...(Number.isFinite(n.end) ? { end: n.end } : {}) }; out.channelId = CHANNEL.prayer; }
  else if (n.open) out.extra = { open: n.open }; // a tap opens that screen (onAction): the tasbīh reminder
  if (n.pub) { out.extra = { ...(out.extra || {}), pub: n.pub }; if (!k) out.actionTypeId = NUDGE_TYPE; }
  if (n.quiet) { out.channelId = CHANNEL.quiet; out.interruptionLevel = "passive"; }
  if (k && n.jumuah) {
    out.actionTypeId = n.snooze ? st.js : ACTION_TYPES.j;
    alt = ACTION_TYPES.j;
  } else if (n.log) {
    out.actionTypeId = n.snooze ? (typeId === ACTION_TYPES.f ? st.fs : st.ms) : typeId;
    alt = typeId;
  } else if (n.prayer) {
    // the before-it-ends reminder: On time, and Snooze while one fits
    out.actionTypeId = n.snooze ? st.pres : ACTION_TYPES.pre;
    alt = ACTION_TYPES.pre;
  }
  // alt: the buttons once no further snooze fits. title: the snoozed copy's title, "{m}" = minutes left.
  if (n.snooze && out.extra) out.extra.snooze = { id: n.sid, end: n.end, ms: min * 60000, margin: SNOOZE.marginMin * 60000, alt, ...(n.snoozeTitle ? { title: n.snoozeTitle } : {}) };
  return out;
}

let widgetsPlugin = null;
// Never return the plugin from an async function: awaiting it would call its "then" (a missing native method)
async function loadWidgets() {
  if (!widgetsPlugin) { const { registerPlugin } = await import("@capacitor/core"); widgetsPlugin = registerPlugin("ZadWidgets"); }
}
async function shareReminders(list, slots) {
  try {
    await loadWidgets();
    await widgetsPlugin.setReminders({ json: JSON.stringify(reminderMap(list, slots)) });
  } catch (e) { console.warn("notify", e); } // an older native build without setReminders: the app's reschedule still catches up
}

let timer = null, lastS = null, actionsReady = null;
/** Reschedule all local notifications (Android). Debounced; no-op on the web. */
export function reschedule(S) {
  if (!isNative() || !S.profile.onboarded) return; // don't ask for notification permission mid-onboarding
  lastS = S;
  listenForActions();
  clearTimeout(timer);
  timer = setTimeout(() => runSchedule(S), 800);
}

/**
 * Reset all data (src/reset.js): cancel every reminder still to come (snoozed copies included) and take down the ones
 * already shown, so nothing from the old record fires or logs before set-up is done again (reschedule waits for it).
 * The reminder map the widgets use is cleared natively (ZadWidgets.clear).
 */
export async function cancelAllReminders() {
  if (!isNative()) return;
  clearTimeout(timer); timer = null; lastS = null;
  if (running) await running.catch(() => {}); // a schedule under way finishes first, then everything goes
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const pending = (await LocalNotifications.getPending()).notifications || [];
    if (pending.length) await LocalNotifications.cancel({ notifications: pending.map(n => ({ id: n.id })) });
    await LocalNotifications.removeAllDeliveredNotifications();
  } catch (e) { console.warn("notify", e); }
}

/*
 * One schedule at a time. Two overlapping runs could each miss the other's new reminders when cancelling, so a
 * reminder for a prayer logged meanwhile (from a widget, say) survived. A call during a run runs once more after it.
 */
let running = null, again = false;
function runSchedule(S) {
  if (running) { again = true; return; }
  running = (async () => {
    do { again = false; await doSchedule(S).catch(e => console.warn("notify", e)); } while (again);
  })().finally(() => { running = null; });
}

async function doSchedule(S) {
  // Logs made from a widget, the tile, Siri or a notification while Zad was closed first, so a prayer logged there
  // doesn't get its "has begun" / "ends soon" reminders back (pending.js is loaded lazily, as it loads the app)
  try { await (await import("./pending.js")).mergePendingLogs(S); } catch (e) { console.warn("notify", e); }
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  // Only check (review C4: this asked on every reschedule on Android 13+). Set-up asks once; after that Settings →
  // Reminders shows "Notifications are off" and asks on a tap, and so does turning a reminder on.
  const perm = await LocalNotifications.checkPermissions();
  if (perm.display !== "granted") return;
  const now = new Date(), platform = Capacitor.getPlatform();
  const pending = (await LocalNotifications.getPending()).notifications || [];
  // A snoozed reminder stays while its prayer is unlogged and open and its kind is still on; the rest is planned afresh
  const slots = snoozeSlots(S, now), keep = new Set(snoozesToKeep(pending, slots, S.settings).map(n => n.id));
  const drop = pending.filter(n => !keep.has(n.id));
  if (drop.length) await LocalNotifications.cancel({ notifications: drop.map(n => ({ id: n.id })) });
  let list = planNotifications(S, now);
  // iOS keeps at most 64 pending notifications; keep the soonest (the rest are scheduled on a later open), one place
  // left for the keep-coming note
  if (platform === "ios") list = list.sort((a, b) => a.at - b.at).slice(0, Math.max(0, 59 - keep.size));
  await shareReminders(list, slots);
  if (!list.length) return;
  const more = keepComing(list);
  if (more) list.push(more);
  const typeId = actionTypeFor(S);
  try { await registerActions(LocalNotifications); } catch (e) { console.warn("notify", e); }
  // Exact alarms are off by default on Android 14+. Asking for them on every schedule would open the
  // "Alarms & reminders" screen each time, so set-up offers it once (views/onboarding.js) and Settings → Reminders
  // keeps a row for it; exact timing is used only when it's allowed. Otherwise the plugin's own alarms (the reminders
  // without buttons) are inexact (setAndAllowWhileIdle: the system may batch them, at worst much later), and the
  // reminders with buttons, re-armed natively (ReminderSnooze), get a 10-minute window (setWindow, review A9).
  const exact = await exactAlarmsAllowed(LocalNotifications);
  await LocalNotifications.schedule({ notifications: list.map(n => pluginNotification(n, typeId, exact)) });
  // Android: the plugin's buttons always open the app, so the native side re-arms every reminder with buttons (Snooze,
  // Jamāʿah / Jumuʿah, On time / Prayed Zuhr) with ones that don't (widget/ReminderSnooze.java). Their look and tap stay the plugin's.
  if (platform === "android") {
    const ids = list.filter(armed).map(n => n.id);
    try { await loadWidgets(); await widgetsPlugin.armSnooze({ ids }); } catch (e) { console.warn("notify", e); } // older native build: the buttons open the app (onAction)
  }
}

/**
 * Whether the Android side rebuilds a planned reminder (armSnooze): the two prayer reminders (their buttons, and a
 * lock-screen version without them, B4), and the make-up nudge (its neutral lock-screen version, pub, B3).
 */
export const armed = n => !!(n.log || n.prayer || n.pub);

// Once per app run: every type, all snooze lengths (actionTypes), so a new length needs only the reschedule
let registered = false;
async function registerActions(LocalNotifications) {
  if (registered) return;
  await LocalNotifications.registerActionTypes({ types: actionTypes() });
  registered = true;
}

/**
 * Listen for the notification buttons once (on start: the plugin keeps an action that launched the app until a
 * listener is added). A plain tap ("tap") just opens the app as before.
 */
function listenForActions() {
  if (actionsReady) return;
  actionsReady = (async () => {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    await registerActions(LocalNotifications).catch(e => console.warn("notify", e));
    await LocalNotifications.addListener("localNotificationActionPerformed", a => {
      onAction(a).catch(e => console.warn("notify", e));
    });
  })().catch(e => { actionsReady = null; console.warn("notify", e); });
}

/** The log a button asks for: { date, p, status } or null (a plain tap, or not one of ours). */
export function actionLog(a) {
  const status = a?.actionId, x = a?.notification?.extra;
  if (status !== "congregation" && status !== "ontime") return null;
  if (!x || !PRAYERS.includes(x.p) || !/^\d{4}-\d{2}-\d{2}$/.test(x.date || "")) return null;
  return { date: x.date, p: x.p, status };
}

/** How many days back a notification button may still log (yesterday's ʿIshāʾ tapped this morning is fine). */
export const ACTION_MAX_DAYS = 2;
/**
 * The pending-log entry for a button tap, or null (not a log, or a stale one). Its id is fixed for that notification,
 * day, prayer and button, so the same tap delivered again can never log twice: Capacitor re-sends the action of the
 * intent that launched the app every time the activity is created again (BridgeActivity.load → onNewIntent(getIntent()),
 * e.g. after Android ended the app in the background), and pending.js remembers the ids it merged. Without this, a
 * prayer cleared in the app after a notification tap came back as logged.
 */
export function actionEntry(a, now = new Date()) {
  const log = actionLog(a);
  if (!log) return null;
  if (log.date < dkey(addDays(now, -ACTION_MAX_DAYS))) return null;
  const nid = Number.isInteger(a?.notification?.id) ? a.notification.id : 0;
  return { id: `notif:${nid}:${log.date}:${log.p}:${log.status}`, date: log.date, prayer: log.p, status: log.status, at: now.getTime(), src: "notif" };
}

async function onAction(a) {
  // Snooze normally never reaches here (handled natively without opening the app). On Android a reminder the plugin
  // built itself (after a restart, before the native re-arm) opens the app for it: snooze it the same way.
  if (a?.actionId === "snooze") {
    if (Capacitor.getPlatform() === "android" && a.notification) {
      try { await loadWidgets(); await widgetsPlugin.snooze({ json: JSON.stringify(a.notification) }); } catch (e) { console.warn("notify", e); }
    }
    return;
  }
  if (!lastS?.profile?.onboarded) return;
  // the tasbīh reminder: a tap opens the counter where it was left (views/tools/tasbih.js A.tbOpen)
  if (a?.actionId === "tap" && a.notification?.extra?.open === "tasbih") {
    const { lastOf } = await import("./tasbih.js");
    setTimeout(() => { try { globalThis.A?.tbOpen?.(lastOf(lastS).id); } catch (e) { console.warn("notify", e); } }, 300);
    return;
  }
  const entry = actionEntry(a);
  if (!entry) return;
  const { applyEntriesNow } = await import("./pending.js");
  await applyEntriesNow(lastS, [entry]); // the plugin has already dismissed the notification
  // Logged: the prayer's other reminders still showing go too (tapped on "ends in 15 min", the "ʿAsr time" one may
  // still be there). The scheduled ones go with the reschedule the log makes.
  if (!lastS.days?.[entry.date]?.prayers?.[entry.prayer]) return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const shown = deliveredFor((await LocalNotifications.getDeliveredNotifications()).notifications, entry.date, entry.prayer);
    if (shown.length) await LocalNotifications.removeDeliveredNotifications({ notifications: shown });
  } catch (e) { console.warn("notify", e); }
}

/**
 * Of the notifications showing, a prayer's reminders: by their extra where there is one (iOS), else by id (Android
 * lists none): its snoozed copy's id, or a prayer-time / before-it-ends id (1000-2999) of the same prayer. Those ids
 * don't say the day, but another day's reminder of that prayer still showing is stale (its window is over).
 */
export function deliveredFor(list, date, p) {
  const pi = PRAYERS.indexOf(p);
  return (list || []).filter(n => {
    const x = n?.extra, id = Number(n?.id);
    if (x && typeof x === "object" && x.p) return x.p === p && x.date === date;
    if (!Number.isInteger(id)) return false;
    if (isSnoozeId(id)) return id === snoozeId(date, p);
    return id >= 1000 && id < 3000 && id % 10 === pi;
  });
}

async function exactAlarmsAllowed(LocalNotifications) {
  try { return (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === "granted"; }
  catch (e) { return false; }
}

/** true/false on Android (whether exact alarms are allowed), null elsewhere. */
export async function exactAlarmStatus() {
  if (!isNative() || Capacitor.getPlatform() !== "android") return null;
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  return exactAlarmsAllowed(LocalNotifications);
}

/** Opens Android's "Alarms & reminders" screen so reminders can be on the minute. Returns whether it's now allowed. */
export async function askForExactAlarms() {
  if (!isNative()) return false;
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  try { return (await LocalNotifications.changeExactNotificationSetting()).exact_alarm === "granted"; }
  catch (e) { return false; }
}

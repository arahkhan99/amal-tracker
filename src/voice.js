/*
 * Voice logging: "Log Fajr in Zad", "Log ʿAsr in congregation in Zad", "Log my prayer in Zad".
 * - iPhone: App Intents in the app target (ios/App/App/ZadVoice.swift) decide without opening the app, from the widget
 *   snapshot, and queue the log in the App Group (src "siri"); src/pending.js merges it on the next open. voiceDecision
 *   is the reference for that Swift port (tests/shortcuts-voice.test.js is the specification).
 * - Android: an assistant or an automation can open zad://voice?p=Asr (widget-bridge.js). Any app can open a link, so
 *   it never logs: it opens that prayer's log sheet (voiceTarget), as the "Log ʿAsr" shortcut does.
 * Rules, the same as the widgets (decided 8 Dec 2026):
 * - Only the prayer whose time is in now (times.currentWindow); ʿIshāʾ before today's Fajr is last night's (dated
 *   yesterday). "My prayer" is that prayer; none between sunrise and Zuhr.
 * - A named prayer whose time has ended is not logged ("Fajr’s time has ended. Open Zad to log it."); one whose time
 *   hasn't begun gets "… hasn’t begun yet. It begins at …".
 * - Never on an excused day, never over a log already there.
 * - Siri answers on a locked phone (anyone holding it can ask), so an excused day is never named: where another day
 *   would log, the reply is the "nothing open" one ("There’s nothing to log right now. Maghrib begins at …"); otherwise
 *   it is what any other day would say (not begun, ended, already logged). Privacy audit 24 Dec 2026, C1.
 * - Sisters log On time only (store.genderOf "f"), so "in congregation" is logged as On time for them.
 * - Jumuʿah (Friday's Zuhr shown as Jumuʿah: strings.prayerName's rule) is logged in congregation, for anyone it shows
 *   for, as the app's one tap (today.isJumuahRow) and ZadVoice.swift (owner, 1 Jan 2027).
 * No DOM here (tests import it).
 */
import * as store from "./store.js";
import { canLog } from "./logging.js";
import { timesFor, currentWindow, nextPrayer } from "./times.js";
import { PRAYERS, dkey, addDays, fmt12 } from "./util.js";
import { prayerName, PRAYER_NAME, VOICE } from "./strings.js";

/** Whether day `key` is excused (flagged, or covered by excused mode), as widgets.js reads it. */
const excusedOn = (S, key) => !!S.days?.[key]?.excused || (!!S.excusedMode?.since && key >= S.excusedMode.since);

/**
 * The prayer a voice request is about at `now`: { p, date: Date } (ʿIshāʾ before Fajr is last night's), or null when
 * no prayer is named and none is open. `prayer`: one of the five, or null for the prayer whose time is in now.
 */
export function voiceTarget(S, prayer = null, now = new Date()) {
  const settings = S?.settings || {};
  if (prayer != null && PRAYERS.includes(prayer)) {
    // Before today's Fajr: the named prayer open now is last night's (ʿIshāʾ, or Maghrib while an ʿIshāʾ that begins
    // after midnight hasn't yet, review A4); ʿIshāʾ is always last night's then
    if (now < timesFor(now, settings).Fajr) {
      const cur = currentWindow(now, settings);
      if (cur && cur.p === prayer) return { p: prayer, date: cur.date };
      if (prayer === "Isha") return { p: prayer, date: addDays(now, -1) };
    }
    return { p: prayer, date: now };
  }
  const cur = currentWindow(now, settings);
  return cur ? { p: cur.p, date: cur.date } : null;
}

/**
 * What a voice log of `prayer` (one of the five, or null for the prayer whose time is in now) would do at `now`.
 * Returns { ok: true, date, p, status, name, message } (status "congregation" | "ontime"), or
 * { ok: false, reason, message, p?, date? } with reason "notSetUp" | "none" | "notStarted" | "ended" | "excused" |
 * "already". Pure: nothing is written.
 */
export function voiceDecision(S, { prayer = null, congregation = false } = {}, now = new Date()) {
  if (!S?.profile?.onboarded) return { ok: false, reason: "notSetUp", message: VOICE.notSetUp };
  const settings = S.settings || {}, jumuah = settings.jumuah !== false;
  const named = prayer != null && PRAYERS.includes(prayer) ? prayer : null;
  const t = voiceTarget(S, named, now);
  // "There’s nothing to log right now. Zuhr begins at …" (also an excused day's reply, word for word)
  // nx.date: the day that prayer belongs to (times.nextPrayer), else today or tomorrow's Fajr
  const nothing = () => { const nx = nextPrayer(now, settings), nd = nx.date || (nx.tomorrow ? addDays(now, 1) : now); return VOICE.none(prayerName(nx.p, { date: nd, jumuah }), fmt12(nx.time)); };
  if (!t) return { ok: false, reason: "none", message: nothing() };
  const { p, date: day } = t, key = dkey(day), name = prayerName(p, { date: day, jumuah });
  if (!canLog(S, key, p, now)) return { ok: false, reason: "notStarted", p, date: key, message: VOICE.notYet(name, fmt12(timesFor(day, settings)[p])) };
  const excused = excusedOn(S, key), rec = store.statusOf(S.days?.[key], p);
  const cur = currentWindow(now, settings), open = !!cur && cur.p === p && dkey(cur.date) === key;
  const logged = !!rec && !(excused && rec === "excused"); // an excused day's own "excused" isn't a log
  if (!open && !logged) return { ok: false, reason: "ended", p, date: key, message: VOICE.ended(name) };
  if (logged) return { ok: false, reason: "already", p, date: key, message: VOICE.already(name) };
  if (excused) return { ok: false, reason: "excused", p, date: key, message: nothing() }; // the "nothing open" words
  const isJumuah = name === PRAYER_NAME.Jumuah; // Jumuʿah is prayed in congregation
  const status = isJumuah || (congregation && store.genderOf(S) !== "f") ? "congregation" : "ontime";
  return { ok: true, date: key, p, status, name, message: VOICE.logged(name, status === "congregation" ? VOICE.congregation : VOICE.onTime) };
}

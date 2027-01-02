/*
 * Haptics (polish pass, 25 Nov 2026), through @capacitor/haptics so they work on iPhone too (navigator.vibrate does
 * nothing there, and buzzes coarsely on Android).
 * - logged(): a prayer was logged. On time / made up: a light tap; congregation: a firmer one; the fifth prayer of
 *   the day prayed: a gentle "success". Missed and Clear: nothing.
 * - tick() / done(): a dhikr counter step, and reaching its count. tick(true) is the Qibla lining up.
 * - twice(): the tasbīh counter's end of a round (src/views/tools/tasbih.js): two firm pulses, stronger than done(),
 *   so a round's end can be felt without looking.
 * - marked(): a good deed, a sunnah or Witr chip ticked (views/home.js).
 * - press(): a long-press menu opened (src/ctx-menu.js).
 * - selection(): a wheel picker's next row (the Qurʾān's Go to): the one haptic while something scrolls, as the
 *   system's own pickers have.
 * The rule (Jan 2027 check): a light tap when something is logged, "success" when a set is complete, a medium tap
 * for a long press; nothing on scrolling, on opening a sheet, or on a tap that changes nothing.
 * On the web only the counters fall back to a short vibration (what they did before); everything else is silent.
 * Every call is fire-and-forget: a missing plugin or a refused call never gets in the way of the tap itself.
 */
import { isNative } from "./platform.js";
import { PRAYERS } from "./util.js";
import { prayerStatus } from "./store.js";

let plugin = null;
const load = () => (plugin ||= import("@capacitor/haptics").catch(() => null));
const PRAYED = ["congregation", "ontime", "madeup"];

function impact(style) {
  if (!isNative()) return;
  load().then(m => m?.Haptics.impact({ style: m.ImpactStyle[style] })).catch(() => {});
}
function success() {
  if (!isNative()) return;
  load().then(m => m?.Haptics.notification({ type: m.NotificationType.Success })).catch(() => {});
}
function buzz(ms) { try { navigator.vibrate?.(ms); } catch { /* not available */ } }

/** Which haptic a log gets: "success" | "medium" | "light" | null. Pure, for tests. */
export function logFeel(S, key, status) {
  if (!PRAYED.includes(status)) return null;
  if (PRAYERS.every(p => PRAYED.includes(prayerStatus(S, key, p)))) return "success";
  return status === "congregation" ? "medium" : "light";
}

/** Call after a prayer's status was saved. */
export function logged(S, key, status) {
  const f = logFeel(S, key, status);
  if (f === "success") success();
  else if (f === "medium") impact("Medium");
  else if (f === "light") impact("Light");
}

/** One step of a counter (adhkār, after-salāh), or the Qibla lining up. */
export function tick(ms = 10) {
  if (isNative()) impact("Light"); else buzz(ms);
}

/** A counter reached its count. */
export function done(ms = 25) {
  if (isNative()) success(); else buzz(ms);
}

/** Something ticked off (a good deed, a sunnah or Witr chip): the same light tap as logging a prayer. Untick: nothing. */
export function marked() { impact("Light"); }

/** A long-press menu opened (src/ctx-menu.js): one medium tap, as the phone's own menus. Silent on the web. */
export function press() { impact("Medium"); }

/** A wheel picker turned to its next row (views/tools/wheel.js): the system picker's own tick. Silent on the web. */
export function selection() {
  if (!isNative()) return;
  // selectionChanged does nothing until selectionStart has made the generator (iOS) / opened the selection (Android)
  load().then(async m => { if (!m) return; await m.Haptics.selectionStart(); await m.Haptics.selectionChanged(); }).catch(() => {});
}

/** The end of a tasbīh round: two firm pulses. */
export function twice() {
  if (isNative()) { impact("Heavy"); setTimeout(() => impact("Heavy"), 150); } else buzz([45, 90, 45]);
}

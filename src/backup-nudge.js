/*
 * The backup reminder (1 Jan 2027): Zad keeps everything on the phone, so someone without cloud backup loses it all
 * with the phone. A quiet card at the bottom of Today ("Keep a copy of your records?" · Back up · Not now, and
 * "Turn on cloud backup" where cloud backup exists), never a notification. views/backup-card.js draws it.
 *
 * Who sees it: not signed in to cloud backup, at least MIN_DAYS days with something logged, no file backup
 * (Settings → Privacy & data → Back up to a file) in the last GAP days, and the reminder not switched off there.
 * How often: one round at most every GAP days. A round starts when the card is first drawn and lasts until Back up
 * or Not now, or SHOW_DAYS days if neither is tapped; the next round is GAP days after it started (or after Not now).
 *
 * The bookkeeping is this phone's own (one localStorage key, like store.js CRASH_KEY): never in S, so it is never
 * backed up, synced or restored, and "Reset all data" clears it (reset.js: every "zad-" key).
 * Pure apart from the small storage helpers at the end (storage injectable for tests).
 */

export const DAY_MS = 86400000;
/** Days with a record before the reminder is offered. */
export const MIN_DAYS = 14;
/** Days between rounds, and how long a file backup keeps it away. */
export const GAP = 30;
/** Days a round lasts when the card is left alone. */
export const SHOW_DAYS = 7;

/** True if a day has anything the user logged (a prayer, Witr, a good deed, a note, an excused day). */
export function hasRecord(d) {
  if (!d || typeof d !== "object") return false;
  if (d.witr || d.excused || (typeof d.note === "string" && d.note.trim())) return true;
  if (Object.values(d.prayers || {}).some(Boolean)) return true;
  return Object.values(d.amal || {}).some(v => v && (v.done || v.detail));
}
/** How many days have a record (S.days). */
export const recordDays = days => Object.values(days || {}).filter(hasRecord).length;

/**
 * The decision. `n` is this phone's bookkeeping ({ lastBackup, shown, dismissed, off }, times in ms), `signedIn`
 * whether cloud backup is on (or not known yet: hide until it is), `days` the record's day count.
 * Returns { show, start }: start = a new round begins now (the caller records `shown`).
 */
export function nudgeDue({ n = {}, signedIn = false, days = 0, now = Date.now() } = {}) {
  const hide = { show: false, start: false };
  if (n.off || signedIn || days < MIN_DAYS) return hide;
  const since = t => (Number.isFinite(t) && t > 0 ? (now - t) / DAY_MS : Infinity);
  if (since(n.lastBackup) < GAP || since(n.dismissed) < GAP) return hide;
  const shown = since(n.shown);
  if (shown < SHOW_DAYS && shown >= 0) return { show: true, start: false }; // this round, still showing
  if (shown < GAP) return hide; // left alone for a week: wait for the next round
  return { show: true, start: true };
}

/* ---------- this phone's bookkeeping ---------- */
export const NUDGE_KEY = "zad-backup-nudge";
export function nudgeInfo(storage = globalThis.localStorage) {
  try { const v = JSON.parse(storage?.getItem(NUDGE_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; }
}
function put(patch, storage) {
  try { storage?.setItem(NUDGE_KEY, JSON.stringify({ ...nudgeInfo(storage), ...patch })); } catch (e) { /* storage blocked: it just shows again */ }
}
/** A file backup finished (Back up to a file, or the card's Back up). */
export const markBackedUp = (now = Date.now(), storage = globalThis.localStorage) => put({ lastBackup: now }, storage);
export const markShown = (now = Date.now(), storage = globalThis.localStorage) => put({ shown: now }, storage);
export const markDismissed = (now = Date.now(), storage = globalThis.localStorage) => put({ dismissed: now }, storage);
/** Settings → Privacy & data → Backup reminder (on unless switched off). */
export const nudgeOn = (storage = globalThis.localStorage) => !nudgeInfo(storage).off;
export const setNudgeOn = (on, storage = globalThis.localStorage) => put({ off: !on }, storage);

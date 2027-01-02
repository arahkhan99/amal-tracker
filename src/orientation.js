/*
 * Screen orientation (1 Jan 2027, owner): on a phone the app stays upright, except the Qurʾān reader, which turns with
 * the phone so a sideways page can be read larger (views/tools/quran.js: the page fills the width and scrolls).
 * - The reader asks for "any" while it is open and "Turn sideways for larger text" is on (S.tools.quran.turn; on
 *   unless set to false, in the reader's Look sheet); everywhere else, and with it off, "portrait".
 * - Tablets (shortest side 600 px or more) are never locked: they keep every orientation and the reader's two-page
 *   spread in landscape (docs/build/tablet.md).
 * - Unlocking only lets the system turn the screen: the phone's own rotation lock still holds.
 * - Native only, through @capacitor/screen-orientation (iOS: the iPhone's landscape orientations are listed in
 *   Info.plist so the lock has something to open). On the web nothing is locked.
 * Each call is fire-and-forget and only goes to the plugin when the wanted state changes.
 */
import { isNative } from "./platform.js";

let want = null; // the last state asked for: "portrait" | "any"
let plugin = null;
const load = () => (plugin ||= import("@capacitor/screen-orientation").then(m => m.ScreenOrientation).catch(() => null));

/** A phone (not a tablet): the screen's shortest side is under 600 CSS px. */
export const isPhone = () => typeof screen !== "undefined" && Math.min(screen.width || 0, screen.height || 0) > 0 && Math.min(screen.width, screen.height) < 600;

/** What the app should allow: "any", "portrait", or null (leave it alone: the web, or a tablet). Pure. */
export function orientationFor({ native, phone, reader, turn }) {
  if (!native || !phone) return null;
  return reader && turn !== false ? "any" : "portrait";
}

/** Ask the plugin for `o` when it differs from the last ask. Returns the promise (for tests), or null. */
export function applyOrientation(o) {
  if (!o || o === want) return null;
  want = o;
  return load().then(p => (p ? (o === "any" ? p.unlock() : p.lock({ orientation: "portrait" })) : null)).catch(() => null);
}

/** The reader open (with the sideways option) or not: lock or unlock to match. */
export function syncOrientation(reader = false, turn = true) {
  return applyOrientation(orientationFor({ native: isNative(), phone: isPhone(), reader, turn }));
}

/** For tests: forget the last ask. */
export const _resetOrientation = () => { want = null; plugin = null; };

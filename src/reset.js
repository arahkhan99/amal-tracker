/*
 * "Reset all data" and Delete account → "Also clear Zad on this phone" (Settings → Privacy & data; privacy audit
 * 24 Dec 2026, C5). Replacing the state isn't enough: Zad also keeps things beside it on the phone, and those go too:
 * - localStorage / sessionStorage: every Zad key ("zad-…", "amal-…") except KEEP. That includes the place names kept
 *   by ~5 km area (zad-geo-names, a coarse location history), the moon-sighting committee cache, the Qurʾān reader's
 *   per-phone label (zad-dev; a new one is made on the next read), what this phone last saw of the cloud copy
 *   (zad-cloud-seen), the one-tap ids already merged, the crash-report answer (set-up asks again) and the small
 *   "seen / dismissed" flags.
 * - Native: the widget snapshot, the one-tap queue, the reminder map and the app-icon shortcuts (ZadWidgets.clear), so
 *   widgets, the tile, the Control, the Now notification and Siri show the not-set-up state; every scheduled or shown
 *   reminder; crash reporting off.
 * The caller swaps the state first (replaceState), so nothing is written to the widgets again before set-up.
 */
import { isNative, forgetPlaces } from "./platform.js";
import { resetCommitteeCache } from "./hijri-committees.js";
import { setCrashReporting } from "./crash.js";
import { clearWidgets } from "./widget-bridge.js";
import { cancelAllReminders } from "./notify.js";

/**
 * Kept: the record itself (amal-tracker-v1, replaced by the fresh state just before), the cloud bookkeeping
 * (amal-cloud-meta: the last sync time and a half-finished account deletion, which keeps sync paused for that account
 * until it is finished), "read all of the cloud copy on the next sync" (zad-sync-full, set by the reset itself), and
 * the phone's text size as last read (zad-phone-text: a phone setting, not data about you).
 */
export const KEEP = ["amal-tracker-v1", "amal-cloud-meta", "zad-sync-full", "zad-phone-text"];
export const isZadKey = k => typeof k === "string" && /^(zad-|amal-)/.test(k);

/** Remove every Zad key except KEEP from `storage`. Returns the keys removed. */
export function clearZadStorage(storage) {
  const gone = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (isZadKey(k) && !KEEP.includes(k)) gone.push(k);
    }
    for (const k of gone) storage.removeItem(k);
  } catch (e) { /* storage blocked: nothing kept there either */ }
  return gone;
}

/** Everything beside the state (see the header). The storage part runs at once, before the first await. */
export async function clearPhone() {
  for (const st of [globalThis.localStorage, globalThis.sessionStorage]) if (st) clearZadStorage(st);
  forgetPlaces();
  resetCommitteeCache();
  await setCrashReporting(false); // native only; set-up asks again on this phone
  if (!isNative()) return;
  await Promise.all([clearWidgets(), cancelAllReminders()]);
}

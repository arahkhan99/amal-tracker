/*
 * App-icon shortcuts (long-press Zad's icon), up to four, in this order:
 *   1. "Log ʿAsr": the prayer whose time is in and isn't logged yet (opens its log sheet); otherwise "Log a prayer"
 *      (opens Today). Worked out from the widget snapshot with the widgets' own rule (widgets.js widgetModel: mode
 *      "now", action "log"), so the shortcut, the widgets and the Quick Settings tile always agree.
 *   2. "Qibla": the Qibla page.
 *   3. "Continue reading": the Qurʾān reader at its saved page ("Read Qurʾān" before the first read). Only while
 *      the Qurʾān tool shows.
 *   4. "Make-ups": Progress → Make-ups. Only while the Make-ups module is on.
 * Each opens a zad:// link (widgets.js deepLink, handled in widget-bridge.js).
 * The bridge sends the list to the native side (ZadWidgets.setShortcuts) whenever it changes:
 * - Android (ZadShortcuts.java) publishes them as dynamic shortcuts and keeps the first one right by itself at every
 *   prayer boundary while the app is closed (the widget tick runs WidgetModel.java on the same snapshot).
 * - iPhone (ZadVoice.swift ZadQuickActions) sets them as Home Screen quick actions, and works the first one out again
 *   from the snapshot each time Zad goes to the background (iOS gives apps no timer for this; a tap on a stale
 *   "Log ʿAsr" still opens ʿAsr's sheet, as it says).
 * No DOM here (tests import it).
 */
import { widgetModel, buildSnapshot, deepLink } from "./widgets.js";
import { isOn, toolVisible } from "./features.js";
import { SHORTCUTS } from "./strings.js";
import { DEFAULT_MUSHAF } from "./tools/quran-data.js";

export const MAX_SHORTCUTS = 4;

/** The first shortcut, from a widgetModel() result (null: no snapshot for today). */
export function logShortcut(model) {
  if (model && model.mode === "now" && model.action === "log") {
    const label = SHORTCUTS.logP(model.focus.name);
    return { id: "log", short: label, long: label, url: deepLink.log(model.focus.p, model.focus.date), icon: "log" };
  }
  return { id: "log", short: SHORTCUTS.logAnyShort, long: SHORTCUTS.logAny, url: deepLink.today(), icon: "log" };
}

/**
 * The shortcuts at `now`: [{ id: "log" | "qibla" | "read" | "makeups", short, long, sub?, url, icon }].
 * short: Android's short label; long: the label shown where it fits (Android) and the title (iPhone);
 * sub: a second line on iPhone only. Pass `snapshot` (buildSnapshot of S at about `now`) to reuse one already built.
 * Empty before set-up is done.
 */
export function shortcutItems(S, now = new Date(), { snapshot = null } = {}) {
  if (!S?.profile?.onboarded) return [];
  const snap = snapshot || buildSnapshot(S, now);
  const items = [logShortcut(widgetModel(snap, +now, { ignoreTimesOnly: true }))];
  items.push({ id: "qibla", short: SHORTCUTS.qibla, long: SHORTCUTS.qibla, url: deepLink.qibla(), icon: "qibla" });
  if (toolVisible(S, "quran")) {
    const q = S.tools?.quran, page = q?.pages?.[q?.mushaf || DEFAULT_MUSHAF];
    const started = !!q?.pages && Object.keys(q.pages).length > 0; // as views/tools/quran.js quranHasStarted
    items.push({
      id: "read", short: SHORTCUTS.readStart, long: started ? SHORTCUTS.read : SHORTCUTS.readStart,
      ...(started && page > 0 ? { sub: SHORTCUTS.readPage(page) } : {}), url: deepLink.read(), icon: "read",
    });
  }
  if (isOn(S, "makeups")) items.push({ id: "makeups", short: SHORTCUTS.makeups, long: SHORTCUTS.makeups, url: deepLink.open("makeups"), icon: "makeups" });
  return items.slice(0, MAX_SHORTCUTS);
}

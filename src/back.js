/*
 * Android back, with the predictive back gesture (Android 13+, android:enableOnBackInvokedCallback in the manifest).
 * What a back does is main.js's handler, in this order: a long-press menu closes, the tour ends, a sheet closes,
 * a pushed page goes back (Settings pages, the Qibla page, a reader, Make-ups from Progress, a set-up step), a tab
 * goes to Today; on Today with nothing open the app leaves.
 * For the system to show its "back to home" preview while the finger moves, the app must NOT claim the back when it
 * has nothing to do with it: so the Capacitor App plugin's handler is switched on only while something in the app
 * would take the back (App.toggleBackButtonHandler), and off on Today with nothing open. Then the system's own back
 * runs: the preview, and Zad goes to the background (not closed, so it opens again where it was).
 * The state is kept current on every redraw and whenever a sheet, a menu or the tour opens or closes (observers
 * below). If in doubt it stays on: the old way (the app's handler, then App.exitApp) is the safe side.
 */
import { Capacitor } from "@capacitor/core";

/** Whether the app takes a back now (pure, for tests). s: { view, sheet, menu, tour }. */
export function backWanted(s) {
  return !!(s.menu || s.tour || s.sheet || s.view !== "home");
}

let on = null;
/** Tell the native side (Android only); unchanged values are skipped. */
function send(want) {
  if (want === on) return;
  on = want;
  import("@capacitor/app").then(({ App }) => App.toggleBackButtonHandler?.({ enabled: want })).catch(() => { on = null; });
}

/** Start keeping the handler in step. read(): the current { view, sheet, menu, tour }. */
export function initBack(read, { onRender } = {}) {
  if (!Capacitor.isNativePlatform?.() || Capacitor.getPlatform?.() !== "android") return () => {};
  let queued = false;
  const sync = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; try { send(backWanted(read())); } catch (e) { send(true); } });
  };
  onRender?.(sync);
  if (typeof MutationObserver === "function") {
    const mo = new MutationObserver(sync);
    const scrim = document.getElementById("scrim"), phone = document.getElementById("phone");
    if (scrim) mo.observe(scrim, { attributes: true, attributeFilter: ["class"] });
    if (phone) mo.observe(phone, { attributes: true, attributeFilter: ["data-view"], childList: true });
    mo.observe(document.body, { childList: true }); // the long-press menu (src/ctx-menu.js)
  }
  sync();
  return sync;
}

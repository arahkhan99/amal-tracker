/*
 * Bridge to the home-screen widgets (native plugin "ZadWidgets", see docs/build/widgets.md).
 * - After every redraw (app.js onRender, which also runs after each commit / cloud merge), write the
 *   widget snapshot to shared storage, but only when it changed. The native side then refreshes the widgets,
 *   the Quick Settings tile and the optional ongoing "Now" notification.
 *   The snapshot (widgets.js buildSnapshot) carries the one-tap fields too: gender, excused, showTimesOnly,
 *   ongoingNow, lockDots (from S.profile.gender and S.settings.showTimesOnly / ongoingNow / lockDots).
 * - addTile(): the system prompt to add the Quick Settings tile (Android 13+).
 * - The tasbīḥ +1 outside the app (src/tasbih-widget.js): the snapshot carries `tasbih` (with the counting session and
 *   the queue ids just merged); nudgeWidgets() after a tap in the counter (saved without a redraw); a nudge still
 *   waiting is sent at once when Zad goes to the background (flushWidgets). The Goals widget's +1 / ✓ likewise: the
 *   snapshot's goals part carries the goals queue ids just merged (src/goals-widget.js).
 * - refreshWidgets() pushes at once (pending.js calls it after merging the one-tap queue, before clearing it).
 * - Open the right sheet for zad:// links from a widget tap (log sheet, Today, or a tab), an app-icon shortcut
 *   (Qibla, the Qurʾān reader at its saved page, Make-ups) or a voice link (zad://voice: the prayer's log sheet; it
 *   never logs by itself, since any app can open a link).
 * - Keep the app-icon shortcuts (src/shortcuts.js) in step: sent to the native side whenever the list changes.
 * - Merge the one-tap queue at once when the native side says it changed while the app is open (a Siri log).
 * On the web nothing here runs.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";
import { S, A, NOW, onRender, go, todayKey } from "./app.js";
import { isNative } from "./platform.js";
import { navTabs, isOn, toolVisible } from "./features.js";
import { resolveView, tabFor } from "./routes.js";
import { buildSnapshot, serializeSnapshot, snapshotInputSig, linkDeduper, parseDeepLink } from "./widgets.js";
import { shortcutItems } from "./shortcuts.js";
import { voiceTarget } from "./voice.js";
import { mergePendingLogs } from "./pending.js";
import { getSession, mergedIds } from "./tasbih-widget.js";
import { glMergedIds } from "./goals-widget.js";
import { lastOf } from "./tasbih.js";
import { dkey } from "./util.js";
import { goalsOn } from "./goals.js";
import * as GD from "./goals-data.js";

const ZadWidgets = registerPlugin("ZadWidgets");

let lastSig = "", lastInput = "", timer = null;
/** Write the snapshot if it changed. Returns a promise that settles when the native side has it. */
function pushSnapshot() {
  timer = null;
  if (!S.profile?.onboarded) return Promise.resolve();
  try {
    // Most redraws (the 20 s tick, view switches) change nothing the snapshot reads: skip building it
    const now = NOW(), tb = { tbSession: getSession(), tbMerged: mergedIds(), glMerged: glMergedIds() }, input = snapshotInputSig(S, now, tb);
    syncShortcuts(now, input);
    if (input === lastInput) return Promise.resolve();
    lastInput = input;
    const { json, sig } = serializeSnapshot(buildSnapshot(S, now, tb));
    if (sig === lastSig) return Promise.resolve();
    lastSig = sig;
    return ZadWidgets.setSnapshot({ json }).catch(e => { lastSig = ""; lastInput = ""; console.warn("widgets", e); });
  } catch (e) { lastInput = ""; console.warn("widgets", e); return Promise.resolve(); }
}
/*
 * App-icon shortcuts: the first one ("Log ʿAsr") changes at prayer boundaries without S changing, so the list is
 * worked out on every redraw (the 20 s tick included) from a snapshot rebuilt only when its input changed, and
 * sent only when it differs from what was sent.
 */
let scInput = "", scSnap = null, scSig = "";
function syncShortcuts(now, input) {
  try {
    if (input !== scInput || !scSnap) { scSnap = buildSnapshot(S, now); scInput = input; }
    const items = shortcutItems(S, now, { snapshot: scSnap }), sig = JSON.stringify(items);
    if (sig === scSig) return;
    scSig = sig;
    ZadWidgets.setShortcuts({ items }).catch(e => { scSig = ""; console.warn("shortcuts", e); });
  } catch (e) { scSig = ""; console.warn("shortcuts", e); }
}

/** Coalesce bursts of redraws into one write. */
function schedule() { if (!timer) timer = setTimeout(pushSnapshot, 400); }

/**
 * A change saved without a redraw that the widgets show: the tasbīḥ counter counts with persist(), not commit(), so
 * it asks for the (coalesced) write itself, keeping the tasbīḥ widgets and notification in step while counting.
 */
export function nudgeWidgets() { if (isNative()) schedule(); }

/**
 * Write a waiting (coalesced) snapshot now. Called as Zad leaves the screen (the page hidden, Capacitor App "pause"):
 * the last taps in the counter are only a nudge away from the widgets, and the WebView may be frozen before the 400 ms
 * timer fires, which would leave the tasbīḥ widget and notification behind until the app is opened again.
 */
export function flushWidgets() {
  if (!timer) return Promise.resolve();
  clearTimeout(timer);
  return pushSnapshot(); // (sets timer = null)
}

/** Push the snapshot now (skipping the 400 ms coalescing), e.g. right after merging one-tap logs. */
export async function refreshWidgets() {
  if (!isNative()) return;
  if (timer) { clearTimeout(timer); timer = null; }
  lastInput = ""; // NOW() may not have ticked since the last push: rebuild from S as it is
  await pushSnapshot();
}

/**
 * Reset all data (src/reset.js): empty the native side, so the widgets, the tile, the Control, the Now notification and
 * Siri show the not-set-up state ("Open Zad to update") instead of the old record. ZadWidgets.clear removes the
 * snapshot, the one-tap queue, the reminder map and the app-icon shortcuts, then redraws. Nothing is written again
 * until set-up is finished (pushSnapshot), and then everything is sent afresh.
 */
export async function clearWidgets() {
  if (!isNative()) return;
  if (timer) { clearTimeout(timer); timer = null; }
  lastSig = ""; lastInput = ""; scInput = ""; scSnap = null; scSig = "";
  try { await ZadWidgets.clear(); }
  catch (e) {
    // An older native build without clear(): at least remove the shortcuts and redraw
    console.warn("widgets", e);
    await ZadWidgets.setShortcuts({ items: [] }).catch(() => {});
  }
}

/**
 * Ask Android to add the Quick Settings tile ("Log ʿAsr"), for the "Add" button in More → Widgets.
 * Resolves { added: true|false, result } on Android 13+ (the system prompt), { unsupported: true } on older Android
 * (show the help steps instead), and null on the web / iPhone.
 */
export async function addTile() {
  if (!isNative()) return null;
  if (Capacitor.getPlatform() !== "android") return null;
  try { return await ZadWidgets.requestAddTile(); } catch (e) { console.warn("widgets", e); return { added: false, error: true }; }
}

// A cold start delivers the widget's URL twice (appUrlOpen and App.getLaunchUrl): handle it once
const firstTime = linkDeduper(2000);
function handleUrl(url) {
  if (!firstTime(url)) return;
  const link = parseDeepLink(url);
  if (!link || !S.profile?.onboarded) return;
  if (link.kind !== "log") A.closeSheet?.(); // a sheet left open must not cover where the link goes (a log link replaces it)
  if (link.kind === "qibla") { A.openQibla?.(); return; }
  if (link.kind === "read") {
    // The Qurʾān reader at its saved page, over Read (Back returns to Read); Read itself when the Qurʾān is hidden
    if (toolVisible(S, "quran")) { go("tools"); A.readOpen?.("quranCont"); } else go(navTabs(S).some(t => t.id === "tools") ? "tools" : "home");
    return;
  }
  if (link.kind === "tasbih") {
    // The tasbīḥ widgets: the counter on the tasbīḥ in use (Today when the Adhkār tool is hidden)
    if (toolVisible(S, "adhkar") && A.tbOpen) A.tbOpen(lastOf(S).id); else go("home");
    return;
  }
  if (link.kind === "goals") {
    // The Goals widget (src/goals-widget.js): Progress → Goals, and a goal's row opens that goal (Today while goals are off)
    if (!goalsOn(S) || !A.progressChapter) { go("home"); return; }
    A.progressChapter("goals");
    if (link.id && GD.allGoals(S).some(g => g.id === link.id)) A.glOpen?.(link.id);
    return;
  }
  if (link.kind === "voice") {
    const t = voiceTarget(S, link.p, NOW());
    go("home");
    if (t) A.prayerSheet?.(t.p, dkey(t.date)); else A.todaySheet?.();
    return;
  }
  if (link.kind === "open") {
    // Old names (tracker, qada, tools) redirect through routes.js; a view whose feature is off falls back to Today
    const v = resolveView(link.view);
    const ok = v === "calendar" || (v === "qada" ? isOn(S, "makeups") : !!v && navTabs(S).some(t => t.id === tabFor(v)));
    go(ok ? v : "home");
    return;
  }
  go("home");
  if (link.kind === "today") { A.todaySheet?.(); return; }
  // Never open a future day's sheet (a stale widget could ask for one); fall back to Today
  if (link.date > todayKey()) { A.todaySheet?.(); return; }
  A.prayerSheet?.(link.p, link.date);
}

export async function initWidgets() {
  if (!isNative()) return;
  onRender(schedule);
  // A one-tap log queued while Zad is open (a notification button, a widget, the tile, the Now notification; on
  // iPhone also Siri) is merged at once, not on the next resume
  ZadWidgets.addListener("pendingChanged", () => mergePendingLogs(S)).catch?.(e => console.warn("widgets", e));
  // Redraw every placed widget with this version's layouts straight away (after an update the system may still
  // show what the previous version drew until the next boundary), then write the fresh snapshot.
  ZadWidgets.reload().catch(e => console.warn("widgets", e));
  schedule();
  // Leaving Zad: send the snapshot still waiting (flushWidgets), so the native side is never behind the counter
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.hidden) flushWidgets(); });
  try {
    const { App } = await import("@capacitor/app");
    App.addListener("pause", () => { flushWidgets(); });
    App.addListener("appUrlOpen", e => handleUrl(e.url));
    const launch = await App.getLaunchUrl();
    if (launch?.url) handleUrl(launch.url);
  } catch (e) { console.warn("widgets", e); }
}

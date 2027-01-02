import "@fontsource/amiri/400.css";
import "@fontsource/amiri/700.css";
import "@fontsource/manrope/400.css";
import "@fontsource/manrope/500.css";
import "@fontsource/manrope/600.css";
import "@fontsource/manrope/700.css";
import "./styles.css";
import "./css/theme.css";
import "./css/band.css";
import "./css/onboarding.css";
import "./css/home.css";
import "./css/today.css";
import "./css/calendar.css";
import "./css/progress.css";
import "./css/settings.css";
import "./css/tour.css";
import "./css/gender.css";
import "./css/qibla.css";

import { S, UI, A, $, go, render, tick, closeSheet, commit, todayKey, toast, syncStatusBar } from "./app.js";
import { initSheetDrag } from "./sheet-drag.js";
import { initInputMode } from "./input-mode.js";
import { initLargeTitles } from "./large-title.js";
import { initNav, asBack } from "./nav.js";
import { initRowSwipe } from "./row-swipe.js";
import { initPhoneText } from "./appearance.js";
import { menuOpen, closeMenu } from "./ctx-menu.js";
import { initBack } from "./back.js";
import { resolveView } from "./routes.js";
import { syncExcusedMode, crashChoice } from "./store.js";
import { reschedule } from "./notify.js";
import { isNative, authenticate, onBackButton, locationGranted, quietPosition, cityName } from "./platform.js";
import { checkTravel, heldToast } from "./travel.js";
import { isOn } from "./features.js";
import "./views/home.js";
import "./views/calendar.js";
import "./views/community.js";
import "./views/qada.js";
import "./views/progress.js";
import "./views/settings.js";
import { initRamadan } from "./views/ramadan.js";
// The Qibla page (#qibla), from the Now card and Settings → Qibla finder
import "./views/qibla-page.js";
// Tools: registers the #v-tools renderer and the Home cards
import "./views/tools/index.js";
// Home tour (coach marks), after Home so its overlay finds the drawn cards
import "./views/tour.js";
// Send feedback / Report a mistake (one sheet, opened from Help & tour, the content sheets and the readers)
import "./views/feedback.js";
import "./css/feedback.css";
// Provisions & levels (off by default; nothing shows unless Settings → Features turns it on)
import { pvOnOpen } from "./views/provisions.js";
import "./css/provisions.css";
import "./css/weekly.css"; // Read → For today: the This week card with the āyah of the week (after tools.css)
import { startOnboarding, showWhatsNew, showNotesIfDue } from "./views/onboarding.js";
import { whatsNewDue } from "./views/whatsnew.js";
import { initCloud } from "./cloud.js";
import { uploadsBlocked } from "./age.js";
import { initAgeGate } from "./views/age-gate.js";
import { initWidgets } from "./widget-bridge.js";
// One-tap logs from widgets, notifications and the Quick Settings tile (native queue, same canLog rules; src/pending.js)
import { mergePendingLogs } from "./pending.js";
import { initCrash, crashView, crashTheme, crashSupported } from "./crash.js";
import { onRender } from "./app.js";
import { APP_VERSION } from "./views/settings.js";
// Tablet and iPad layout (768px+); imported last so it comes after every view's CSS, tools.css included
import "./css/sheets.css";
import "./css/goals.css"; // personal goals (views/goals.js)
import "./css/polish.css"; // the polish pass (25 Nov 2026): type scale, radii, iOS-style sheets, grouped Settings
import "./css/tablet.css";
import "./css/nav.css"; // screens slide in and out, tabs cross-fade, the edge swipe, row swipes (nav.js, row-swipe.js)
import "./css/ctx-menu.css"; // long-press menus on a prayer row and a Good deeds row (ctx-menu.js)

// The bottom bar is built by app.js (renderNav, from features.navTabs); its buttons call A.go themselves.
$("#scrim").onclick = e => { if (e.target.id === "scrim") closeSheet(); };
initSheetDrag(); // drag a sheet down to close it (sheet-drag.js)
initInputMode({ native: isNative() }); // focus rings for keyboards only; no WebView long-press menu on buttons (input-mode.js)
initLargeTitles(); // the slim title bar when a page's big title scrolls away (large-title.js)

// Keyboard: Escape closes an open sheet, and elsewhere does what the back button does (a page, a reader, the
// calendar or Qibla goes back; UI review C22); Tab stays inside an open sheet, as in the tour (C21); Enter/Space
// activate non-button elements with role=button
const SHEET_FOCUSABLE = "button:not([disabled]),input:not([disabled]),select,textarea,a[href],[tabindex]:not([tabindex='-1'])";
// the age screen (views/age-gate.js) covers everything, a sheet under it too
const ageGateUp = () => $("#agegate")?.hidden === false;
document.addEventListener("keydown", e => {
  // while it stands, no key reaches what is under it (closing a sheet, going back); Tab stays on its own buttons
  if (ageGateUp()) {
    if (e.key !== "Tab") return;
    const f = [...$("#agegate").querySelectorAll("button:not([disabled])")], i = f.indexOf(document.activeElement);
    e.preventDefault();
    if (f.length) f[i < 0 ? (e.shiftKey ? f.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    return;
  }
  const sheetOn = $("#scrim").classList.contains("on");
  if (e.key === "Escape" && sheetOn) { e.preventDefault(); closeSheet(); return; }
  const t = e.target;
  if (e.key === "Escape" && !e.defaultPrevented && !menuOpen() && !A.tourActive?.() && !/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || "")) {
    if (UI.view !== "home" && UI.view !== "onboard" && backPress()) e.preventDefault();
    return;
  }
  if (e.key === "Tab" && sheetOn) {
    const f = [...$("#sheet").querySelectorAll(SHEET_FOCUSABLE)].filter(x => x.offsetParent !== null || x === document.activeElement);
    if (!f.length) { e.preventDefault(); return; }
    const first = f[0], last = f[f.length - 1], inside = $("#sheet").contains(document.activeElement);
    if (!inside) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    return;
  }
  if ((e.key === "Enter" || e.key === " ") && t.getAttribute?.("role") === "button" && t.tagName !== "BUTTON") {
    e.preventDefault(); t.click();
  }
});

// asBack: the change animates as going back (nav.js); what each press does is unchanged.
// Predictive back (back.js): the handler is only switched on while one of these would take the back, so on Today
// with nothing open the system's own back (its "back to home" preview) runs. Keep backWanted in step with this list.
// backPress: the same steps for Escape on a keyboard (above), so the two never disagree.
const backPress = () => asBack(() => {
  if (menuOpen()) { closeMenu(); return true; } // a long-press menu (ctx-menu.js)
  if (A.tourActive?.()) { A.tourEnd(); return true; } // back skips the tour
  if (UI.view === "tools" && A.toolsBack?.()) return true; // closes a sheet, or steps back inside Tools
  if ($("#scrim").classList.contains("on")) { closeSheet(); return true; }
  if (UI.view === "settings" && A.settingsBack) { A.settingsBack(); return true; } // sub-page → Settings → where it was opened
  if (UI.view === "qibla") { A.closeQibla(); return true; } // back to where the Qibla page was opened
  if (UI.view === "qada" && isOn(S, "progress")) { go("progress"); return true; } // Make-ups is pushed from Progress
  if (UI.view === "onboard") return !!A.obHardwareBack?.(); // one set-up step back
  if (UI.view !== "home") { go("home"); return true; }
  return false;
});
onBackButton(backPress);
initBack(() => ({ view: UI.view, sheet: $("#scrim").classList.contains("on"), menu: menuOpen(), tour: !!A.tourActive?.() }), { onRender });

// Keep the countdown live and roll over at midnight
setInterval(() => {
  const newDay = tick();
  if (newDay) { if (syncExcusedMode(S, todayKey())) commit(); else reschedule(S); }
  if (!$("#scrim").classList.contains("on") || newDay) render(newDay ? undefined : { tick: true });
}, 20000);

/* ---------- app lock (Android) ---------- */
let hiddenAt = 0;
// Toasts that must not show over the lock screen (travel's "Location updated") wait here until unlock
const afterUnlock = heldToast(() => !$("#lock").hidden, toast);
A.unlock = async () => {
  try { await authenticate(); $("#lock").hidden = true; afterUnlock.flush(); } catch (e) { /* stay locked */ }
};
function lockIfNeeded() {
  if (isNative() && S.settings.lock) { $("#lock").hidden = false; A.drawLock?.(); A.unlock(); }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  mergePendingLogs(S);
  const newDay = tick();
  if (syncExcusedMode(S, todayKey())) commit(); else { render(); reschedule(S); }
  if (Date.now() - hiddenAt > 30000) { lockIfNeeded(); pvOnOpen(); }
  travelCheck();
});

/* ---------- travel: prayer times follow where you are (src/travel.js; throttled to once per 10 min: TRAVEL_THROTTLE_MS) ---------- */
function travelCheck() {
  // Not while the store says under 13 (age.js): the place-name lookup would send the phone's position out
  if (!S.profile.onboarded || uploadsBlocked()) return;
  // Its toast waits for unlock when the app lock is up (the check itself runs, so times are right on unlock)
  checkTravel(S, { locationGranted, quietPosition, cityName, commit, toast: afterUnlock.toast }).catch(() => {});
}

/* ---------- start ---------- */
// Crash reports (Android app only for now, opt-in per phone: set-up step or Settings → Send crash reports; not asked = off). Keys: app version, view, platform, theme. Nothing personal.
// Off while the store says under 13 (age.js; views/age-gate.js switches it when that changes)
initCrash({ enabled: crashSupported() && crashChoice() === true && !uploadsBlocked(), app_version: APP_VERSION, view: UI.view, theme: S.settings.appearance || "system" });
onRender(() => { crashView(UI.view); crashTheme(S.settings.appearance || "system"); });
// Ramadan (views/ramadan.js): this app run's preview, if one was chosen, and the record of a Ramadan just ended
initRamadan();
// If excused mode is on, flag every day from its start to today
if (syncExcusedMode(S, todayKey())) commit();
// A link to a place (#read, #calendar …; old names redirect: #tracker → calendar, #tools → Read) opens there
// Someone who used Zad before the redesign sees "What's new" once first (views/whatsnew.js); new users never do
if (S.profile.onboarded) { if (whatsNewDue(S)) showWhatsNew(startView()); else go(startView()); } else startOnboarding();
// After an update: the short What's new sheet once (views/whatsnew.js notesDue), once the first screen has settled
setTimeout(showNotesIfDue, 900);
initNav(); // after the first screen, which is drawn without a transition
initRowSwipe(); // Today: swipe a prayer row right to log it, left for its options
// Text size "Match phone" (appearance.js): the phone's text size, read now and each time Zad comes back to the front
const phoneText = initPhoneText({ onChange: render }).catch(() => {});
// Keep the native splash up until the first screen is drawn, so there is no blank flash on open
// (capacitor.config.json SplashScreen.launchAutoHide = false; index.html has a 4 s safety hide)
hideSplashAfterPaint();
function hideSplashAfterPaint() {
  if (!isNative()) return;
  // the first read of the phone's text size comes first (only the very first start has nothing saved), at most 0.6 s
  Promise.race([phoneText, new Promise(r => setTimeout(r, 600))]).then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    import("@capacitor/splash-screen").then(({ SplashScreen }) => SplashScreen.hide({ fadeOutDuration: 200 })).catch(() => {});
  })));
}
function startView() {
  const v = resolveView(location.hash);
  return v && v !== "onboard" ? v : "home";
}
addEventListener("hashchange", () => { const v = resolveView(location.hash); if (S.profile.onboarded && v && v !== "onboard" && v !== UI.view) go(v); });
lockIfNeeded();
// The store's age range (US app-store age laws; phone apps only): each time Zad opens (age.js, views/age-gate.js)
initAgeGate();
pvOnOpen(); // the calm level-up sheet, once, if a new level was reached last time
reschedule(S);
travelCheck();
initCloud().then(render).catch(e => console.warn("cloud", e));
// Home-screen widgets: keep their snapshot current and open the log sheet from a widget tap
initWidgets();
mergePendingLogs(S);
// Capacitor injects the safe-area insets shortly after load; re-pick the status bar icon colour then
setTimeout(() => syncStatusBar({ force: true }), 1500);

// Ask the browser not to evict our data under storage pressure
navigator.storage?.persist?.().catch(() => {});

if (!isNative() && "serviceWorker" in navigator) {
  import("virtual:pwa-register").then(({ registerSW }) => registerSW({ immediate: true })).catch(() => {});
}

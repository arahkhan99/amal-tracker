/* Shared app state and UI helpers (sheet, toast, routing). */
import * as store from "./store.js";
import { reschedule } from "./notify.js";
import { dkey } from "./util.js";
import { setStatusBar } from "./platform.js";
import { navTabs, isOn } from "./features.js";
import { resolveView, routeName, tabFor, landing, tabOf, tabToReset, viewsOfTab, OVER_PAGES } from "./routes.js";
import { resetChapters } from "./views/chapters.js";
import { NAV, SAVE_WARN } from "./strings.js";
import { applyScales } from "./appearance.js";
import { syncBand } from "./band.js";
import { spring, SPRING_BAR, barIndex, REDUCED_FADE } from "./gestures.js";

export const S = store.load();
export const UI = { view: "home", range: "day", selDay: 0, trkDay: 0, lastView: "home", lastTab: "", todayCh: 0, progressCh: "" };
export const A = (window.A = {}); // actions callable from inline handlers

let now = new Date();
export const NOW = () => now;
export const tick = () => { const was = dkey(now); now = new Date(); return was !== dkey(now); };
export const todayKey = () => dkey(now);

export const $ = s => document.querySelector(s);
export const $$ = s => document.querySelectorAll(s);

const renderers = [];
export function onRender(fn) { renderers.push(fn); }
/** Redraw every view. why: { tick: true } from the 20 s clock tick (a view with nothing time-based may skip it). */
export function render(why) { for (const r of renderers) r(why); }

const commitHooks = [];
/** Run after every user change (cloud sync listens here). */
export function onCommit(fn) { commitHooks.push(fn); }

/**
 * A change saved without a redraw (tool counters, reading position): only tell the listeners (cloud sync).
 * Only for S.tools / reader prefs: anything that changes the log, settings or make-ups goes through commit().
 * opts.quiet: reader progress (the Qurʾān reader's page and minutes): cloud.js syncs it at most every 5 minutes and when
 * the app goes to the background, instead of 3 s after each change.
 */
export function touched(opts) { for (const h of commitHooks) h(opts); }

// Bumped by commit() and applyState() (not touched()), so a view can reuse work done for the same state
// (views/provisions.js keeps the provisions count until the log or settings change).
let rev = 0;
export const revision = () => rev;

/* ---------- saving (review finding 7) ----------
 * Every save reports here (store.saveStatus.listener): while the phone refuses saves (storage full or blocked) a short
 * warning stays on screen with Back up; the data is still in memory and the next save tries again. Reader and tasbīh
 * saves are coalesced (store.saveSoon); they are written at once when the app goes to the background or closes. */
store.saveStatus.listener = ok => saveWarning(!ok);
const saveNow = () => store.save(S);
if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("visibilitychange", () => { if (document.hidden) store.flushSave(); });
if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("pagehide", () => store.flushSave());
/** The warning under the header while saves fail, with a Back up button (Settings' file backup). */
function saveWarning(on) {
  if (typeof document === "undefined" || !document.getElementById) return;
  const el = document.getElementById("savewarn");
  if (!on) { el?.remove(); return; }
  if (el) return;
  const box = document.createElement("div");
  box.id = "savewarn"; box.className = "savewarn"; box.setAttribute("role", "alert");
  box.append(SAVE_WARN.text, " ");
  const b = document.createElement("button");
  b.type = "button"; b.textContent = SAVE_WARN.backup;
  b.onclick = () => A.backup?.();
  box.append(b);
  (document.getElementById("phone") || document.body).append(box);
}

/** Persist, refresh reminders and redraw. */
export function commit() {
  rev++;
  S.updatedAt = store.nextStamp(S.updatedAt);
  saveNow();
  reschedule(S);
  render();
  for (const h of commitHooks) h();
}

/** Replace the whole state object's contents (restore / reset). */
export function replaceState(next) {
  store.markFullSync(); // the cloud's copy may hold days this state doesn't: read all of it on the next sync
  applyState(next);
  commit();
}

/** Swap in a new state without counting it as a user change (used when merging the cloud copy). */
export function applyState(next) {
  rev++;
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, next);
  saveNow();
  reschedule(S);
  render();
}

/* ---------- appearance: S.settings.appearance = "system" | "light" | "dark" ---------- */
const darkQuery = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
export const systemIsDark = () => !!darkQuery?.matches;
export function resolvedTheme() {
  const a = S.settings.appearance || "system";
  return a === "dark" || (a === "system" && systemIsDark()) ? "dark" : "light";
}
export function applyTheme() {
  const t = resolvedTheme();
  document.documentElement.dataset.theme = t;
  applyScales(S); // Settings → Appearance: text size and Arabic text size (--ui-scale, --ar-scale)
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#16221C" : "#F8F4EA");
}
darkQuery?.addEventListener?.("change", () => { applyTheme(); render(); });
/** Light status-bar icons on dark backdrops: every view in dark mode (the redesign has no forest Home hero, and
 *  set-up follows the theme too). */
let sbSig = "";
/** Pick the status-bar icon colour for the current view and theme. force: set it again even if unchanged
 *  (main.js does this once after start-up, when Capacitor has injected the safe-area insets). */
export function syncStatusBar({ force = false } = {}) {
  // an open sheet: the page eases back and the near-black --behind shows under the status bar (css/polish.css),
  // in both themes, so the icons turn light (with reduced motion the page stays put, so the theme decides)
  const behind = !!document.getElementById?.("scrim")?.classList.contains("on") && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const dark = resolvedTheme() === "dark" || behind || nightBandUnder();
  if (!force && String(dark) === sbSig) return;
  sbSig = String(dark);
  setStatusBar(dark);
}
/**
 * Light mode after ʿIshāʾ: a page's band is forest green (css/band.css night), and at the top of the page it sits
 * under the status bar, so the icons turn light until it scrolls away (then the page-colour cover is there).
 * Settings pages draw their band on the page itself (css/polish.css), so they keep dark icons.
 */
function nightBandUnder() {
  if (resolvedTheme() !== "light" || document.documentElement?.dataset?.band !== "night" || UI.view === "settings") return false;
  const band = document.querySelector?.("#screen > .view.on .zb");
  return !!band && band.getBoundingClientRect().bottom > 48;
}
// scrolling only matters in that one case; checked once a frame at most
let sbFrame = 0;
document.addEventListener?.("scroll", () => {
  if (sbFrame || resolvedTheme() !== "light" || document.documentElement?.dataset?.band !== "night") return;
  sbFrame = requestAnimationFrame(() => { sbFrame = 0; syncStatusBar(); });
}, { capture: true, passive: true });

/* ---------- bottom bar: Today · Read · Progress (+ Community with Zad Plus); tabs come from features.navTabs ---------- */
// Outline icons. The active tab is drawn in the accent colour.
const NAV_ICON = {
  home: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  tools: '<path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5z"/><path d="M12 6.5v13"/>',
  progress: '<path d="M5 20V11M12 20V5M19 20v-6"/>',
  community: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 5.5 5.8"/>',
};
let navSig = "", navAt = { i: -1, n: 0, shown: false }, barSpring = null;
/** Views without the bottom bar: set-up, and Settings (a full page with its own back). */
const NO_NAV = ["onboard", "settings", "qibla"];
/**
 * The bar is a see-through capsule floating over the page (Navigation Lab pick B, 31 Dec 2026; css/polish.css).
 * A soft highlight (.nav-ind) sits under the active tab (--i of --n) and slides to the tab you tap with a spring;
 * with reduced motion it fades in there instead (150 ms).
 */
function renderNav() {
  const tabs = navTabs(S), on = tabFor(UI.view), nav = $("#nav");
  // With one tab only (prayers only) there is no tab bar at all. A reader (Read) hides it too (UI.navHidden).
  const hide = NO_NAV.includes(UI.view) || tabs.length < 2 || !!UI.navHidden;
  nav.hidden = hide;
  $("#phone").dataset.nav = hide ? "off" : "on";
  const was = navAt;
  const sig = tabs.map(t => t.id).join() + "|" + on;
  if (sig === navSig) { navAt = { ...was, shown: !hide }; return; }
  navSig = sig;
  const i = barIndex(tabs, on), n = tabs.length;
  nav.style.setProperty("--n", n);
  nav.style.setProperty("--i", Math.max(0, i));
  nav.innerHTML = `<span class="nav-ind"${i < 0 ? " hidden" : ""} aria-hidden="true"></span>` + tabs.map(t => `<button type="button" data-v="${t.id}" class="${t.id === on ? "on" : ""}"${t.id === on ? ' aria-current="page"' : ""} onclick="A.tab('${t.id}')"><svg viewBox="0 0 24 24" aria-hidden="true">${NAV_ICON[t.id]}</svg>${NAV[t.id] || t.label}</button>`).join("");
  navAt = { i, n, shown: !hide };
  if (hide || !was.shown || was.n !== n || was.i < 0 || i < 0 || was.i === i) return;
  const ind = nav.firstElementChild;
  if (typeof ind?.animate !== "function") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    ind.animate([{ opacity: 0 }, { opacity: 1 }], { duration: REDUCED_FADE, easing: "linear" });
    nav.children[i + 1]?.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: REDUCED_FADE, easing: "linear" });
    return;
  }
  barSpring ||= spring(...SPRING_BAR, !!window.CSS?.supports?.("transition-timing-function", "linear(0, 1)"));
  ind.animate([{ transform: `translateX(${was.i * 100}%)` }, { transform: `translateX(${i * 100}%)` }], barSpring);
}
// the time-of-day band of every page header (band.js): <html data-band>, rewritten only when it changes
onRender(() => { applyTheme(); syncBand(S.settings, now); syncStatusBar(); renderNav(); });
A.syncNav = renderNav;

/** Every chapters frame of a tab back to its first chapter, scrolled to the top (views/chapters.js). */
function resetTab(tab, now = false) { for (const v of viewsOfTab(tab)) resetChapters(document.getElementById("v-" + v), { now }); }

/**
 * A bottom-bar tab. Progress opens Make-ups when Progress itself is off.
 * Tapping the tab you are already on goes back to its first chapter, at the top (Today → its top, Read → For today,
 * Progress → Reflections); from the calendar, the Today icon goes back to Today and does the same.
 */
A.tab = id => {
  A.navWill?.({ tab: true, same: true }); // a tab icon: its page at the top, no scroll put back (nav.js)
  const to = id === "progress" && !isOn(S, "progress") ? "qada" : id;
  if (tabOf(UI.view) !== id) { go(to); return; }
  if (UI.view !== to) go(to);
  resetTab(id, true);
  $("#screen").scrollTop = 0;
};

/**
 * Show a view. Takes a view id or a route name; old names redirect (routes.js): "tracker" opens the calendar,
 * "tools" / "read" the Read tab, "home" / "today" the Today tab. Unknown names go to Today.
 * The address bar follows (#today, #read …) without adding history entries.
 */
export function go(v) {
  v = resolveView(v) || "home";
  // Make-ups is a chapter of Progress while Progress is on: #makeups, #qada and old links land there
  const land = landing(v, S);
  A.navWill?.({ same: (land.chapter ? land.view : v) === UI.view }); // the slide / cross-fade (nav.js) copies the page first
  // Leaving a tab resets it (its first chapter, at the top, next time it shows). Done before a deep link's chapter
  // is applied, so #makeups or the Provisions chip still land on their chapter.
  const leave = tabToReset(UI.lastTab, v);
  if (leave) resetTab(leave);
  if (tabOf(v)) UI.lastTab = tabOf(v);
  if (land.chapter) { v = land.view; UI.progressCh = land.chapter; }
  if (!OVER_PAGES.includes(v)) UI.lastView = v; // where Settings (and the Qibla page) go back to
  if (v !== "tools") UI.navHidden = false; // a reader in Read hides the bar while it is open
  UI.view = v;
  $$(".view").forEach(e => e.classList.toggle("on", e.id === "v-" + v));
  $("#phone").dataset.view = v;
  syncStatusBar();
  $("#screen").scrollTop = 0;
  const name = routeName(v);
  try { if (name && location.hash !== "#" + name) history.replaceState(null, "", "#" + name); } catch (e) { /* file: or sandboxed */ }
  render();
}
A.go = go;
/** Settings, from the initial at the top right. Back returns to where it was opened. */
A.openSettings = () => go("settings");
A.settingsDone = () => go(UI.lastView || "home");

/** The initial at the top right of every tab: it opens Settings. extra: HTML placed before it (the Lv chip). */
export function avatarBtn(extra = "") {
  const n = (S.profile?.name || "").trim();
  const ch = (n ? [...n][0] : "Z").toUpperCase();
  return `<div class="zt-tr">${extra}<button type="button" class="zt-av" aria-label="${NAV.settings}" onclick="A.openSettings()">${escH(ch)}</button></div>`;
}

/**
 * Show a short message. Pass { undo: fn } to add an Undo button (shown longer, 5 s);
 * tapping it runs fn once and hides the toast.
 */
/** A short message at the bottom. undo: an Undo button; action: { label, run } for another one-tap choice
 *  (the reader's "Switch the page to Night?"); sub: a second, smaller line. */
export function toast(m, { undo, sub, action } = {}) {
  const t = $("#toast");
  t.textContent = m;
  // a second, smaller line (Today's first tap: "Tap the tick again for congregation")
  if (sub) { const w = document.createElement("span"); w.className = "toast-t"; w.append(m); const s = document.createElement("small"); s.textContent = sub; w.append(s); t.textContent = ""; t.append(w); }
  const btn = undo ? { label: "Undo", run: undo } : action;
  if (btn) {
    const b = document.createElement("button");
    b.className = "toast-undo"; b.type = "button"; b.textContent = btn.label;
    b.onclick = () => { t.classList.remove("on"); clearTimeout(t._h); btn.run(); };
    t.append(" ", b);
  }
  t.classList.toggle("has-undo", !!btn);
  // in a reader with the done bar (views/tools/donebar.js), above the bar
  t.classList.toggle("lift", !!document.querySelector("#v-tools.on .rd-bar"));
  t.classList.add("on");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), btn ? 5000 : 1800);
}

/* Sheets act as modal dialogs: focus moves into them, the page behind is inert, and focus
   returns to where it was on close. Redrawing an open sheet keeps focus on the same control. */
const FOCUSABLE = "button:not([disabled]),input,select,textarea,a[href],[tabindex]:not([tabindex='-1'])";
let returnFocus = null;
export function openSheet(html) {
  const sheet = $("#sheet"), wasOpen = $("#scrim").classList.contains("on");
  const prev = wasOpen ? [...sheet.querySelectorAll(FOCUSABLE)].indexOf(document.activeElement) : -1;
  if (!wasOpen) returnFocus = document.activeElement;
  sheet.innerHTML = '<div class="grab"></div>' + html;
  sheet.setAttribute("aria-label", sheet.querySelector("h3")?.textContent.trim() || "Dialog");
  if (!wasOpen) { clearTimeout(sheetOutTimer); sheet.style.transform = ""; $("#scrim").classList.remove("out"); }
  $("#scrim").classList.add("on");
  $("#phone")?.classList.add("sheet-open"); // the page behind eases back (css/polish.css)
  if (!wasOpen) syncStatusBar();
  $("#screen").inert = $("#nav").inert = true;
  const again = prev >= 0 && sheet.querySelectorAll(FOCUSABLE)[prev];
  (again || sheet).focus({ preventScroll: true });
}
let sheetOutTimer = null;
/**
 * Close at once (the page is usable straight away); the sheet still slides down for a moment (.scrim.out, css/polish.css),
 * from wherever a drag left it (sheet-drag.js).
 */
export function closeSheet() {
  if (!$("#scrim").classList.contains("on")) return;
  const scrim = $("#scrim"), sheet = $("#sheet");
  scrim.classList.remove("on");
  $("#phone")?.classList.remove("sheet-open");
  syncStatusBar();
  // reduced motion: the same moment, as a short fade (css/polish.css)
  const reduced = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  scrim.classList.add("out");
  sheet.style.transform = "";
  clearTimeout(sheetOutTimer);
  sheetOutTimer = setTimeout(() => scrim.classList.remove("out"), reduced ? REDUCED_FADE + 20 : 320);
  $("#screen").inert = $("#nav").inert = false;
  if (returnFocus && document.contains(returnFocus) && !$("#lock").contains(returnFocus)) returnFocus.focus({ preventScroll: true });
  returnFocus = null;
}
A.closeSheet = closeSheet;
applyTheme();
syncBand(S.settings, now);

/* ---------- glossary explainers ("?" / ⓘ next to an Arabic term) ---------- */
import { gloss } from "./glossary.js";
import { APP as APP_STR, COMMON } from "./strings.js";
const escH = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/** Small ⓘ button that opens the explainer for a glossary id. Put it next to the term. */
export function glossBtn(id) {
  const g = gloss(id);
  return g ? `<button type="button" class="info-btn" aria-label="${escH(COMMON.whatDoesThisMean)}: ${escH(g.term)}" onclick="event.stopPropagation();A.gloss('${id}')"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.01"/></svg></button>` : "";
}
A.gloss = id => {
  const g = gloss(id); if (!g) return;
  openSheet(`<h3>${escH(g.term)} <span class="gl-ar" lang="ar" dir="rtl">${escH(g.ar)}</span></h3><p class="gl-body">${escH(g.meaning)}</p>${g.draft && APP_STR.draftFlag ? `<p class="gl-draft">${escH(APP_STR.draftFlag)}</p>` : ""}
    <div class="cta"><button class="btn primary" onclick="A.closeSheet()">${escH(COMMON.gotIt)}</button></div>`);
};

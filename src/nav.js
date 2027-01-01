/*
 * Moving between screens, as on iPhone (Dec 2026):
 * - A pushed screen (Settings and its pages, the calendar, the Qibla page, a reader in Read, Make-ups opened from
 *   Progress) slides in from the right over the one it came from, which eases a little to the left and darker.
 *   Back reverses it. Tabs fade through (Navigation Lab pick, 31 Dec 2026): the old tab fades out quickly, then the
 *   new one fades in while growing from 96 %.
 * - Swipe from the left edge to go back: the screen follows the finger, the one underneath comes back into view;
 *   let go past 40 % of the width (or with a flick) and it goes back, otherwise it settles where it was.
 *   Not in the Qurʾān reader: its whole page swipes to turn pages (a swipe to the right is the next page), so a
 *   back swipe from its edge would fight the page turn; it keeps its Back button and Android back.
 * - Android back is unchanged (main.js); it is only marked as a Back, so it animates like one.
 * - prefers-reduced-motion: every change is the same short fade (150 ms) of the page left, pages and tabs alike; the
 *   edge swipe does not follow the finger, it goes back (with that fade) when released past the line.
 * - Sheets rise with a spring (css/polish.css); its CSS linear() easing is worked out here once (initNav).
 *
 * How: one app-wide snapshot. Just before a screen changes (app.js go, views/settings.js A.settingsPage,
 * views/tools/core.js open call A.navWill) the visible page and tab bar are copied (cloneNode, inert) into a layer
 * of #phone; after the change (a microtask later, before the next frame) the copy and the real #screen move with the
 * Web Animations API (transform and opacity only, on the compositor). The copy of the page you leave is kept with the
 * back stack, so an edge swipe can show it underneath while the finger moves. Copies sit after #screen in the
 * document, so a lookup by id (getElementById, $("#zt-page")) always finds the real page first.
 * The pure parts (stack, thresholds) are src/gestures.js.
 */
import { S, UI, A } from "./app.js";
import { isOn } from "./features.js";
import { classify, edgeStart, edgeIntent, edgeRelease, edgeProgress, underX, UNDER_SHIFT, EDGE_PX, changeMotion, spring, SPRING_SHEET } from "./gestures.js";

const EASE = "cubic-bezier(.32,.72,0,1)";
const DUR = 420, SETTLE = 300;
const SCROLLERS = ".zt-page,.zt-track,.zt-ch,.zt-cb,.rd-wtr,.st-wrap,.tl-golist";
const reduce = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = s => document.querySelector(s);

/* ---------- where we are: "view" or "view:page" ---------- */
const REG = {
  calendar: { dest: () => "home", back: () => A.go("home") },
  qibla: { dest: () => locOf(UI.qiblaFrom && UI.qiblaFrom !== "qibla" ? UI.qiblaFrom : "home"), back: () => A.closeQibla() },
  qada: { can: () => isOn(S, "progress"), dest: () => "progress", back: () => A.go("progress") },
};
/**
 * A view with pages of its own (Settings, Read) says which page shows (sub(current)), where Back goes (dest) and
 * how to go there (back); can() false: no edge swipe on this page.
 */
export function navRegister(view, o) { REG[view] = { ...(REG[view] || {}), ...o }; }
const subOf = (v, cur) => { const s = REG[v]?.sub?.(cur); return s ? `${v}:${s}` : v; };
export const loc = () => subOf(UI.view, true);
export const locOf = v => subOf(v, v === UI.view);
/** A tab's own page (no Back): Today, the Read front page, Progress, Community, Make-ups as a tab. */
export function isRoot(l) {
  const [v, s] = String(l).split(":");
  if (v === "tools") return !s || s === "hub";
  if (v === "qada") return !isOn(S, "progress");
  return v === "home" || v === "progress" || v === "community" || v === "onboard";
}

/* ---------- the back stack: [{ loc, ghost, top }] (ghost: the page as it was left; top: its scroll) ---------- */
let stack = [];
let ready = false, pend = null, backDepth = 0, silent = false, run = null;

/** Run fn as a Back (back buttons, Android back, the edge swipe): the change animates as going back. */
export function asBack(fn) { backDepth++; try { return fn(); } finally { backDepth--; } }

/**
 * Called just before the screen changes (o.same: it is going to the view already showing; o.tab: a tab icon).
 * The first call in a task takes the snapshot; the change is classified once the task is done.
 */
function will(o = {}) {
  if (!ready) return;
  if (!pend) {
    finishRun();
    const scr = $("#screen");
    pend = { from: loc(), ghost: null, back: false, tab: false, silent, top: scr ? scr.scrollTop : 0 };
    queueMicrotask(finalize);
  }
  if (o.tab) pend.tab = true;
  if (backDepth) pend.back = true;
  if (!pend.ghost && !o.same && !pend.silent) pend.ghost = capture();
}

function finalize() {
  const p = pend; pend = null;
  if (!p) return;
  const to = loc();
  if (!stack.length || stack[stack.length - 1].loc !== p.from) stack = [...stack.slice(0, -1), { loc: p.from }];
  const r = classify(stack.map(e => ({ loc: e.loc })), p.from, to, { back: p.back, isRoot });
  const top = stack[stack.length - 1];
  if (r.kind === "push") {
    top.ghost = p.ghost; top.top = p.top;
    stack = [...stack, { loc: to }];
  } else if (r.kind === "pop" && r.at >= 0) {
    const at = stack[r.at];
    stack = stack.slice(0, r.at + 1);
    // back where it was: the scroll it had (a tab icon tap goes to the top instead, app.js A.tab)
    const scr = $("#screen");
    if (scr && at.top && !p.tab) scr.scrollTop = at.top;
    at.ghost = null; at.top = 0;
  } else stack = r.stack.map(e => ({ loc: e.loc }));
  if (p.ghost && r.kind !== "none") play(r.kind, p.ghost);
}

/* ---------- snapshots ---------- */
/** Copy the page showing (and the tab bar when it shows), with the scroll positions, inert. */
function capture() {
  const screen = $("#screen"), view = screen?.querySelector(":scope > .view.on");
  if (!view) return null;
  const nav = $("#nav");
  return snap(view, screen.scrollTop, nav && !nav.hidden ? nav : null);
}
function snap(view, top, nav) {
  const el = document.createElement("div");
  el.className = "ng";
  el.inert = true; el.setAttribute("aria-hidden", "true");
  const scr = document.createElement("div");
  scr.className = "screen ng-scr";
  const v = view.cloneNode(true);
  v.classList.add("on");
  // scroll positions inside the page (Today's list, chapters), put back once the copy is in the document
  const inner = [], copies = v.querySelectorAll(SCROLLERS);
  view.querySelectorAll(SCROLLERS).forEach((e, i) => { if ((e.scrollTop || e.scrollLeft) && copies[i]) inner.push([copies[i], e.scrollTop, e.scrollLeft]); });
  if (view.classList.contains("on")) trim(view, v, document.querySelector("#screen")?.getBoundingClientRect());
  scr.append(v); el.append(scr);
  if (nav) { const n = nav.cloneNode(true); n.removeAttribute("id"); n.hidden = false; el.append(n); }
  return { el, scr, top, inner, nav: !!nav };
}
/**
 * Keep the copy cheap to draw: what is off screen (below the fold, above it, the chapters to either side) becomes
 * an empty box of the same size, so what shows stays exactly where it was but the copy has a fraction of the
 * nodes (laying out a whole reader again, Arabic and all, took ~200 ms at 4x CPU). Only block-like elements are
 * emptied (an inline one would change its line); depth-limited, one getBoundingClientRect per element visited.
 */
const BOXES = /^(DIV|SECTION|ARTICLE|HEADER|FOOTER|UL|OL|LI|P|BUTTON|A|LABEL|NAV|ASIDE|DL|FIGURE|TABLE|FORM|H[1-6])$/;
function trim(o, c, vr, depth = 0) {
  if (!vr || depth > 8) return;
  const oc = o.children, cc = c.children;
  for (let i = 0; i < oc.length; i++) {
    const a = oc[i], b = cc[i];
    if (!b || !(a instanceof HTMLElement)) continue;
    const r = a.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    const off = r.bottom < vr.top - 40 || r.top > vr.bottom + 40 || r.right <= vr.left || r.left >= vr.right;
    if (!off) { if (a.childElementCount) trim(a, b, vr, depth + 1); continue; }
    if (!BOXES.test(a.tagName) || !a.offsetHeight) continue;
    b.replaceChildren();
    b.style.cssText += `;height:${a.offsetHeight}px;width:${a.offsetWidth}px;min-height:0;max-height:none;flex:none;padding:0`;
  }
}
/** A snapshot of a view that is not showing (its last drawing): the edge swipe's fallback when none was kept. */
function snapHidden(view) {
  const el = document.getElementById("v-" + view);
  if (!el || !el.firstElementChild) return null;
  const nav = $("#nav");
  return snap(el, 0, isRoot(locOf(view)) && nav ? nav : null);
}
function mount(g, mode) {
  const phone = $("#phone"), nav = $("#nav");
  g.el.className = `ng ${mode}`;
  const navReal = nav && !nav.hidden;
  g.el.classList.toggle("nonav", navReal); // the real tab bar stays put; the copy's is hidden under it
  phone.insertBefore(g.el, nav);
  g.scr.scrollTop = g.top;
  for (const [e, t, l] of g.inner) { e.scrollTop = t; e.scrollLeft = l; }
}
let dimEl = null;
const dim = () => {
  if (!dimEl) { dimEl = document.createElement("div"); dimEl.className = "ng-dim"; dimEl.setAttribute("aria-hidden", "true"); }
  return dimEl;
};

/* ---------- playing a change ---------- */
/**
 * push: the new page slides in from the right over the old; pop: the old slides off to the right; fade: tabs fade
 * through. Reduced motion: any of them is a short fade of the old page over the new (gestures.js changeMotion).
 */
function play(kind, g) {
  const phone = $("#phone"), screen = $("#screen"), nav = $("#nav");
  if (!phone || !screen) return;
  const navShows = nav && !nav.hidden;
  const anims = [];
  const a = (el, kf, o = {}) => { const x = el.animate(kf, { duration: DUR, easing: EASE, fill: "backwards", ...o }); anims.push(x); return x; };
  const d = dim();
  const m = changeMotion(kind, reduce());
  if (m) {
    mount(g, "over fade");
    phone.classList.add("ng-run");
    if (navShows) phone.classList.add("ng-navup");
    a(g.el, [{ opacity: 1 }, { opacity: 0 }], { ...m.out, fill: "forwards" });
    if (m.in) a(screen, [{ opacity: 0, transform: `scale(${m.in.from})` }, { opacity: 1, transform: "none" }], { duration: m.in.duration, delay: m.in.delay, easing: m.in.easing, fill: "backwards" });
  } else if (kind === "push") {
    mount(g, "under");
    d.className = "ng-dim under"; phone.insertBefore(d, nav);
    phone.classList.add("ng-run", "ng-top");
    a(screen, [{ transform: "translateX(100%)" }, { transform: "none" }]);
    a(g.el, [{ transform: "none" }, { transform: `translateX(${-UNDER_SHIFT * 100}%)` }], { fill: "forwards" });
    a(d, [{ opacity: 0 }, { opacity: 1 }], { fill: "forwards" });
  } else if (kind === "pop") {
    mount(g, "over");
    d.className = "ng-dim over"; phone.insertBefore(d, g.el);
    phone.classList.add("ng-run");
    if (navShows && g.nav) phone.classList.add("ng-navup");
    a(g.el, [{ transform: "none" }, { transform: "translateX(100%)" }], { fill: "forwards" });
    a(screen, [{ transform: `translateX(${-UNDER_SHIFT * 100}%)` }, { transform: "none" }]);
    if (navShows && !g.nav) a(nav, [{ transform: `translateX(${-UNDER_SHIFT * 100}%)` }, { transform: "none" }]);
    a(d, [{ opacity: 1 }, { opacity: 0 }], { fill: "forwards" });
  }
  const done = () => {
    if (run !== me) return;
    run = null;
    for (const x of anims) x.cancel();
    g.el.remove(); d.remove();
    phone.classList.remove("ng-run", "ng-top", "ng-navup");
  };
  const me = { done };
  run = me;
  Promise.all(anims.map(x => x.finished)).then(done, () => {});
  // a hidden page pauses animations: never leave the copy up
  setTimeout(done, (m ? m.total : DUR) + 400);
}
/** End a change still moving (another change starts, or a swipe begins). */
function finishRun() { if (run) run.done(); }

/* ---------- the edge swipe ---------- */
/** Where Back goes from here, when the edge swipe may take you there (null: a tab, a sheet, the tour …). */
function backHere() {
  const r = REG[UI.view];
  if (!r?.back || !ready) return null;
  if (document.querySelector("#scrim.on") || !document.getElementById("lock")?.hidden || A.tourActive?.()) return null;
  const l = loc();
  if (isRoot(l) || (r.can && !r.can())) return null;
  return r;
}
let drag = null;
function onStart(e) {
  if (drag) endDrag(false);
  if (e.touches.length !== 1) return;
  const t = e.touches[0], phone = $("#phone");
  // the app is full screen (styles.css): most touches are ruled out before anything is measured
  if (!phone || t.clientX > EDGE_PX + 1) return;
  const box = phone.getBoundingClientRect();
  if (!edgeStart(t.clientX - box.left)) return;
  const r = backHere();
  if (!r) return;
  drag = { r, x0: t.clientX, y0: t.clientY, lx: t.clientX, lt: e.timeStamp, vx: 0, dx: 0, w: box.width, state: "maybe" };
}
function onMove(e) {
  if (!drag) return;
  const t = e.touches[0];
  if (!t) return;
  const dx = t.clientX - drag.x0, dy = t.clientY - drag.y0;
  if (drag.state === "maybe") {
    const i = edgeIntent(dx, dy);
    if (!i) return;
    if (i === "no") { drag = null; return; }
    begin();
  }
  e.stopPropagation(); // the page's own swipes (the calendar's months) never see this one
  const dt = e.timeStamp - drag.lt;
  if (dt > 0) drag.vx = 0.7 * ((t.clientX - drag.lx) / dt) + 0.3 * drag.vx;
  drag.lx = t.clientX; drag.lt = e.timeStamp;
  drag.dx = Math.max(0, dx);
  place(drag.dx);
}
function begin() {
  finishRun();
  drag.state = "drag";
  if (reduce()) return; // no motion: going back happens on release
  const phone = $("#phone"), nav = $("#nav");
  const dest = drag.r.dest?.();
  let g = null;
  for (let i = stack.length - 2; i >= 0; i--) if (stack[i].loc === dest) { g = stack[i].ghost; break; }
  const dv = dest ? String(dest).split(":")[0] : "";
  if (!g && dv && dv !== UI.view) g = snapHidden(dv);
  drag.g = g;
  const d = dim();
  if (g) mount(g, "under");
  d.className = "ng-dim under"; phone.insertBefore(d, nav);
  phone.classList.add("ng-run", "ng-top", "ng-drag");
  drag.lt0 = $(".ltbar");
}
function place(dx) {
  if (reduce() || !drag) return;
  const w = drag.w, p = edgeProgress(dx, w), s = $("#screen");
  const tr = `translate3d(${dx}px,0,0)`;
  s.style.transform = tr;
  if (drag.lt0) drag.lt0.style.transform = tr;
  if (drag.g) drag.g.el.style.transform = `translate3d(${underX(p, w)}px,0,0)`;
  dim().style.opacity = String(1 - p);
}
function onEnd(e) {
  if (!drag) return;
  if (drag.state !== "drag") { drag = null; return; }
  e.stopPropagation();
  const go = e.type === "touchend" && edgeRelease(drag.dx, drag.vx, drag.w);
  endDrag(go);
}
function endDrag(go) {
  const dr = drag; drag = null;
  if (!dr || dr.state !== "drag") return;
  if (reduce()) { if (go) asBack(() => dr.r.back()); return; } // not silent: it plays the short fade
  const s = $("#screen"), w = dr.w, d = dim();
  const from = edgeProgress(dr.dx, w), to = go ? 1 : 0;
  const ms = Math.max(140, SETTLE * Math.abs(to - from) / 0.6);
  const o = { duration: Math.min(SETTLE, ms), easing: EASE, fill: "forwards" };
  const anims = [
    s.animate([{ transform: `translate3d(${dr.dx}px,0,0)` }, { transform: `translate3d(${to * w}px,0,0)` }], o),
    d.animate([{ opacity: 1 - from }, { opacity: 1 - to }], o),
  ];
  if (dr.lt0) anims.push(dr.lt0.animate([{ transform: `translate3d(${dr.dx}px,0,0)` }, { transform: `translate3d(${to * w}px,0,0)` }], o));
  if (dr.g) anims.push(dr.g.el.animate([{ transform: `translate3d(${underX(from, w)}px,0,0)` }, { transform: `translate3d(${underX(to, w)}px,0,0)` }], o));
  let over = false;
  const done = () => {
    if (over) return; over = true;
    if (go) back(dr);
    cleanDrag(dr);
    for (const x of anims) x.cancel();
  };
  anims[0].onfinish = done;
  setTimeout(done, o.duration + 300);
}
function cleanDrag(dr) {
  const s = $("#screen");
  if (s) s.style.transform = "";
  if (dr.lt0) dr.lt0.style.transform = "";
  if (dr.g) { dr.g.el.remove(); dr.g.el.style.transform = ""; }
  const d = dim(); d.remove(); d.style.opacity = "";
  $("#phone")?.classList.remove("ng-run", "ng-top", "ng-drag");
}
/** Go back for real, without its own animation (the swipe already showed it). */
function back(dr) {
  silent = true;
  try { asBack(() => dr.r.back()); } finally { silent = false; }
}

/* ---------- start ---------- */
export function initNav() {
  const phone = $("#phone");
  if (!phone || typeof document.addEventListener !== "function") return;
  A.navWill = will;
  // the sheets' spring (css/polish.css reads these; without them it falls back to a cubic-bézier overshoot)
  const lin = typeof CSS !== "undefined" && !!CSS.supports?.("transition-timing-function", "linear(0, 1)");
  const sp = spring(...SPRING_SHEET, lin), rs = document.documentElement.style;
  rs.setProperty("--sp-sheet-ease", sp.easing);
  rs.setProperty("--sp-sheet-dur", sp.duration + "ms");
  // every Back the app has, so its change animates as one (inline handlers look these up at tap time)
  for (const k of ["settingsBack", "settingsDone", "tlBack", "closeQibla"]) {
    const f = A[k];
    if (typeof f === "function" && !f._back) { A[k] = (...a) => asBack(() => f(...a)); A[k]._back = true; }
  }
  stack = [{ loc: loc() }];
  document.addEventListener("touchstart", onStart, { capture: true, passive: true });
  document.addEventListener("touchmove", onMove, { capture: true, passive: true });
  document.addEventListener("touchend", onEnd, { capture: true, passive: true });
  document.addEventListener("touchcancel", onEnd, { capture: true, passive: true });
  // the first screen is drawn without a transition
  requestAnimationFrame(() => { ready = true; });
}

/** For tests and the Playwright checks: the stack as locations. */
export const _nav = { stack: () => stack.map(e => e.loc), hasGhost: () => stack.map(e => !!e.ghost) };

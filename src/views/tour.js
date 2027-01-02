/* The onboarding tour: a calm spotlight tour of Today, offered on You're all set ("Show me around") and replayed from
   Settings → Help & feedback. Steps come from guide.tourSteps (steps for features that are off are left out):
   the arch · the current prayer's row (a short swipe demo) · the calendar (a mini week and a day ahead's real times) ·
   Good deeds and Make-ups · Read and Progress · your initial (Settings) · Log from anywhere (You're all set on the web).
   The overlay sits in #phone, outside the views, so Today's redraws never remove it; the page behind is inert while
   it shows. Skip, Start, Escape and the phone's back button all end it (main.js). Approved design:
   design-review/mockups2/redesign/onboarding (proto.js, proto.css). */
import { S, UI, A, $, NOW, todayKey, onRender, commit } from "../app.js";
import * as store from "../store.js";
import { Capacitor } from "@capacitor/core";
import { GUIDE as G, TOUR as T, SETUP_X, APP, ROW_SWIPE as RS, NOTIFY, prayerName } from "../strings.js";
import { NOTIFY_ACTION, snoozeMinOf } from "../notify.js";
import { PRAYERS, esc, fmt12, dkey, addDays } from "../util.js";
import { timesFor, currentWindow, nextPrayer, ishaBestBefore } from "../times.js";
import { isNative } from "../platform.js";
import { tourSteps, tourDue, endTour, tipDue, dismissTip } from "../guide.js";
import { ic, pName, statusMark } from "./home.js";

let steps = null, idx = 0, el = null, returnFocus = null, starting = false;

/* ---------- pieces of the tips ---------- */
const P = {
  book: '<path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5z"/><path d="M12 6.5v13"/>',
  bars: '<path d="M6 20V11M12 20V4M18 20v-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
};
const svg = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${P[k]}</svg>`;
/** A small round icon inside the text, as on Today (the compass, ⋯); `label` is what a screen reader says. */
const chip = (inner, label = "") => `<span class="tour-ic"${label ? ` role="img" aria-label="${esc(label)}"` : ' aria-hidden="true"'}>${inner}</span>`;
const para = h => (h ? `<p>${h}</p>` : "");
const dots = (n, of) => `<span class="tour-dots" role="img" aria-label="${esc(G.stepOf(n, of))}">${Array.from({ length: of }, (_, i) => `<i class="${i + 1 === n ? "on" : i + 1 < n ? "past" : ""}"></i>`).join("")}</span>`;

/** The prayer that's in now (or the next one): { p, at, key, date }, for the swipe demo and the finish card. */
function nowPrayer() {
  const now = NOW(), cw = currentWindow(now, S.settings), nx = nextPrayer(now, S.settings);
  const p = cw?.p || nx.p;
  return { p, at: cw ? timesFor(cw.date, S.settings)[p] : nx.time, key: cw ? dkey(cw.date) : todayKey(), date: cw ? cw.date : nx.date || nx.time };
}

/* The swipes on a prayer row (src/row-swipe.js), as a short loop in Today's own colours: the row slides right over a
   soft green ✓ On time, further over a deep green ✓✓ In congregation (not for sisters: logButtons has none), then
   left over a grey ⋯ Options. With reduced motion the same moments are still frames, one under the other. */
const SW_ICON = {
  one: svg("check"),
  two: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12.5l4.2 4.2L15 8.4"/><path d="M11 16.2l.5.5L21.5 7"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true" class="fill"><circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/></svg>',
};
export function swipeDemo(cong = true) {
  const { p, at, key } = nowPrayer();
  const bg = (cls, icon, label) => `<span class="sw-bg ${cls}"><span class="sw-i">${icon}</span><b>${esc(label)}</b></span>`;
  const layers = bg("l1", SW_ICON.one, RS.ontime) + (cong ? bg("l2", SW_ICON.two, RS.congregation) : "") + bg("r", SW_ICON.more, RS.more);
  const row = f => `<span class="sw-row">${f ? '<i class="sw-f"></i>' : ""}<span class="nm">${esc(pName(p, key))}</span><span class="tm">${esc(fmt12(at))}</span>${statusMark(null, "z-now")}</span>`;
  const box = cls => `<div class="tour-sw ${cls}">${layers}${row(cls === "anim")}</div>`;
  const frames = ["at-ontime", ...(cong ? ["at-cong"] : []), "at-more"].map(box).join("");
  return `<div class="tour-swd${cong ? "" : " sis"}" aria-hidden="true">${box("anim")}<div class="tour-sw-frames">${frames}</div></div>`;
}

/* A week in the calendar: three days back (what was logged), today, three days ahead; the last one chosen, its real
   prayer times under it (times.timesFor). Someone with nothing logged yet sees an example of logged days. */
const BAR = { congregation: "c", ontime: "o", madeup: "u", missed: "x" };
const SAMPLE = {
  m: [["congregation", "ontime", "ontime", "missed", "ontime"], ["congregation", "congregation", "ontime", "ontime", "congregation"], ["congregation", "ontime", "madeup", "ontime", "ontime"]],
  f: [["ontime", "ontime", "ontime", "missed", "ontime"], ["ontime", "ontime", "ontime", "ontime", "ontime"], ["ontime", "ontime", "madeup", "ontime", "ontime"]],
};
const longDay = d => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(d);
export function calWeek(now = NOW()) {
  const tk = todayKey(), days = [-3, -2, -1, 0, 1, 2, 3].map(i => addDays(now, i));
  const past = days.slice(0, 3).map(d => PRAYERS.map(p => store.prayerStatus(S, dkey(d), p)));
  const real = past.some(sts => sts.some(Boolean));
  const sample = SAMPLE[S.profile?.gender === "f" ? "f" : "m"];
  const bars = sts => `<span class="pp">${sts.map(s => `<i class="${BAR[s] || ""}"></i>`).join("")}</span>`;
  const cells = days.map((d, i) => {
    const k = dkey(d), cls = k === tk ? "t" : k > tk ? "f" : "";
    const marks = k > tk ? `<span class="pp none"></span>` : bars(i < 3 ? (real ? past[i] : sample[i]) : PRAYERS.map(p => store.prayerStatus(S, k, p)));
    return `<span class="d ${cls}${i === 6 ? " sel" : ""}"><b>${d.getDate()}</b>${marks}</span>`;
  }).join("");
  const ahead = days[6], t = timesFor(ahead, S.settings), ak = dkey(ahead);
  const times = PRAYERS.map(p => `<span>${esc(pName(p, ak))}<b>${esc(fmt12(t[p]).replace(/ [AP]M$/, ""))}</b></span>`).join("");
  return `<div class="tour-cal" aria-hidden="true">${cells}</div><div class="tour-ahead" aria-hidden="true"><span class="h">${esc(T.calAhead(longDay(ahead)))}</span><div class="ts">${times}</div></div>`;
}

/** Each step's [title, body HTML]. */
const TEXT = {
  now: s => {
    const q = chip(ic("qibla", ""), T.icQibla), m = chip(ic("dots", ""), T.icMore);
    if (s.variant === "next") return [T.nextT, para(T.nextP) + para(T.nextTools(q))];
    if (s.variant === "remember") return [T.nowT, para(T.remP) + para(T.remTools(q, m))];
    return [T.nowT, para(T.nowP) + para(T.nowTools(q, m, s.sunnah))];
  },
  row: s => [T.rowT, swipeDemo(s.variant !== "sister") + para(esc(T.rowP[s.variant] || T.rowP.brother)) + para(T.leftP(s.excused)) + `<p class="tour-note">${esc(T.tapP)}</p>`],
  cal: () => [T.calT, calWeek() + para(esc(T.calP))],
  pills: s => (s.variant === "both" ? [T.pillsT, para(T.pillsDeeds) + para(T.pillsMk)]
    : s.variant === "deeds" ? [T.deedsT, para(esc(T.deedsP))] : [T.mkT, para(esc(T.mkP))]),
  tabs: s => {
    const read = s.variant.includes("read"), mk = s.variant.includes("makeups"), prog = mk || s.variant.includes("progress");
    if (read && prog) return [T.tabsT, para(T.readLine(chip(svg("book")))) + para((mk ? T.progMkLine : T.progLine)(chip(svg("bars"))))];
    if (read) return [T.readT, para(esc(T.readP))];
    return [T.progT, para(esc(mk ? T.progMkP : T.progP))];
  },
  me: s => [T.meT, para(esc(T.meP(s.pv))) + para(T.meAgain)],
};

/** The finish card on the phone app: a reminder (its real buttons, notify.js) and the widget, with the prayer that's
    in now (or next); then the app-icon shortcuts, and on iPhone Siri. */
function finishNative(n, of, ios) {
  const { p, key, date } = nowPrayer();
  const nm = pName(p, key), sister = store.genderOf(S) === "f";
  // the reminder's own words (notify.js planNotifications): ʿIshāʾ's says when it is best prayed by
  const ti = p === "Isha" ? NOTIFY.begunTitle(nm) : NOTIFY.prayerTitle(nm);
  const bb = p === "Isha" ? ishaBestBefore(date, S.settings) : null, bd = bb ? NOTIFY.bestBeforeBody(fmt12(bb)) : NOTIFY.prayerBody(nm);
  const A_ = NOTIFY_ACTION, min = snoozeMinOf(S.settings), snz = A_.snooze(min); // the chosen snooze length
  const acts = sister ? [A_.ontime, snz] : [A_.congregation, A_.ontime, snz];
  const left = $("#v-home .zt-hero .zt-cd")?.textContent || "";
  const i = PRAYERS.indexOf(p);
  const rings = PRAYERS.map((_, j) => (j < i ? `<i class="d">${svg("check")}</i>` : j === i ? `<i class="n"></i>` : "<i></i>")).join("");
  return `<div class="tour-card tour-fin" tabindex="-1"><h3 id="tourT">${esc(T.finT)}</h3><div id="tourP"><p class="tour-fin-p">${T.finP(min)}</p></div>
    <p class="tour-lbl" aria-hidden="true">${esc(T.finRem)}</p>
    <div class="tour-notif" aria-hidden="true"><div class="h"><img src="logo/zad-symbol.png" alt="">${esc(APP.name)}<span>${esc(SETUP_X.now)}</span></div><b class="ti">${esc(ti)}</b><p class="bd">${esc(bd)}</p><div class="acts">${acts.map(a => `<span>${esc(a)}</span>`).join("")}</div></div>
    <p class="tour-lbl" aria-hidden="true">${esc(T.finWid)}</p>
    <div class="tour-wid" aria-hidden="true"><span class="t"><b>${esc(nm)}</b>${left ? `<small>${esc(left)}</small>` : ""}</span><span class="ps">${rings}</span></div>
    <p class="tour-fin-p tour-fin-more" id="tourP2">${esc(T.finMore(ios, prayerName(p)))}</p>
    <p class="tour-foot">${esc(T.finFoot)}</p>${dots(n, of)}<button type="button" class="tour-start" onclick="A.tourEnd()">${esc(G.start)}</button></div>`;
}
const finishWeb = (n, of) => `<div class="tour-card" tabindex="-1"><img class="tour-logo" src="logo/zad-symbol@2x.png" alt="" width="46" height="58"><h3 id="tourT">${esc(G.finishT)}</h3><p id="tourP">${esc(G.finishP)}</p>${dots(n, of)}<button type="button" class="tour-start" onclick="A.tourEnd()">${esc(G.start)}</button></div>`;

/* ---------- geometry (relative to #phone) ---------- */
function rel(r, pad = 0) {
  const ph = $("#phone").getBoundingClientRect();
  return { x: r.left - ph.left - pad, y: r.top - ph.top - pad, w: r.width + pad * 2, h: r.height + pad * 2 };
}
/** One box around all of `els` (the ones that are there and drawn). */
function union(els, pad, rad) {
  const rs = els.filter(Boolean).map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
  if (!rs.length) return null;
  const l = Math.min(...rs.map(r => r.left)), t = Math.min(...rs.map(r => r.top)), R = Math.max(...rs.map(r => r.right)), B = Math.max(...rs.map(r => r.bottom));
  return [{ ...rel({ left: l, top: t, width: R - l, height: B - t }, pad), rad }];
}
/** Keep a hole on screen: 5px from every edge. */
function clampHole(r, W, H) {
  const x2 = Math.min(W - 5, r.x + r.w), y2 = Math.min(H - 5, r.y + r.h);
  r.x = Math.max(5, r.x); r.y = Math.max(5, r.y);
  r.w = Math.max(0, x2 - r.x); r.h = Math.max(0, y2 - r.y);
  return r;
}
const q = s => $(s);
const qa = s => [...document.querySelectorAll(s)];
/** The holes for a step: [{ x, y, w, h, rad }], or null when its target isn't on screen. */
function holesFor(step) {
  switch (step.target) {
    case "hero": return union(qa("#v-home .zt-hero > *"), 6, 26);
    case "row": return union([q("#v-home .zt-row.cur") || q("#v-home .zt-list")], 4, 18);
    case "cal": return union([q("#v-home .zt-top .zt-ib")], 4, 30);
    case "pills": return union([q("#v-home .zt-pills")], 6, 24);
    case "tabs": return union(step.tabs.map(t => q(`#nav [data-v="${t}"]`)), 3, 20);
    case "me": return union([q("#v-home .zt-top .zt-av"), q("#v-home .zt-top .pv-chip")], 4, 30);
    default: return null;
  }
}
const rrect = ({ x, y, w, h, rad }) => {
  const r = Math.max(0, Math.min(rad, w / 2, h / 2));
  return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
};

/* ---------- drawing ---------- */
/** Scroll Today (one page) so the step's target is in view: the top for the arch and the header buttons. */
function scrollFor(step) {
  const pg = $("#zt-page");
  if (["hero", "cal", "me"].includes(step.target)) { if (pg) pg.scrollTop = 0; return; }
  const sel = { row: ".zt-row.cur", pills: ".zt-pills" }[step.target];
  const e = sel && $("#v-home " + sel);
  e?.scrollIntoView?.({ block: "center", behavior: "auto" });
}

function draw() {
  const step = steps[idx], n = idx + 1, of = steps.length;
  el.setAttribute("aria-labelledby", "tourT"); el.setAttribute("aria-describedby", "tourP");
  if (step.id === "finish") {
    el.className = "tour fin";
    if (step.variant === "native") el.setAttribute("aria-describedby", "tourP tourP2");
    el.innerHTML = step.variant === "native" ? finishNative(n, of, step.ios) : finishWeb(n, of);
    el.querySelector(".tour-card").focus({ preventScroll: true }); // the dialog itself: read as title + text, Tab reaches Start
    return;
  }
  const [title, html] = TEXT[step.id](step);
  el.className = "tour";
  el.innerHTML = `<svg class="tour-dim" aria-hidden="true"><path fill-rule="evenodd" d=""/></svg><div class="tour-rings"></div>
    <div class="tour-tip" tabindex="-1"><i class="tour-arrow"></i><h3 id="tourT">${esc(title)}</h3><div class="tour-body" id="tourP">${html}</div>
    <div class="tour-ft"><button type="button" class="tour-skip" onclick="A.tourEnd()">${esc(G.skip)}</button>${dots(n, of)}<button type="button" class="tour-next" onclick="A.tourNext()">${esc(G.next)}</button></div></div>`;
  if (!place()) { A.tourNext(); return; }
  el.querySelector(".tour-tip").focus({ preventScroll: true }); // the dialog itself: read as title + text, Tab reaches the buttons
}

/** Position the dim, ring and tip for the current step. False when the target is missing. */
function place() {
  if (!el || !steps) return false;
  const step = steps[idx];
  if (step.id === "finish") return true;
  const ph = $("#phone").getBoundingClientRect(), W = ph.width, H = ph.height;
  const raw = holesFor(step);
  if (!raw) return false;
  const holes = raw.map(r => clampHole(r, W, H)).filter(r => r.w > 0 && r.h > 0);
  if (!holes.length) return false;
  const svgEl = el.querySelector(".tour-dim");
  svgEl.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svgEl.querySelector("path").setAttribute("d", `M0 0H${W}V${H}H0Z` + holes.map(rrect).join(""));
  el.querySelector(".tour-rings").innerHTML = holes.map(r => `<div class="tour-hole" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;border-radius:${r.rad}px"></div>`).join("");
  // the tip: below or above the hole, whichever fits (prefer the side with more room). When neither fits (large
  // text, a small phone) it takes the larger side and its text scrolls; it never covers the hole unless it must.
  const tip = el.querySelector(".tour-tip"), GAP = 14, M = 8;
  tip.style.maxHeight = "";
  let th = tip.offsetHeight;
  const top = Math.min(...holes.map(r => r.y)), bot = Math.max(...holes.map(r => r.y + r.h));
  const roomBelow = H - M - (bot + GAP), roomAbove = top - GAP - M;
  const preferBelow = (top + bot) / 2 < H / 2;
  const [first, second] = preferBelow ? [["below", roomBelow], ["above", roomAbove]] : [["above", roomAbove], ["below", roomBelow]];
  let side = th <= first[1] ? first[0] : th <= second[1] ? second[0] : "";
  if (!side) {
    const big = roomBelow >= roomAbove ? ["below", roomBelow] : ["above", roomAbove];
    if (big[1] >= 200) { side = big[0]; tip.style.maxHeight = `${Math.floor(big[1])}px`; th = tip.offsetHeight; }
  }
  let y = side === "below" ? bot + GAP : side === "above" ? top - GAP - th : (preferBelow ? H - th - M : M);
  y = Math.max(M, Math.min(H - th - M, y));
  tip.classList.remove("below", "above", "flat");
  tip.classList.add(side || "flat");
  tip.style.top = `${Math.round(y)}px`; tip.style.bottom = "auto";
  const h0 = holes[0], tl = tip.offsetLeft, tw = tip.offsetWidth;
  const cx = Math.max(tl + 30, Math.min(tl + tw - 30, h0.x + h0.w / 2)) - tl;
  el.querySelector(".tour-arrow").style.left = `${Math.round(cx - 7)}px`;
  return true;
}

/* ---------- first-open tips (the calendar, Progress) ----------
   The gold card of the tool tips (css/tour.css .tl-tip), once each: Got it remembers it in S.settings.help.tips
   (guide.js, so it syncs), and Replay the tour brings it back. */
const TIP_ICON = {
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  progress: P.bars,
  read: P.book,
};
/** The tip's HTML, or "" once dismissed. paras: HTML paragraphs (strings.js TOUR). cls: where it sits. */
export function firstTip(kind, paras, cls = "") {
  if (!tipDue(S, kind)) return "";
  return `<div class="tl-tip first ${cls}" role="note" data-tip="${kind}"><span class="tl-tip-ic"><svg viewBox="0 0 24 24" aria-hidden="true">${TIP_ICON[kind]}</svg></span><div class="tl-tip-b">${paras.filter(Boolean).map(h => `<p>${h}</p>`).join("")}<button type="button" class="tl-tip-btn" onclick="A.firstTipGot('${kind}')">${esc(G.gotIt)}</button></div></div>`;
}
A.firstTipGot = kind => {
  const tip = document.querySelector(`[data-tip="${kind}"]`), hadFocus = !!tip?.contains(document.activeElement);
  dismissTip(S, kind);
  tip?.remove();
  commit();
  if (hadFocus) $("#nav button.on")?.focus({ preventScroll: true });
};

/* ---------- flow ---------- */
/** What Today shows right now, for guide.tourSteps. */
function env() {
  const hero = q('#v-home .zt-hero [data-f="pray"]') ? "pray" : q('#v-home .zt-hero [data-f="hmore"]') ? "remember" : "next";
  return { hero, chips: !!q("#v-home .zt-hero .zt-chips"), mkPill: !!q('#v-home [data-f="mkline"]'),
    // the phone app ends on Log from anywhere (a dev-only flag lets the screenshot script show it on the web;
    // __zadNativeTour = "ios" shows the iPhone card)
    native: isNative() || !!(import.meta.env?.DEV && globalThis.__zadNativeTour),
    ios: Capacitor.getPlatform() === "ios" || !!(import.meta.env?.DEV && globalThis.__zadNativeTour === "ios") };
}
function start() {
  starting = false;
  // not under a sheet, the app lock or the age screen (views/age-gate.js): it waits for the next redraw
  if (steps || UI.view !== "home" || !tourDue(S) || $("#scrim")?.classList.contains("on") || !$("#lock")?.hidden || $("#agegate")?.hidden === false) return;
  steps = tourSteps(S, env()); idx = 0;
  returnFocus = document.activeElement;
  el = document.createElement("div");
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
  el.addEventListener("keydown", onKey);
  $("#phone").appendChild(el);
  $("#screen").inert = $("#nav").inert = true;
  scrollFor(steps[0]);
  draw();
}
function onKey(e) {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); A.tourEnd(); return; }
  if (e.key !== "Tab") return;
  const f = [...el.querySelectorAll("button")];
  if (!f.length) return;
  const i = f.indexOf(document.activeElement);
  e.preventDefault();
  f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
}
A.tourNext = () => {
  if (!steps) return;
  if (idx >= steps.length - 1) { A.tourEnd(); return; }
  idx++;
  scrollFor(steps[idx]);
  draw();
};
/** Skip, Start, Escape and the phone's back button all end it: it never shows again until Replay. */
A.tourEnd = () => {
  if (!steps) return;
  steps = null;
  el?.remove(); el = null;
  $("#screen").inert = $("#nav").inert = false;
  endTour(S);
  commit();
  const pg = $("#zt-page"); if (pg) pg.scrollTop = 0; // back to the top of Today
  const back = returnFocus && document.contains(returnFocus) && returnFocus !== document.body ? returnFocus : null;
  (back || $("#nav button.on") || $("#v-home .zt-av"))?.focus({ preventScroll: true });
  returnFocus = null;
};
A.tourActive = () => !!steps;
/** For tests: the step being shown. */
export const _tour = { step: () => steps?.[idx] || null, start, TEXT };

onRender(() => {
  if (steps) {
    if (UI.view !== "home") A.tourEnd(); else place();
    return;
  }
  if (!starting && UI.view === "home" && tourDue(S)) { starting = true; setTimeout(start, 450); }
});
addEventListener("resize", () => { if (steps) place(); });

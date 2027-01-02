/* Qurʾān: mushaf picker (MP2) and the page reader with tap-for-bars (QR-A). Text, fonts and
   pages come from src/tools/quran-data.js (public/quran). Nothing is typed by hand here. */
import { A, S, $, NOW, todayKey, esc, I, T, open, redraw, part, persist, toast, openSheet, closeSheet, head, info, COMMON, store } from "./core.js";
import { createTracker } from "../../quran-track.js";
import { addAutoPages, addAutoSec, dayReading } from "../../quran-goal.js";
import { quranFont } from "./qtext.js";
import { TOOLS_UI, FEEDBACK } from "../../strings.js";
import { FLAG_SVG } from "../../feedback.js";
import { TT } from "./strings-tools.js";
import { doneBar } from "./donebar.js";
import { offerReaderGoal } from "../goals.js";
import { listMushafs, getMushaf, getSurahs, getPage, getPageTranslation, getQuranCredits, loadMushafFont, pageForJuz, pageForSurah, DEFAULT_MUSHAF } from "../../tools/quran-data.js";
import { readerPages, stepSpread, spreadFirst, TABLET_QUERY, SPREAD_QUERY } from "../../tools/quran-spread.js";
import { tick as hTick } from "../../haptics.js";
import { timesFor } from "../../times.js";
import { isNative } from "../../platform.js";
import { dkey } from "../../util.js";
import { SURAH_READS } from "../../reading.js";
import { goFromJuz, goFromSurah, goFromPage } from "../../tools/quran-goto.js";
import { wheelHtml, wheelMount, wheelSet } from "./wheel.js";
import "../../css/quran-hub.css";
import { syncOrientation, isPhone } from "../../orientation.js";

/* ---------- tablets: a bigger page, and two pages side by side in landscape (docs/build/tablet.md) ---------- */
const mq = q => (typeof matchMedia === "function" ? matchMedia(q) : null);
const TABLET = mq(TABLET_QUERY), SPREAD = mq(SPREAD_QUERY), LAND = mq("(orientation: landscape)");
const isTablet = () => !!TABLET?.matches;
const isSpread = () => !!SPREAD?.matches;
/** A phone turned sideways (1 Jan 2027): the page fills the width, larger, and scrolls (css/quran-hub.css .side). */
const isSide = () => !isTablet() && !!LAND?.matches;
/** The pages on screen for page n: [n] on phones and in portrait, [right, left] in a landscape spread. */
const shown = (id, n) => {
  const ix = C.index[id], total = ix?.pages || 610;
  return isSpread() ? readerPages(n, total, spreadFirst(id, ix), true).shown : [n];
};

const NAME = { indopak15: TOOLS_UI.mushaf.indopak15, indopak13: TOOLS_UI.mushaf.indopak13, madani15: TOOLS_UI.mushaf.uthmani15 };
const SUB = { indopak15: "South Asian · hafizi 15-line", indopak13: "South Asian · 13-line", madani15: "Madani mushaf" };
export const mushafName = id => NAME[id] || id;

/* ---------- saved state: S.tools.quran = { mushaf, pages:{id:n}, bookmarks:[{m,n,at}], look, night, trans, turn, read:{day:[n]} } ----------
   turn: false keeps the reader upright on a phone ("Turn sideways for larger text", the Look sheet; src/orientation.js).
   read: the pages read each day before the Qurʾān goal (older saves, still counted); pages and minutes are now kept
   in the day log (day.quran, src/quran-goal.js), counted by the tracker below.
   look: the page look, "light" | "paper" | "night" (7 Dec 2026). Light is the default even when the app is Dark;
   an older save's night: true reads as "night". */
const q = () => part("quran", { mushaf: DEFAULT_MUSHAF, pages: {}, bookmarks: [], look: "", night: false, trans: false, read: {} });
const LOOKS = ["light", "paper", "night"];
export const lookOf = st => (LOOKS.includes(st?.look) ? st.look : st?.night ? "night" : "light");
export const quranMushaf = () => S.tools?.quran?.mushaf || DEFAULT_MUSHAF;
export const quranPage = (id = quranMushaf()) => S.tools?.quran?.pages?.[id] || 1;
/** The page numbers on screen in the reader now: [n], or [right, left] in a tablet's landscape spread (feedback reports one of them). */
export const quranShown = (id = quranMushaf()) => shown(id, T.page || quranPage(id));
export const quranHasStarted = () => !!S.tools?.quran?.pages && Object.keys(S.tools.quran.pages).length > 0;
/** Pages read today: in the reader and with "I read…" (rounded). */
export const pagesToday = () => Math.round(dayReading(S, todayKey()).pages);

/* ---------- loaded data (sync caches that trigger a redraw when ready) ---------- */
const C = { mushafs: null, index: {}, surahs: null, pages: new Map(), font: {}, sample: {} };
let loadingMeta = false;
export function loadQuranMeta() {
  if (loadingMeta || (C.mushafs && C.surahs)) return;
  loadingMeta = true;
  Promise.all([listMushafs(), getSurahs()]).then(([m, s]) => { C.mushafs = m; C.surahs = s; }).catch(() => { C.mushafs = C.mushafs || []; })
    .finally(() => { loadingMeta = false; if (T.screen === "picker" || T.screen === "quran" || T.screen === "hub") redraw(); });
}
export const quranMeta = () => ({ surahs: C.surahs });
export const surahName = n => C.surahs?.[n - 1]?.tr || "";

function ensureIndex(id) {
  if (C.index[id] || C.index[id + "?"]) return;
  C.index[id + "?"] = true;
  getMushaf(id).then(ix => { C.index[id] = ix; return loadMushafFont(id).catch(() => null); }).then(() => { C.font[id] = true; })
    .catch(() => { C.index[id] = { failed: true }; }).finally(() => { if (T.screen === "quran") redraw(); });
}
function ensurePage(id, n) {
  const k = `${id}:${n}`;
  if (C.pages.has(k)) return C.pages.get(k);
  if (!C.pages.has(k + "?")) {
    C.pages.set(k + "?", true);
    getPage(id, n).then(p => C.pages.set(k, p)).catch(() => C.pages.set(k, { failed: true })).finally(() => { if (T.screen === "quran" && quranMushaf() === id && shown(id, T.page).includes(n)) redraw(); });
  }
  return null;
}
const fontFamily = id => `'${C.index[id]?.font?.family || "DigitalKhatt IndoPak"}','Amiri Quran',Amiri,serif`;

/* ---------- picker ---------- */
export function pickerView() {
  loadQuranMeta();
  const cur = quranMushaf();
  const list = C.mushafs || [];
  list.forEach(m => { if (m.available && !C.sample[m.id]) { C.sample[m.id] = "…"; getMushaf(m.id).then(ix => { C.index[m.id] = ix; return Promise.all([loadMushafFont(m.id).catch(() => 0), getPage(m.id, 1)]); }).then(([, p]) => { C.sample[m.id] = (p.lines.find(l => l.type === "bismillah") || p.lines[1] || p.lines[0]).text.replace(/\s*۝.*$/, ""); C.font[m.id] = true; if (T.screen === "picker") redraw(); }).catch(() => { C.sample[m.id] = ""; }); } });
  const order = ["indopak15", "indopak13", "madani15"];
  const rows = order.map(id => list.find(m => m.id === id)).filter(Boolean).map(m => {
    const ok = m.available, on = m.id === cur;
    return `<button type="button" class="tl-mu${on ? " on" : ""}${ok ? "" : " off"}" ${ok ? `onclick="A.tlPickMushaf('${m.id}')"` : "disabled"} role="radio" aria-checked="${on}">
      <span class="tl-radio"></span>
      <span class="tl-mt"><b>${esc(NAME[m.id] || m.title)}</b><small>${esc(SUB[m.id] || "")} · ${TT.pagesN(m.pages)}${ok && m.default ? ` · ${TT.defaultTag}` : ""}</small>
        ${ok && C.sample[m.id] ? `<span class="tl-bis" lang="ar" dir="rtl" style="font-family:${fontFamily(m.id)}">${esc(C.sample[m.id])}</span>` : ""}</span>
      <span class="tl-mbadge ${ok ? "ok" : "no"}">${ok ? TT.offline : TT.notYet}</span></button>`;
  }).join("");
  // "needs its page data first" only under a layout that isn't available yet (UI review B11)
  const someOff = order.some(id => { const m = list.find(x => x.id === id); return m && !m.available; });
  return `${head({ title: TT.mushafTitle, sub: `${TT.quranTitle} · ${TT.mushafSub.toLowerCase()}`, back: "A.tlBack()" })}
    <div class="tl-sech"><h2 class="cap">${TT.scriptLines} ${info("mushaf")}</h2></div>
    <div class="tl-card tl-mlist2" role="radiogroup">${rows || `<p class="tl-note pad">…</p>`}</div>
    ${someOff ? `<p class="tl-cap">${TT.notYetSub}</p>` : ""}
    <div class="tl-card"><button type="button" class="tl-mu" onclick="A.tlCredits()"><span class="tl-mt"><b>Sources &amp; credits</b><small>${TT.dataCredits}</small></span></button></div><div class="space"></div>`;
}
A.tlPickMushaf = id => { const s = q(); s.mushaf = id; persist(); open("quran", { page: quranPage(id), bars: false }); };

/* ---------- reader ---------- */
let touchX = null;

/* ---------- automatic reading for the Qurʾān goal (src/quran-track.js): only while the reader is open ----------
   One 5 s interval while the reader is on screen and the app visible; nothing runs once the reader closes.
   Excused days record nothing (the goal pauses). */
let TR = null, beat = 0;
const ACT = ["pointerdown", "keydown", "wheel", "touchstart"];
const devId = () => {
  try { let d = localStorage.getItem("zad-dev"); if (!d) { d = Math.random().toString(36).slice(2, 8); localStorage.setItem("zad-dev", d); } return d; } catch { return "d"; }
};
const counting = () => !store.isExcusedDay(S, todayKey());
const onAct = () => TR?.interact();
const beatOn = () => { if (!beat && !document.hidden) beat = setInterval(() => TR?.tick(), 5000); };
const beatOff = () => { clearInterval(beat); beat = 0; };
function trackStart() {
  if (TR) return;
  TR = createTracker({
    // reader progress syncs quietly (at most every 5 min and on hide, cloud.js QUIET_MS); closing the reader syncs it
    onPages: keys => { if (counting() && addAutoPages(S, todayKey(), keys)) persist(true); },
    onSec: sec => { if (counting()) { addAutoSec(S, todayKey(), devId(), sec); persist(true); } },
  });
  for (const ev of ACT) document.addEventListener(ev, onAct, { passive: true, capture: true });
  $("#screen")?.addEventListener("scroll", onAct, { passive: true });
  beatOn();
}
function trackStop() {
  if (!TR) return;
  TR.stop(); TR = null; beatOff();
  persist(); // the reading so far goes up with the next sync (3 s), not the quiet one
  for (const ev of ACT) document.removeEventListener(ev, onAct, { capture: true });
  $("#screen")?.removeEventListener("scroll", onAct);
}
if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("visibilitychange", () => { if (!TR) return; TR.hidden(document.hidden); if (document.hidden) beatOff(); else beatOn(); });

export function quranView() {
  loadQuranMeta();
  const id = quranMushaf();
  ensureIndex(id);
  const ix = C.index[id];
  const st = q();
  // T.page stays the page the reader chose (it is what is saved, bookmarked and shown as "last read");
  // ps is only what is drawn: that page, or the [right, left] spread holding it on a tablet in landscape
  const n = T.page = T.page || quranPage(id);
  const ps = shown(id, n);
  const total = ix?.pages || 610;
  const pages = ix && !ix.failed ? ps.map(p => ensurePage(id, p)) : [null];
  const page = pages.find(p => p?.failed) || (pages.every(Boolean) ? pages[0] : null);
  const pageLbl = ps.length > 1 ? TT.pagesOf(ps[0], ps[1], total) : TT.pageOf(n, total);
  const para = ix?.juzStartPage ? ix.juzStartPage.filter(p => p <= n).length : 1;
  const nav = ix?.nav || (id === "madani15" ? "juz" : "para");
  const sName = page?.surahs?.length ? surahName(page.surahs[0]) : "";
  const marked = st.bookmarks.some(b => b.m === id && ps.includes(b.n));
  let man = "";
  const manz = page?.marks?.find(m => m.t === "manzil");
  if (manz) man = ` · ${TT.manzilShort(manz.z)}`;
  const sub = `${nav === "juz" ? TT.juzN(para) : TT.paraN(para)}${man} · ${pageLbl}`;
  let body;
  if (ix?.failed || page?.failed) body = `<div class="tl-qmsg"><p>${TT.pageFail}</p><button class="tl-cta sm" onclick="A.tlQRetry()">${TT.retry}</button></div>`;
  else if (!page || !fontOk(id)) body = `<div class="tl-qmsg"><p>${TT.loadingPage}</p></div>`; // never paint the fallback font (it shows boxes)
  else body = ps.length > 1 ? `<div class="tl-qspread">${ps.map((p, i) => pageHtml(pages[i], id, p)).join("")}</div>` : pageHtml(page, id, n);
  const bars = T.bars ? " bars" : "";
  const look = lookOf(st);
  // fs: full screen (7 Dec 2026): the page runs top to bottom and the bars float over it. With the translation
  // under the page, the reader scrolls as before instead.
  const fs = st.trans ? "" : " fs";
  return `<div class="tl-qr look-${look}${look === "night" ? " night" : ""}${fs}${bars}${isSide() ? " side" : ""}">
    <div class="tl-qtop"><button type="button" class="tl-back" aria-label="${COMMON.back}" onclick="A.tlBack()">${I.back}</button>
      <div class="tl-qt"><b>${esc(sName || TT.quranTitle)}</b><span>${esc(sub)}</span></div>
      <button type="button" class="tl-qib${marked ? " on" : ""}" aria-label="${marked ? TT.unbookmarked : TT.bookmarked}" onclick="A.tlBookmark()">${marked ? I.bookmarkOn : I.bookmark}</button></div>
    <div class="tl-qpagewrap" onclick="A.tlQBars(event)" ontouchstart="A.tlQTouch(event)" ontouchmove="A.tlQTouch(event)" ontouchend="A.tlQTouch(event)" ontouchcancel="A.tlQTouch(event)">${body}</div>
    ${st.trans && page && !page.failed ? `<div class="tl-qtrans" id="qtrans"><h3>${TT.pageTrans}</h3><div id="qtransBody">…</div></div>` : ""}
    ${!T.bars && !sessionStorage.getItem("tlQHint") ? `<div class="tl-qhint" id="qhint">${TT.tapHint}</div>` : ""}
    <div class="tl-qbot"><div class="tl-qslide"><input type="range" min="1" max="${total}" value="${n}" aria-label="${pageLbl}" dir="rtl" oninput="A.tlQSlide(this.value,true)" onchange="A.tlQSlide(this.value)"></div>
      <div class="tl-qmeta"><span><button type="button" class="tl-qpn" aria-label="Next page" onclick="A.tlQPage(1)">‹</button><b>${pageLbl}</b><button type="button" class="tl-qpn" aria-label="Previous page" onclick="A.tlQPage(-1)">›</button></span>
        <button type="button" class="tl-qmu" onclick="A.tlQMushaf()">${esc(NAME[id] || id)} ▾</button></div>
      <div class="tl-qact five"><button type="button" onclick="A.tlGoTo()"><i>${I.list}</i>${TT.goTo}</button>
        <button type="button" onclick="A.tlBookmarks()"><i>${I.bookmark}</i>${TT.bookmarks}</button>
        <button type="button" class="${st.trans ? "on" : ""}" aria-pressed="${st.trans}" onclick="A.tlQTrans()"><i>${I.translate}</i>${TT.translationBtn}</button>
        <button type="button" class="${look !== "light" ? "on" : ""}" aria-haspopup="dialog" onclick="A.tlQLook()"><i>${I.moon}</i>${TT.look}</button>
        <button type="button" aria-label="${FEEDBACK.reportMistake}" onclick="A.fbReportQuran()"><i>${FLAG_SVG}</i>${FEEDBACK.report}</button></div></div>
    ${T.readItem ? doneBar(T.readItem, { next: "A.tlQPage(1)" }) : ""}
  </div>`;
}

function pageHtml(page, id, n) {
  const lines = page.lines.map(l => {
    if (l.type === "header") return `<div class="ql qh"><span>${esc(l.text)}</span></div>`;
    if (l.type === "bismillah") return `<div class="ql qb c"><span>${esc(l.text.replace(/\s*۝\s*$/, ""))}</span></div>`;
    return `<div class="ql${l.centered ? " c" : ""}"><span>${esc(l.text)}</span></div>`;
  }).join("");
  return `<div class="tl-qpage ${id === "madani15" ? "uth" : "ind"}" lang="ar" dir="rtl" style="font-family:${fontFamily(id)}" data-n="${n}">${lines}</div>`;
}

export function quranAfter() {
  const id = quranMushaf(), n = T.page;
  const els = [...document.querySelectorAll("#v-tools .tl-qpage")], el = els[0];
  const ns = els.map(e => +e.dataset.n); // the page, or both pages of a spread
  if (el) { fitAll(els); quranFontReady(id).then(() => { if (el.isConnected) fitAll(els); }); }
  const st = q();
  if (el) {
    // A sūrat opened for its time (Yā-Sīn, al-Mulk, al-Kahf…) never moves "Continue reading": that place is the daily
    // recitation's (7 Dec 2026). Turning to somewhere else with Go to, a bookmark or the slider counts as reading again.
    if (!SURAH_READS[T.readItem] || T.free) st.pages[id] = n;
    // read today (the Qurʾān goal): a page counts after 20 s on screen, or on turning on after 10 s; a spread counts both
    trackStart();
    TR.show(ns.map(p => id + ":" + p));
    persist(true); // the page: reader progress (a quiet sync)
  }
  if (!sessionStorage.getItem("tlQHint")) setTimeout(() => { try { sessionStorage.setItem("tlQHint", "1"); } catch { /* ignore */ } $("#qhint")?.classList.add("gone"); }, 3500);
  if (st.trans && el) Promise.all(ns.map(p => getPageTranslation("pickthall", id, p))).then(lists => {
    const box = $("#qtransBody"); if (!box || T.page !== n) return;
    box.innerHTML = lists.flat().map(x => `<p><b>${x.s}:${x.a}</b> ${esc(x.text || "")}</p>`).join("");
  }).catch(() => { const box = $("#qtransBody"); if (box) box.textContent = TT.pageFail; });
  // full screen: the done bar sits under the bottom bar when the bars show; the new page slides in after a swipe
  const qr = document.querySelector("#v-tools .tl-qr"), rd = qr?.querySelector(".rd-bar");
  if (qr && rd) { qr.classList.add("has-done"); qr.style.setProperty("--rdh", rd.offsetHeight + "px"); }
  if (el && enterFrom) slideIn(ns.length > 1 ? el.parentElement : el);
  readerChrome();
  syncOrientation(true, st.turn !== false); // a phone may turn sideways in the reader (src/orientation.js)
  if (el) awake(true);
  if (el && !entered) { entered = true; if (!askNight(st) && n > 1 && cameFromHub) toast(TT.continuing(n)); cameFromHub = false; }
}
export function quranLeave() { const was = entered; hideNightAsk(); trackStop(); syncOrientation(false); entered = false; if (lock) awake(false); statusBar(true); if (was) offerReaderGoal(); } // read today, no Qurʾān goal: "Make it a goal" (views/goals.js, at most once a week)

/* ---------- full screen (7 Dec 2026) ---------- */
let entered = false, cameFromHub = false, enterFrom = 0, lock = null;
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** The phone's status bar (clock, battery) hides while reading and comes back with the bars. Native only. */
let sbHidden = false;
function statusBar(show) {
  // only when it changes: quranLeave runs on every redraw away from the reader (views/tools/index.js)
  if (!isNative() || show === !sbHidden) return;
  sbHidden = !show;
  import("@capacitor/status-bar").then(({ StatusBar }) => (show ? StatusBar.show() : StatusBar.hide())).catch(() => {});
}
function readerChrome() {
  const qr = document.querySelector("#v-tools .tl-qr");
  if (!qr) return;
  statusBar(!qr.classList.contains("fs") || !!T.bars);
}
/** Keep the screen on while the reader is open (Screen Wake Lock; quietly nothing where it isn't supported). */
function awake(on) {
  if (!on) { lock?.release?.().catch(() => {}); lock = null; return; }
  if (lock || document.hidden || !navigator.wakeLock?.request) return;
  navigator.wakeLock.request("screen").then(l => { lock = l; l.addEventListener?.("release", () => { if (lock === l) lock = null; }); }).catch(() => {});
}
if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("visibilitychange", () => { if (!document.hidden && T.screen === "quran") awake(true); });
/**
 * Late at night with the app in Dark, a light page can be harsh: offer Night once a night (never switch by itself).
 * "Late": from ʿIshāʾ until Fajr. Remembered per night in localStorage. Returns whether it asked.
 */
function askNight(st) {
  if (lookOf(st) !== "light" || document.documentElement.dataset.theme !== "dark") return false;
  const now = NOW(), t = timesFor(now, S.settings);
  if (!(now >= t.Isha || now < t.Fajr)) return false;
  const night = dkey(now < t.Fajr ? new Date(now.getTime() - 864e5) : now);
  try { if (localStorage.getItem("zad-qnight") === night) return false; localStorage.setItem("zad-qnight", night); } catch { return false; }
  toast(TT.nightAsk, { action: { label: TT.nightAskBtn, run: () => A.tlSetLook("night") } });
  return true;
}
/** Leaving the reader takes the Night offer down: its button means nothing off the page (UI review B16). */
function hideNightAsk() {
  const t = typeof document !== "undefined" && document.getElementById?.("toast");
  if (!t || !t.classList?.contains("on") || !String(t.textContent || "").startsWith(TT.nightAsk)) return;
  t.classList.remove("on"); clearTimeout(t._h);
}
/** After a swipe the new page comes in from the side the finger came from. */
function slideIn(node) {
  const from = enterFrom; enterFrom = 0;
  if (reduced()) return;
  node.style.transition = "none";
  node.style.transform = `translateX(${from * 28}%)`;
  node.style.opacity = ".35";
  void node.offsetWidth;
  node.style.transition = "transform .3s cubic-bezier(.32,.72,0,1),opacity .25s ease-out";
  node.style.transform = ""; node.style.opacity = "";
}

/** Phones: fit the page to the width, then fill the screen top to bottom (fillHeight). Tablets: one size for all
 *  pages on screen, up to a larger cap, fitted to both the width and the screen height, then each page box hugs its
 *  widest line (text stays justified). */
function fitAll(els) {
  if (!isTablet()) return els.forEach(p => { fit(p, isSide() ? 72 : 34); fillHeight(p); });
  els.forEach(p => { p.style.width = ""; p.style.flex = ""; });
  const set = fs => els.forEach(p => { p.style.fontSize = fs.toFixed(2) + "px"; });
  // ratios only (rect / rect), so the result holds under any CSS zoom
  const scale = p => (p.getBoundingClientRect().width / p.offsetWidth) || 1;
  const box = p => { const cs = getComputedStyle(p); return p.getBoundingClientRect().width - (parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)) * scale(p); };
  if (els.some(p => box(p) <= 0)) return;
  let fs = 30; set(fs);
  for (let i = 0; i < 4; i++) {
    const r = Math.min(...els.map(p => (box(p) - 3 * scale(p)) / widestLine(p, scale(p))));
    if (r >= 1 && r < 1.01 && i > 0) break;
    fs = Math.max(13, Math.min(64, fs * r)); set(fs);
  }
  // fit the height: the page should not need scrolling (the bars are hidden while reading)
  const wrap = els[0].closest(".tl-qpagewrap");
  const top = els[0].getBoundingClientRect().top - ($("#screen")?.getBoundingClientRect().top || 0) + ($("#screen")?.scrollTop || 0);
  const pad = wrap ? parseFloat(getComputedStyle(wrap).paddingBottom) * scale(els[0]) : 24;
  const avail = innerHeight - Math.max(0, top) - pad;
  for (let i = 0; i < 4; i++) {
    const h = Math.max(...els.map(p => p.getBoundingClientRect().height));
    if (h <= avail || avail < 200) break;
    fs = Math.max(13, fs * avail / h); set(fs);
  }
  // shrink the page boxes to the widest line at this size, so the frame hugs the text like a printed page
  const s = scale(els[0]), cs = getComputedStyle(els[0]);
  const wmax = Math.max(...els.map(p => widestLine(p, s))) / s;
  const pw = Math.ceil(wmax + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + 6);
  els.forEach(p => { p.style.flex = "none"; p.style.width = `min(${pw}px, ${els.length > 1 ? "50%" : "100%"})`; });
}
/** Widest line of a page in screen px (ink included), at its current font size. */
function widestLine(page, s = 1) {
  const spans = [...page.querySelectorAll(".ql:not(.qh) > span")];
  spans.forEach(x => { x.style.display = "inline-block"; x.style.width = "max-content"; });
  let m = 1;
  for (const x of spans) { const r = document.createRange(); r.selectNodeContents(x); m = Math.max(m, x.offsetWidth * s, r.getBoundingClientRect().width); }
  spans.forEach(x => { x.style.display = ""; x.style.width = ""; });
  return m;
}
// re-fit on rotation / resize; turning a tablet between portrait and landscape switches page ⇄ spread
let refitT = 0;
const refit = () => { clearTimeout(refitT); refitT = setTimeout(() => { if (T.screen !== "quran") return; const els = [...document.querySelectorAll("#v-tools .tl-qpage")]; if (els.length) fitAll(els); }, 120); };
if (typeof window !== "undefined") { window.addEventListener("resize", refit); document.fonts?.addEventListener?.("loadingdone", refit); }
const onMode = () => { if (T.screen === "quran") redraw(); };
[TABLET, SPREAD, LAND].forEach(m => m && (m.addEventListener ? m.addEventListener("change", onMode) : m.addListener?.(onMode)));

/** Pick one font size for the page so the widest line (ink included) fits the text box; lines are then justified. */
function fit(page, cap = 34) {
  const cs = getComputedStyle(page);
  const w = page.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); if (w <= 0) return;
  const spans = [...page.querySelectorAll(".ql:not(.qh) > span")];
  // natural width of each line, counting marks that overhang the glyph advances (getBoundingClientRect of a Range)
  const widest = () => {
    spans.forEach(s => { s.style.display = "inline-block"; s.style.width = "max-content"; });
    let m = 1;
    for (const s of spans) {
      const r = document.createRange(); r.selectNodeContents(s);
      m = Math.max(m, s.offsetWidth, r.getBoundingClientRect().width);
    }
    spans.forEach(s => { s.style.display = ""; s.style.width = ""; });
    return m;
  };
  let fs = 30;
  page.style.fontSize = fs + "px";
  for (let i = 0; i < 4; i++) {
    const max = widest();
    if (max <= w - 1 && i > 0) break;
    fs = Math.max(13, Math.min(cap, fs * (w - 3) / max));
    page.style.fontSize = fs.toFixed(2) + "px";
  }
}
/**
 * Full screen on a phone: the page runs from the top of the screen to the bottom. Too tall: a smaller font so every
 * line is on screen. Shorter (most phones): the lines spread out evenly, most of the extra space above each line so
 * the text sits on its rule as in a printed mushaf (capped so a very tall phone doesn't look sparse; then centred).
 */
function fillHeight(page) {
  const wrap = page.closest(".tl-qr.fs .tl-qpagewrap");
  page.style.lineHeight = ""; page.style.removeProperty("--qpt"); page.style.removeProperty("--qpb");
  if (!wrap || isSide()) return; // sideways: the page keeps its width-filling size and scrolls
  const cs = getComputedStyle(wrap), avail = wrap.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  if (avail < 200) return;
  for (let i = 0; i < 4 && page.offsetHeight > avail + 1; i++) {
    const fs = parseFloat(getComputedStyle(page).fontSize) * avail / page.offsetHeight * 0.995;
    page.style.fontSize = Math.max(12, fs).toFixed(2) + "px";
  }
  const extra = avail - page.offsetHeight;
  const lines = page.querySelectorAll(".ql:not(.qh)").length;
  if (extra <= 1 || !lines) return;
  const fsPx = parseFloat(getComputedStyle(page).fontSize), each = Math.min(extra / lines, fsPx * 1.35);
  page.style.setProperty("--qpt", (each * 0.65).toFixed(2) + "px");
  page.style.setProperty("--qpb", (each * 0.35).toFixed(2) + "px");
}
const FONT_OK = {};
const fontOk = id => {
  if (FONT_OK[id]) return true;
  if (!FONT_OK[id + "?"]) { FONT_OK[id + "?"] = true; quranFontReady(id).then(() => { FONT_OK[id] = true; }, () => { FONT_OK[id] = true; }).finally(() => { if (T.screen === "quran" && quranMushaf() === id) redraw(); }); }
  return false;
};

/* ---------- actions ---------- */
A.tlQRetry = () => { Object.keys(C.index).forEach(k => delete C.index[k]); C.pages.clear(); redraw(); };
A.tlQBars = e => {
  if (e.target.closest("button,input")) return;
  T.bars = !T.bars; document.querySelector("#v-tools .tl-qr")?.classList.toggle("bars", T.bars); $("#qhint")?.classList.add("gone");
  try { sessionStorage.setItem("tlQHint", "1"); } catch { /* ignore */ }
  readerChrome();
};
/**
 * Swipe to turn: the page follows the finger sideways, then slides off and the next one comes in (right for the
 * next page, as in an Arabic mushaf), with a light haptic tick. A short or mostly vertical move springs back.
 */
let touchY = 0, dragging = false;
A.tlQTouch = e => {
  const t = e.changedTouches?.[0]; if (!t) return;
  const node = document.querySelector("#v-tools .tl-qpagewrap > .tl-qpage, #v-tools .tl-qpagewrap > .tl-qspread");
  if (e.type === "touchstart") { touchX = t.clientX; touchY = t.clientY; dragging = false; if (node) node.style.transition = "none"; return; }
  if (touchX == null) return;
  const dx = t.clientX - touchX, dy = t.clientY - touchY;
  if (e.type === "touchmove") {
    if (!dragging && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) dragging = true;
    if (dragging && node && !reduced()) node.style.transform = `translateX(${dx}px)`;
    return;
  }
  touchX = null;
  const back = () => { if (!node) return; node.style.transition = "transform .25s cubic-bezier(.32,.72,0,1)"; node.style.transform = ""; };
  if (e.type === "touchcancel" || Math.abs(dx) <= 70 || Math.abs(dx) < Math.abs(dy)) { back(); return; }
  e.preventDefault?.();
  const d = dx > 0 ? 1 : -1;
  if (!node || reduced()) { if (A.tlQPage(d)) hTick(); else back(); return; }
  node.style.transition = "transform .17s ease-in";
  node.style.transform = `translateX(${dx > 0 ? 110 : -110}%)`;
  setTimeout(() => { enterFrom = -Math.sign(dx); if (A.tlQPage(d)) hTick(); else { enterFrom = 0; back(); } }, 160);
};
/** Turn by d pages (a whole spread at a time on a tablet in landscape). Returns whether the page changed. */
A.tlQPage = d => {
  const id = quranMushaf(), ix = C.index[id], total = ix?.pages || 610;
  const n = isSpread() ? stepSpread(T.page || 1, d, total, spreadFirst(id, ix)) : Math.min(total, Math.max(1, (T.page || 1) + d));
  if (n === T.page) return false;
  TR?.turn(d > 0); T.page = n; redraw(); $("#screen").scrollTop = 0;
  return true;
};
A.tlQSlide = (v, live) => {
  const id = quranMushaf(), total = C.index[id]?.pages || 610, ps = shown(id, +v);
  if (live) { const b = document.querySelector("#v-tools .tl-qmeta b"); if (b) b.textContent = ps.length > 1 ? TT.pagesOf(ps[0], ps[1], total) : TT.pageOf(ps[0], total); return; }
  TR?.turn(false); T.free = true; T.page = Math.min(total, Math.max(1, +v || 1)); redraw(); // the page picked, even the left page of a spread
};
A.tlQMushaf = () => open("picker");
/** Night on or off (older callers); the Look sheet is the way in from the reader. */
A.tlQNight = () => A.tlSetLook(lookOf(q()) === "night" ? "light" : "night");
A.tlSetLook = look => {
  if (!LOOKS.includes(look)) return;
  const s = q(); s.look = look; s.night = look === "night"; persist();
  if (document.querySelector("#scrim.on")) closeSheet();
  document.querySelector("#toast")?.classList.remove("on"); // the late-night "Switch to Night?" is answered
  redraw();
};
/** Light · Paper · Night, whatever the app's own theme. */
A.tlQLook = () => {
  const cur = lookOf(q());
  const row = (k, label, sub) => `<button type="button" class="opt${cur === k ? " sel" : ""}" role="radio" aria-checked="${cur === k}" onclick="A.tlSetLook('${k}')"><span class="tl-lk ${k}" aria-hidden="true"></span><div><b>${label}</b><small>${sub}</small></div></button>`;
  // a phone (native): "Turn sideways for larger text", on unless switched off (src/orientation.js)
  const on = q().turn !== false;
  const turn = canTurn() ? `<div class="opts tl-turns"><button type="button" class="opt tl-turn" role="switch" aria-checked="${on}" data-f="turn" onclick="A.tlQTurn()"><div><b>${TT.turnTitle}</b><small>${TT.turnSub}</small></div><span class="switch${on ? " on" : ""}" aria-hidden="true"></span></button></div>` : "";
  openSheet(`<h3>${TT.lookTitle}</h3><div class="opts" role="radiogroup">${row("light", TT.lookLight, TT.lookLightSub)}${row("paper", TT.lookPaper, TT.lookPaperSub)}${row("night", TT.lookNight, TT.lookNightSub)}</div>${turn}`);
};
/** Only where it means something: the app on a phone (the web turns freely; tablets are never held upright). */
const canTurn = () => isNative() && isPhone();
A.tlQTurn = () => {
  const s = q(); s.turn = s.turn === false; persist();
  syncOrientation(T.screen === "quran", s.turn);
  A.tlQLook();
};
// at start a phone holds the app upright; the reader lets it turn (quranAfter / quranLeave, src/orientation.js)
if (typeof window !== "undefined") syncOrientation(false);
A.tlQTrans = () => { const s = q(); s.trans = !s.trans; persist(); redraw(); };
A.tlBookmark = () => {
  const s = q(), id = quranMushaf(), n = T.page, ps = shown(id, n);
  // a spread is bookmarked when either of its pages is; the icon then clears both, else it marks the chosen page
  if (s.bookmarks.some(b => b.m === id && ps.includes(b.n))) { s.bookmarks = s.bookmarks.filter(b => !(b.m === id && ps.includes(b.n))); toast(TT.unbookmarked); } else { s.bookmarks.push({ m: id, n, at: Date.now() }); toast(TT.bookmarked); }
  persist(); redraw();
};
A.tlBookmarks = () => {
  const s = q(), list = s.bookmarks.filter(b => b.m === quranMushaf());
  openSheet(`<h3>${TT.bookmarks}</h3>${list.length ? `<div class="tl-bms">${list.map((b, i) => `<div class="tl-bm"><button type="button" onclick="A.tlJump(${b.n})"><b>${TT.pageOf(b.n, C.index[b.m]?.pages || 610)}</b></button><button type="button" class="x" aria-label="${COMMON.clear}" onclick="A.tlBmDel(${i})">✕</button></div>`).join("")}</div>` : `<p>${TT.noBookmarks}</p>`}<div class="cta"><button class="btn primary" onclick="A.closeSheet()">${COMMON.done}</button></div>`);
};
A.tlBmDel = i => { const s = q(); const own = s.bookmarks.filter(b => b.m === quranMushaf()); const b = own[i]; s.bookmarks = s.bookmarks.filter(x => x !== b); persist(); A.tlBookmarks(); redraw(); };
A.tlJump = n => { closeSheet(); TR?.turn(false); T.free = true; T.page = n; redraw(); $("#screen").scrollTop = 0; };

/* ---------- Go to (1 Jan 2027, owner): one sheet, the Juzʾ and Sūrat wheels side by side and the page ----------
   Turning one wheel moves the other to match and fills in the page (src/tools/quran-goto.js, by this mushaf's own
   index); typing a page moves both wheels. Go opens the page shown. */
const GO = { juz: 1, surah: 1, page: 1 };
/** Fill the Go to sheet from g, leaving the control the user is moving alone. */
function goSet(g, from) {
  Object.assign(GO, g);
  if (from !== "juz") wheelSet("goJ", g.juz - 1);
  if (from !== "surah") wheelSet("goS", g.surah - 1);
  const p = $("#goP"); if (from !== "page" && p) p.value = g.page;
}
A.tlGoTo = (retry = false) => {
  const id = quranMushaf(), ix = C.index[id];
  // not loaded yet (straight from Read's "Go to a juzʾ or page"): load, then open; offline before the index or the
  // sūrat list is cached: the reader's own "couldn't load" message (UI review E31)
  if (!ix?.juzStartPage || !C.surahs?.length) {
    if (retry === true) { goFail("no index"); return; }
    Promise.all([getMushaf(id), getSurahs()]).then(([x, s]) => {
      if (!C.index[id]?.juzStartPage) C.index[id] = x;
      C.surahs = s;
      if (T.screen === "quran") A.tlGoTo(true);
    }, goFail);
    return;
  }
  Object.assign(GO, goFromPage(ix, T.page || quranPage(id)));
  const juz = wheelHtml("goJ", { label: TT.tabJuz, rows: Array.from({ length: 30 }, (_, i) => String(i + 1)), index: GO.juz - 1, onChange: i => goSet(goFromJuz(ix, i + 1), "juz") });
  const sur = wheelHtml("goS", { label: TT.tabSurah, rows: C.surahs.map(s => `${s.n}. ${s.tr}`), index: GO.surah - 1, onChange: i => goSet(goFromSurah(ix, i + 1), "surah") });
  openSheet(`<h3>${TT.goTo}</h3><div class="tl-gow">${juz}${sur}</div>
    <div class="tl-gopg"><label for="goP">${TT.tabPage}</label><input id="goP" type="number" inputmode="numeric" enterkeyhint="go" min="1" max="${ix.pages}" value="${GO.page}" oninput="A.tlGoPageIn(this.value)" onkeydown="if(event.key==='Enter')A.tlGoGo()"><span>${TT.ofN(ix.pages)}</span></div>
    <div class="cta"><button class="btn primary" data-f="go" onclick="A.tlGoGo()">${TT.goBtn}</button></div>`);
  const mount = () => wheelMount("goJ", "goS");
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(mount); else mount();
};
A.tlGoPageIn = v => { const ix = C.index[quranMushaf()], n = parseInt(v); if (ix?.juzStartPage && n >= 1) goSet(goFromPage(ix, n), "page"); };
A.tlGoGo = () => {
  const ix = C.index[quranMushaf()]; if (!ix?.pages) { goFail("no index"); return; }
  const n = parseInt($("#goP")?.value);
  A.tlJump(n >= 1 ? Math.min(ix.pages, n) : GO.page);
};
/** For tests: the Go to sheet's state. */
export const _go = GO;
A.tlGoFilter = v => { const f = v.trim().toLowerCase(); document.querySelectorAll("#goList button").forEach(b => { b.hidden = !!f && !b.dataset.k.includes(f); }); };
const goFail = e => { console.warn("quran go", e?.message || e); toast(TT.pageFail); };
// older callers: straight to a sūrat's or juzʾ's first page
A.tlGoSurah = async n => { try { A.tlJump(await pageForSurah(quranMushaf(), n)); } catch (e) { goFail(e); } };
A.tlGoPara = async n => { try { A.tlJump(await pageForJuz(quranMushaf(), n)); } catch (e) { goFail(e); } };

/** From Read: the reader at your last page ("Continuing from page 212" once it is open). */
/** Read's Continue / Qurʾān recitation: say "Continuing from page N" once the reader is open. */
export function noteContinue() { cameFromHub = true; }
export function openQuran() { cameFromHub = true; open("quran", { page: quranPage(), bars: false }); }

A.tlCredits = async () => {
  let list = [];
  try { list = await getQuranCredits(); } catch { /* shown empty */ }
  openSheet(`<h3>Sources &amp; credits</h3><div class="tl-bms">${list.map(c => `<div class="tl-bm" style="display:block;padding:10px 0"><b>${esc(c.name)}</b><div class="tl-note">${esc(c.what || "")} · ${esc(c.licence || "")}${c.by ? " · " + esc(c.by) : ""}</div></div>`).join("")}</div><div class="cta"><button class="btn primary" onclick="A.closeSheet()">${COMMON.done}</button></div>`);
};

const quranFontReady = id => quranFont(id).then(() => document.fonts?.ready);

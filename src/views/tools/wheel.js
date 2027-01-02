/*
 * A wheel picker (the Qurʾān's Go to, 1 Jan 2027; styles in css/quran-hub.css): a column that scrolls and snaps one
 * row at a time, the chosen row in a band across the middle, the rows above and below fading out.
 * - Finger: scroll-snap does the feel; each new row under the band is a selection-change haptic (native only).
 * - Keyboard: the column is a listbox (role=listbox, aria-activedescendant): ↑ ↓, Page Up / Down (5 rows), Home, End.
 * - A tap on a row above or below the band turns the wheel to it.
 * - set(id, i) moves a wheel from code (the other wheel changed) without a haptic or an onChange back.
 * - Reduced motion: the wheel jumps instead of gliding.
 * It carries no drag-to-close (.no-drag: src/sheet-drag.js leaves it alone).
 */
import { A, esc } from "./core.js";
import { selection } from "../../haptics.js";

const W = {}; // id → { i, n, onChange, lock, raf }
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The HTML of wheel `id`: rows (strings, already plain text), the selected index, its visible label. */
export function wheelHtml(id, { label, rows, index = 0, onChange }) {
  W[id] = { i: index, n: rows.length, onChange, lock: -1, raf: 0 };
  const opt = (t, i) => `<div class="wh-o${i === index ? " on" : ""}" role="option" id="${id}-o${i}" aria-selected="${i === index}" onclick="A.whPick('${id}',${i})">${esc(t)}</div>`;
  // the band comes after the column (drawn under it, z-index) so the column's focus ring can light it
  return `<div class="wh-col"><span class="wh-lb" id="${id}-lb">${esc(label)}</span><div class="wh-box">`
    + `<div class="wh no-drag" id="${id}" role="listbox" tabindex="0" aria-labelledby="${id}-lb" aria-activedescendant="${id}-o${index}" onscroll="A.whScroll('${id}')" onkeydown="A.whKey(event,'${id}')" onpointerdown="A.whTouch('${id}')" ontouchstart="A.whTouch('${id}')" onwheel="A.whTouch('${id}')">`
    + `<div class="wh-pad" aria-hidden="true"></div>${rows.map(opt).join("")}<div class="wh-pad" aria-hidden="true"></div></div><div class="wh-band" aria-hidden="true"></div></div></div>`;
}

const el = id => document.getElementById(id);
/**
 * Where the rows are, from the screen (ratios of rects only, so the sheet's CSS zoom and the text size don't matter):
 * near(): the row under the band; top(i): the scroll position that puts row i there; off(i): how far it is from it.
 */
function geo(box) {
  const o = box.querySelectorAll(".wh-o"), r = box.getBoundingClientRect();
  const scale = (r.height / box.clientHeight) || 1, mid = r.top + r.height / 2;
  const d = i => { const q = o[i]?.getBoundingClientRect(); return q ? (q.top + q.height / 2 - mid) / scale : 0; };
  const h = (o.length > 1 ? (o[1].getBoundingClientRect().top - o[0].getBoundingClientRect().top) / scale : 0) || 44;
  return { near: () => Math.round(-d(0) / h), top: i => box.scrollTop + d(i), off: i => Math.abs(d(i)) };
}
/** Mark row i as the chosen one (aria and the .on class). */
function mark(id, i) {
  const box = el(id); if (!box) return;
  box.querySelector(".wh-o.on")?.classList.remove("on");
  box.querySelector(".wh-o[aria-selected=true]")?.setAttribute("aria-selected", "false");
  const o = el(`${id}-o${i}`); if (o) { o.classList.add("on"); o.setAttribute("aria-selected", "true"); }
  box.setAttribute("aria-activedescendant", `${id}-o${i}`);
}
function scrollTo(id, i, smooth) {
  const box = el(id); if (!box) return;
  const y = geo(box).top(i);
  if (typeof box.scrollTo === "function") box.scrollTo({ top: y, behavior: smooth && !reduced() ? "smooth" : "instant" });
  else box.scrollTop = y;
}

/** After the sheet is on screen: each wheel scrolled to its row (no animation). */
export function wheelMount(...ids) {
  for (const id of ids) {
    const w = W[id], box = el(id); if (!w || !box) continue;
    if (geo(box).off(w.i) >= 1) { w.lock = w.i; scrollTo(id, w.i, false); }
  }
}

/** Move wheel `id` to row i from code: no haptic, no onChange (the other wheel moved it). */
export function wheelSet(id, i) {
  const w = W[id]; if (!w || i === w.i) return;
  w.i = i; w.lock = i; mark(id, i); scrollTo(id, i, true);
}
/** The row chosen on wheel `id`. */
export const wheelIndex = id => W[id]?.i ?? 0;

/** A row chosen by the user (scroll, key or tap): mark it, tick, tell the owner. */
function choose(id, i, fromScroll) {
  const w = W[id]; if (!w) return;
  i = Math.max(0, Math.min(w.n - 1, i));
  if (i === w.i) { if (!fromScroll) scrollTo(id, i, true); return; }
  w.i = i; mark(id, i); selection();
  if (!fromScroll) { w.lock = i; scrollTo(id, i, true); }
  w.onChange?.(i);
}

A.whScroll = id => {
  const w = W[id]; if (!w || w.raf) return;
  w.raf = requestAnimationFrame(() => {
    w.raf = 0;
    const box = el(id); if (!box) return;
    const g = geo(box), i = Math.max(0, Math.min(w.n - 1, g.near()));
    // moving from code (or after a key / tap): wait until it arrives before reading rows again
    if (w.lock >= 0) { if (i === w.lock && g.off(i) < 2) w.lock = -1; return; }
    choose(id, i, true);
  });
};
/** A finger on the wheel takes over from a move still gliding. */
A.whTouch = id => { if (W[id]) W[id].lock = -1; };
A.whPick = (id, i) => choose(id, i, false);
A.whKey = (e, id) => {
  const w = W[id]; if (!w) return;
  const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 }[e.key];
  const to = step ? w.i + step : e.key === "Home" ? 0 : e.key === "End" ? w.n - 1 : null;
  if (to == null) return;
  e.preventDefault();
  choose(id, to, false);
};
/** For tests. */
export const _wheels = W;

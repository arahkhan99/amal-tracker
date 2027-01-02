/*
 * Swipe a prayer row on Today (Dec 2026), as in iPhone lists:
 * - to the right: on time; keep going for in congregation (not for sisters: logButtons has no congregation);
 *   on Jumuʿah (today.isJumuahRow) one line only, and it logs in congregation (A.rowSwipe);
 * - to the left: the row's options (A.rowMore, as a long press or ⋯).
 * A colour and an icon show behind the row while it moves (a tick, a double tick, ⋯); a haptic tick marks each
 * line crossed. Let go before the first line and nothing happens. Logging goes through A.rowSwipe (views/home.js),
 * with the same rules and the Undo toast as a tap. A tap still works exactly as before.
 * Scrolling is never hurt: listeners are passive, a swipe starts only after a clearly sideways move, and the rows
 * have touch-action: pan-y (css/today.css), so the browser leaves sideways moves to us and keeps vertical ones.
 * Thresholds and what a swipe does are pure (src/gestures.js).
 */
import { A, S } from "./app.js";
import { rowIntent, rowZone, rowFollow } from "./gestures.js";
import { tick } from "./haptics.js";
import { menuOpen } from "./ctx-menu.js";
import { logButtons, isJumuahRow } from "./today.js";

const EASE = "cubic-bezier(.32,.72,0,1)";
const reduce = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  l: `<span class="zt-swi one">${svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>')}</span><span class="zt-swi two">${svg('<path d="M2.5 12.5l4.2 4.2L15 8.4"/><path d="M11 16.2l.5.5L21.5 7"/>')}</span>`,
  r: `<span class="zt-swi">${svg('<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>')}</span>`,
};

let sw = null, blockClick = 0;

function onStart(e) {
  if (sw) settle(sw, 0);
  sw = null;
  if (e.touches.length !== 1) return;
  const row = e.target.closest?.("#v-home .zt-row");
  const btn = row?.querySelector(":scope > .zt-tap[data-tap]");
  if (!btn || document.querySelector("#scrim.on")) return;
  const t = e.touches[0], p = btn.dataset.tap, key = btn.dataset.key, jum = isJumuahRow(S, key, p);
  sw = { row, slot: row.parentElement, p, key, x0: t.clientX, y0: t.clientY, dx: 0, jum,
    w: row.getBoundingClientRect().width, cong: !jum && logButtons(S).includes("congregation"), zone: null, state: "maybe", rev: null };
}
function onMove(e) {
  if (!sw) return;
  // the long press opened the row's menu (src/ctx-menu.js): the same finger moving on is not a swipe
  if (menuOpen()) { if (sw.state === "swipe") cleanup(sw); sw = null; return; }
  const t = e.touches[0];
  if (!t) return;
  const dx = t.clientX - sw.x0, dy = t.clientY - sw.y0;
  if (sw.state === "maybe") {
    const i = rowIntent(dx, dy);
    if (!i) return;
    if (i === "no") { sw = null; return; }
    begin(sw);
  }
  if (!sw.row.isConnected) { cleanup(sw); sw = null; return; } // the list was redrawn under the finger
  sw.dx = dx;
  const x = rowFollow(dx, sw.w, sw.cong);
  sw.row.style.transform = `translate3d(${x}px,0,0)`;
  const z = rowZone(dx, sw.w, sw.cong);
  if (z !== sw.zone) {
    if (z && (!sw.zone || z === "congregation")) tick(8); // a line crossed
    sw.zone = z;
    sw.rev.dataset.z = sw.jum && z === "ontime" ? "congregation" : z || ""; // Jumuʿah: its one line shows the double tick
  }
  const side = dx >= 0 ? "l" : "r";
  if (sw.rev.dataset.d !== side) sw.rev.dataset.d = side;
}
function begin(s) {
  s.state = "swipe";
  const rev = document.createElement("div");
  rev.className = "zt-swr";
  rev.setAttribute("aria-hidden", "true");
  rev.innerHTML = `<span class="zt-swl">${ICON.l}</span><span class="zt-swrr">${ICON.r}</span>`;
  rev.dataset.d = "l"; rev.dataset.z = "";
  s.slot.insertBefore(rev, s.row);
  s.slot.classList.add("zt-swiping");
  s.row.classList.add("zt-sw");
  s.rev = rev;
}
function onEnd(e) {
  if (!sw) return;
  const s = sw; sw = null;
  if (s.state !== "swipe") return;
  blockClick = performance.now() + 450; // never let the end of a swipe count as a tap
  const zone = e.type === "touchend" ? rowZone(s.dx, s.w, s.cong) : null;
  const x = rowFollow(s.dx, s.w, s.cong);
  if (zone === "more") { settle(s, x); A.rowMore(s.p, s.key); return; }
  if (zone === "ontime" || zone === "congregation") {
    A.rowSwipe(s.p, s.key, zone); // may redraw the row: the row now in the slot slides home from where the finger left it
    const now = s.slot.querySelector(":scope > .zt-row");
    if (now && now !== s.row) { cleanup(s); slideHome(now, x, s.slot, s.rev); return; }
    settle(s, x);
    return;
  }
  settle(s, x);
}
/** The row springs back from x; the colour behind fades with it. */
function settle(s, x) {
  if (!s.rev) return;
  if (reduce() || !x) { cleanup(s); return; }
  s.row.style.transform = "";
  slideHome(s.row, x, s.slot, s.rev, () => cleanup(s));
}
function slideHome(row, x, slot, rev, after) {
  slot.classList.add("zt-swiping");
  row.classList.add("zt-sw");
  if (rev && !rev.isConnected) slot.insertBefore(rev, row);
  const o = { duration: 320, easing: EASE };
  const a = row.animate([{ transform: `translate3d(${x}px,0,0)` }, { transform: "none" }], o);
  rev?.animate([{ opacity: 1 }, { opacity: 0 }], { ...o, fill: "forwards" });
  let over = false;
  const done = () => { if (over) return; over = true; rev?.remove(); slot.classList.remove("zt-swiping"); row.classList.remove("zt-sw"); after?.(); };
  a.onfinish = done; a.oncancel = done;
  setTimeout(done, 700);
}
function cleanup(s) {
  s.row.style.transform = "";
  s.row.classList.remove("zt-sw");
  s.rev?.remove();
  s.slot.classList.remove("zt-swiping");
}

export function initRowSwipe() {
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchmove", onMove, { passive: true });
  document.addEventListener("touchend", onEnd, { passive: true });
  document.addEventListener("touchcancel", onEnd, { passive: true });
  // before views/home.js's own click handler (document, capture): a click right after a swipe is not a tap
  window.addEventListener("click", e => {
    if (performance.now() < blockClick && e.target.closest?.("#v-home .zt-row")) { e.stopPropagation(); e.preventDefault(); }
  }, true);
}

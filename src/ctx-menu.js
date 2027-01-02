/*
 * Long-press menus (Jan 2027): a small popover anchored to what was pressed, as iPhone and Android do. Used on a
 * prayer row on Today and on a Good deeds row (views/home.js). It is only a shortcut: the ⋯ button and the sheet it
 * opens stay for keyboards and screen readers.
 * - The row lifts a little; the menu sits just below it (above when there is no room), inside the safe area.
 * - A medium haptic when it opens.
 * - It closes on a tap outside (that tap does nothing else), Escape, Android back (main.js), a scroll, or a choice.
 * - The finger that made the long press is ignored: only a press that starts once the menu is up can choose or
 *   dismiss (a click with detail 0, from a keyboard or a screen reader, always counts).
 * Reduced motion: it fades, it doesn't grow.
 */
import { press as feelPress } from "./haptics.js";

let cur = null;
export const menuOpen = () => !!cur;

/**
 * Where the menu goes (pure, for tests). a: the anchor's rect; m: the menu's { width, height }; v: the viewport
 * { width, height }; safe: { top, bottom } insets. Returns { left, top, below } in px.
 */
export function menuPlace(a, m, v, safe = {}) {
  const pad = 12, gap = 6;
  const top0 = (safe.top || 0) + pad, bottom0 = v.height - (safe.bottom || 0) - pad;
  const left = Math.round(Math.max(pad, Math.min(v.width - pad - m.width, a.right - 8 - m.width)));
  let top, below = true;
  if (a.bottom + gap + m.height <= bottom0) top = a.bottom + gap;
  else if (a.top - gap - m.height >= top0) { top = a.top - gap - m.height; below = false; }
  else top = Math.max(top0, bottom0 - m.height);
  return { left, top: Math.round(top), below };
}

const safeInset = side => {
  const p = document.createElement("div");
  p.style.cssText = `position:fixed;visibility:hidden;height:var(--safe-area-inset-${side},env(safe-area-inset-${side},0px))`;
  document.body.append(p);
  const h = p.getBoundingClientRect().height;
  p.remove();
  return h;
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * Open a menu for `anchor`. items: [{ label, icon?: html, on?: true (the current choice, ticked), sep?: true (a line
 * above it), run }]. label: the menu's name for screen readers.
 */
export function openMenu(anchor, items, { label = "" } = {}) {
  if (!anchor || !items.length) return;
  closeMenu({ now: true });
  const back = document.createElement("div");
  back.className = "cm-back";
  const m = document.createElement("div");
  m.className = "cm";
  m.setAttribute("role", "menu");
  if (label) m.setAttribute("aria-label", label);
  m.tabIndex = -1;
  m.innerHTML = items.map((it, i) => `<button type="button" role="menuitem" class="cm-i${it.sep ? " sep" : ""}${it.on ? " on" : ""}" data-i="${i}"${it.on ? ' aria-current="true"' : ""}><span class="cm-t">${esc(it.label)}</span>${it.icon || ""}</button>`).join("");
  back.append(m);
  document.body.append(back);
  // layout sizes (offset*), not the rect: the menu is already growing in from 90 %
  const r = anchor.getBoundingClientRect(), mr = { width: m.offsetWidth, height: m.offsetHeight };
  const p = menuPlace(r, { width: mr.width, height: mr.height }, { width: innerWidth, height: innerHeight }, { top: safeInset("top"), bottom: safeInset("bottom") });
  // its width is fixed as measured, so moving it right never makes the labels wrap
  m.style.width = Math.ceil(mr.width) + "px"; m.style.left = p.left + "px"; m.style.top = p.top + "px";
  m.style.transformOrigin = `${Math.max(0, Math.min(mr.width, r.right - 8 - p.left - 20))}px ${p.below ? "0" : "100%"}`;
  anchor.classList.add("cm-lift");
  let armed = false, fresh = false;
  const state = { back, m, anchor, items };
  cur = state;
  back.addEventListener("pointerdown", e => { armed = true; fresh = m.contains(e.target); });
  back.addEventListener("pointercancel", () => closeMenu());
  back.addEventListener("contextmenu", e => e.preventDefault()); // the long press that opened it lands here
  back.addEventListener("click", e => {
    e.stopPropagation(); e.preventDefault();
    const b = e.target.closest?.(".cm-i");
    if (b) {
      if (!(e.detail === 0 || (armed && fresh))) return; // the long-press finger lifting onto an item
      const it = items[+b.dataset.i];
      closeMenu();
      it?.run?.();
      return;
    }
    if (armed) closeMenu();
  });
  back.addEventListener("keydown", e => {
    const list = [...m.querySelectorAll(".cm-i")], i = list.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); list[(i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]?.focus(); }
    else if (e.key === "Tab") { e.preventDefault(); } // a menu keeps focus until it closes
  });
  state.onScroll = () => closeMenu();
  addEventListener("scroll", state.onScroll, true);
  addEventListener("resize", state.onScroll);
  m.focus({ preventScroll: true });
  feelPress();
}

/** Close the open menu (now: without the fade). */
export function closeMenu({ now = false } = {}) {
  const s = cur;
  if (!s) return;
  cur = null;
  removeEventListener("scroll", s.onScroll, true);
  removeEventListener("resize", s.onScroll);
  s.anchor.classList.remove("cm-lift");
  if (s.anchor.isConnected && s.anchor.contains(document.activeElement) === false && document.activeElement && s.back.contains(document.activeElement)) {
    const f = s.anchor.matches("button,[tabindex]") ? s.anchor : s.anchor.querySelector("button");
    f?.focus({ preventScroll: true });
  }
  if (now) { s.back.remove(); return; }
  s.back.classList.add("out");
  s.back.style.pointerEvents = "none";
  setTimeout(() => s.back.remove(), 140);
}

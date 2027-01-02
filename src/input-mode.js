/*
 * Touch or keyboard (owner, 1 Jan 2027: "when I long press any button or press a button again, I see this blue kind
 * of box"). Two parts; the CSS is in styles.css:
 * - html[data-input]: "touch" after a finger, pen or mouse press, "key" after a key press. While it is "touch", focus
 *   rings are hidden (the browser's own :focus-visible guess shows one when the app moves focus after a tap: a redraw
 *   keeping the focused control, a sheet handing focus back). A key brings them back at once; screen readers draw
 *   their own focus box.
 * - The long-press menu of the WebView (Copy, Open link, Save image…): never on the app's buttons and rows; in the
 *   Android and iPhone apps nowhere but in text fields. The app's own long-press menus (ctx-menu.js) are unaffected.
 */
const EDITABLE = "input,textarea,select,[contenteditable]";
const PRESSABLE = "button,a,label,[role=button],[role=tab],[role=checkbox],[role=radio],[role=switch],[role=menuitem],[role=option],[onclick]";

/** The input mode after event `e` (pure, for tests): "touch", "key", or null (no change). */
export function inputModeOf(e) {
  if (e.type === "pointerdown" || e.type === "touchstart" || e.type === "mousedown") return "touch";
  if (e.type === "keydown") {
    if (e.ctrlKey || e.metaKey || e.altKey) return null; // a shortcut, not moving around
    return "key";
  }
  return null;
}
/** Whether the WebView's own long-press menu is kept off for this target (pure, for tests). */
export function blockCallout(target, native) {
  if (!target?.closest) return native;
  if (target.closest(EDITABLE)) return false;
  return native || !!target.closest(PRESSABLE);
}

export function initInputMode({ root = document.documentElement, win = window, doc = document, native = false } = {}) {
  const set = e => { const m = inputModeOf(e); if (m && root.dataset.input !== m) root.dataset.input = m; };
  root.dataset.input ||= "touch"; // a phone starts with a finger
  for (const t of ["pointerdown", "keydown"]) win.addEventListener(t, set, { capture: true, passive: true });
  doc.addEventListener("contextmenu", e => { if (blockCallout(e.target, native)) e.preventDefault(); });
}

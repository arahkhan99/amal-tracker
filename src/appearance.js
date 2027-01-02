/* Settings → Appearance: text size and Arabic text size (Mode, light/dark, is app.js applyTheme).
 * Both are applied as CSS variables on <html>:
 *  - --ui-scale: the whole interface (theme.css zooms each view, the tab bar and sheets; tablet.css multiplies its
 *    own zoom by it).
 *  - --ar-scale: Arabic text only (.ar[lang=ar], the readers' --tl-ar, the set-up and Appearance samples).
 * Each reader's Aa still changes its own size on top of this.
 *
 * Text size (Dec 2026): "Match phone" is the default. Zad then follows the phone's own text size: Android's font
 * scale, iPhone's Dynamic Type (Larger Text), read by the small native plugin ZadText (MainActivity / ZadTextPlugin,
 * ios ZadBridgeViewController.swift). On Android that plugin also sets the WebView's own text zoom to 100 %, so the
 * phone's size is applied once, here, to the whole layout (boxes and text together) rather than to text alone.
 * S.settings.textSize: a step index 0..4 (the user's own size, which overrides the phone), or anything else
 * (unset, "phone"): match the phone. People who chose a size before keep it.
 * The Arabic size is a step index (S.settings.arSize). */

/** Text size steps (the user's own size): a little smaller, standard, then larger. */
export const TEXT_SIZES = [0.92, 1, 1.1, 1.2, 1.32];
export const TEXT_DEFAULT = 1;
/** Arabic text size steps; the middle one is the size each screen was designed at. */
export const AR_SIZES = [0.85, 0.93, 1, 1.12, 1.25];
export const AR_DEFAULT = 2;
/** Stored as S.settings.textSize for "Match phone". */
export const MATCH_PHONE = "phone";

const pick = (v, list, d) => (Number.isInteger(v) && v >= 0 && v < list.length ? v : d);
/** Zad's text follows the phone (no size of its own chosen). */
export const matchesPhone = S => !(Number.isInteger(S?.settings?.textSize) && S.settings.textSize >= 0 && S.settings.textSize < TEXT_SIZES.length);

/* ---------- the phone's own text size ---------- */
/** How far the phone's size is followed: the layout is designed up to the largest step (1.32); a phone set larger
 *  (Android 14 goes to 2×, iPhone's accessibility sizes further) gets Zad's largest. */
export const PHONE_MIN = 0.85, PHONE_MAX = TEXT_SIZES[TEXT_SIZES.length - 1];
/** A phone font scale (1 = standard) → the --ui-scale Zad uses for it; bad values → 1. */
export function phoneScaleFrom(f) {
  const n = Number(f);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.round(Math.max(PHONE_MIN, Math.min(PHONE_MAX, n)) * 100) / 100;
}
/** The step nearest a scale (where the slider sits while matching the phone). */
export function nearestStep(scale) {
  let best = 0;
  TEXT_SIZES.forEach((s, i) => { if (Math.abs(s - scale) < Math.abs(TEXT_SIZES[best] - scale)) best = i; });
  return best;
}
const KEY = "zad-phone-text"; // the last scale read, so the first screen after a start is already the right size
let phone = 1;
try { const v = typeof localStorage !== "undefined" ? parseFloat(localStorage.getItem(KEY)) : NaN; if (v > 0) phone = phoneScaleFrom(v); } catch (e) { /* private mode */ }
export const phoneScale = () => phone;
/** Set the phone's scale (raw font scale); returns the scale Zad uses. */
export function setPhoneScale(f) {
  phone = phoneScaleFrom(f);
  try { localStorage.setItem(KEY, String(phone)); } catch (e) { /* private mode */ }
  return phone;
}

export const textSizeIndex = S => (matchesPhone(S) ? nearestStep(phone) : S.settings.textSize);
export const arSizeIndex = S => pick(S?.settings?.arSize, AR_SIZES, AR_DEFAULT);
export const textScale = S => (matchesPhone(S) ? phone : TEXT_SIZES[S.settings.textSize]);
export const arScale = S => AR_SIZES[arSizeIndex(S)];

/** Set a size step (kind "text" | "ar"); out-of-range values are clamped. Returns the stored index.
 *  A text step is the user's own size: it turns "Match phone" off. */
export function setSize(S, kind, i) {
  const list = kind === "ar" ? AR_SIZES : TEXT_SIZES;
  const n = Math.max(0, Math.min(list.length - 1, Math.round(Number(i) || 0)));
  S.settings[kind === "ar" ? "arSize" : "textSize"] = n;
  return n;
}
/** "Match phone" on (follow the phone again) or off (keep the size it is now as the user's own). */
export function setMatchPhone(S, on) {
  S.settings.textSize = on ? MATCH_PHONE : nearestStep(phone);
}

/** Write --ui-scale and --ar-scale onto `root` (the <html> element by default). Unchanged values are skipped. */
export function applyScales(S, root = typeof document !== "undefined" ? document.documentElement : null) {
  if (!root?.style) return;
  const ui = String(textScale(S)), ar = String(arScale(S));
  if (root.style.getPropertyValue?.("--ui-scale") !== ui) root.style.setProperty("--ui-scale", ui);
  if (root.style.getPropertyValue?.("--ar-scale") !== ar) root.style.setProperty("--ar-scale", ar);
  // the largest sizes (1.2 and up): rows too narrow for every label drop the optional ones (css/today.css)
  if (root.dataset) { const big = textScale(S) >= 1.15; if (!!root.dataset.big !== big) { if (big) root.dataset.big = "1"; else delete root.dataset.big; } }
}

/* ---------- reading the phone's size ---------- */
let plugin = null;
/** The phone's font scale: from ZadText in the app; in a browser, its default font size against 16 px. */
async function readPhone() {
  const cap = globalThis.Capacitor;
  if (cap?.isNativePlatform?.()) {
    try {
      if (!plugin) { const { registerPlugin } = await import("@capacitor/core"); plugin = registerPlugin("ZadText"); }
      const r = await plugin.get();
      return Number(r?.scale) || null;
    } catch (e) { return null; } // an older app without the plugin: stay at the last size
  }
  if (typeof document === "undefined" || !document.body) return null;
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden";
  // iPhone / iPad Safari: Dynamic Type as -apple-system-body (17 px at the standard size); elsewhere the
  // browser's default font size (16 px standard)
  const touch = typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;
  if (touch) probe.style.font = "-apple-system-body";
  const apple = touch && !!probe.style.font;
  if (!apple) probe.style.fontSize = "medium";
  document.body.append(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return px > 0 ? px / (apple ? 17 : 16) : null;
}
/**
 * Read the phone's text size now and each time Zad comes back to the front (it may have been changed in the
 * phone's settings meanwhile). onChange runs when Zad's scale for it changed. Resolves once the first read is done.
 */
export function initPhoneText({ onChange } = {}) {
  const read = async () => {
    const f = await readPhone();
    if (f == null) return;
    const was = phone;
    setPhoneScale(f);
    if (phone !== was) onChange?.();
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (!document.hidden) read(); });
  // iPhone: a change made while Zad is open (Control Center's Text Size) arrives at once (ZadText "change")
  return read().then(() => {
    if (!plugin?.addListener) return;
    Promise.resolve(plugin.addListener("change", r => {
      const was = phone;
      if (Number(r?.scale) > 0) setPhoneScale(r.scale);
      if (phone !== was) onChange?.();
    })).catch(() => {});
  });
}

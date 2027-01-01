/*
 * The pure parts of the "Apple-like" navigation (Dec 2026): no DOM here, so tests can import it.
 * - classify(): what a change of screen is (push, pop, tab fade or nothing) and the new back stack (src/nav.js).
 * - The edge swipe (swipe from the left edge to go back): where it may start, when it is a swipe, when a release
 *   goes back, and where the page underneath sits while the finger moves.
 * - The prayer-row swipe on Today (src/row-swipe.js): which action a drag has reached, and what a swipe does to a
 *   row in its current state (the same rules as a tap: views/home.js A.rowTap).
 */

/* ---------- screens and the back stack ---------- */
/**
 * A change of screen from `from` to `to` (locations such as "home", "settings:main", "tools:adhkar").
 * stack: [{ loc }] from the tab root to the screen showing (top last). back: the change came from a Back
 * (a back button, Android back, the edge swipe). isRoot(loc): a tab's own page (Today, Read, Progress …).
 * Returns { kind: "push" | "pop" | "fade" | "none", stack, at } where `at` is the index of the entry popped to
 * (-1 when the destination was not in the stack).
 */
export function classify(stack, from, to, { back = false, isRoot = () => false } = {}) {
  const st = stack.length ? stack.slice() : [{ loc: from }];
  if (from === to) return { kind: "none", stack: st, at: -1 };
  if (from === "onboard" || to === "onboard") return { kind: "none", stack: [{ loc: to }], at: -1 };
  // the destination is further down the stack: going back to it (also a tab icon tapped on a pushed page)
  let at = -1;
  for (let i = st.length - 2; i >= 0; i--) if (st[i].loc === to) { at = i; break; }
  if (at >= 0) return { kind: "pop", stack: st.slice(0, at + 1), at };
  if (back && !(isRoot(from) && isRoot(to))) {
    // back to a screen that wasn't recorded (opened from a link, or a parent page reached another way)
    const rest = st.slice(0, -1), view = l => String(l).split(":")[0];
    while (rest.length && view(rest[rest.length - 1].loc) === view(to)) rest.pop(); // another page of the same view
    return { kind: "pop", stack: isRoot(to) ? [{ loc: to }] : [...rest, { loc: to }], at: -1 };
  }
  if (isRoot(to)) return { kind: "fade", stack: [{ loc: to }], at: -1 };
  return { kind: "push", stack: [...st, { loc: to }], at: -1 };
}

/* ---------- the edge swipe ---------- */
/** How far from the left edge (CSS px) a back swipe may start. Narrow, so swipes inside a page stay the page's. */
export const EDGE_PX = 24;
/** A touch starting at x (relative to the app's left edge) may become a back swipe. */
export const edgeStart = (x, edge = EDGE_PX) => x >= 0 && x <= edge;

/**
 * Has the finger shown what it is doing? (dx, dy since the touch began.) "drag": a swipe to the right, mostly
 * sideways; "no": anything else (a scroll, a swipe to the left); null: not decided yet (under the slop).
 */
export function edgeIntent(dx, dy, slop = 8) {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return null;
  return dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.2 ? "drag" : "no";
}

/** Released at dx with velocity vx (px/ms, + to the right) on a page `w` wide: does it go back? */
export function edgeRelease(dx, vx, w) {
  if (w <= 0) return false;
  if (vx < -0.2) return false; // flung back to the left
  return dx > w * 0.4 || (vx > 0.35 && dx > 24);
}

/** How far across the page is (0..1) at dx. */
export const edgeProgress = (dx, w) => (w > 0 ? Math.max(0, Math.min(1, dx / w)) : 0);
/** The page underneath starts a third of the way to the left (iOS) and comes in as the top page leaves. */
export const UNDER_SHIFT = 0.3;
export const underX = (p, w) => -UNDER_SHIFT * (1 - p) * w;

/* ---------- prayer-row swipe (Today) ---------- */
/** The two distances of a row swipe on a row `w` wide: on time, then (further) congregation. */
export function rowThresholds(w) {
  const t1 = Math.min(84, Math.max(56, w * 0.2));
  return { t1, t2: Math.max(t1 + 72, w * 0.46) };
}
/**
 * What a row swipe at dx has reached: "ontime" | "congregation" (to the right; congregation only when `cong`, i.e.
 * not for sisters) | "more" (to the left: the row's options) | null (not far enough yet).
 */
export function rowZone(dx, w, cong = true) {
  const { t1, t2 } = rowThresholds(w);
  if (dx >= t1) return cong && dx >= t2 ? "congregation" : "ontime";
  if (dx <= -t1) return "more";
  return null;
}
/** A row follows the finger, with resistance past the far threshold (and past the near one to the left). */
export function rowFollow(dx, w, cong = true) {
  const { t1, t2 } = rowThresholds(w);
  const lim = dx > 0 ? (cong ? t2 + 24 : t1 + 40) : t1 + 24;
  const a = Math.abs(dx);
  const f = a <= lim ? a : lim + (a - lim) * 0.25;
  return Math.sign(dx) * f;
}
/** A row swipe is a swipe once it is clearly sideways (so a scroll is never taken for one). */
export function rowIntent(dx, dy, slop = 10) {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.5 && Math.abs(dx) >= slop ? "swipe" : "no";
}
/**
 * What a right swipe to `want` ("ontime" | "congregation") does to a row in state st (today.rowState):
 * "notYet" (its prayer hasn't begun: nothing is logged, as a tap), "sheet" (Made up, Missed, Excused, an excused
 * day: the options open instead, as a tap does, so a swipe never overwrites one of those), "same" (already
 * logged so: nothing to do), or "log".
 */
export function swipeAct(st, want) {
  if (!st || st.tap === "none") return "notYet";
  if (st.tap === "sheet") return "sheet";
  if ((st.status || null) === want) return "same";
  return "log";
}

/* ---------- motion (Navigation Lab picks, 31 Dec 2026): the tab bar's highlight, tab changes, sheets ---------- */
/**
 * A damped spring written out as CSS linear() (48 steps): { easing, duration } for an element.animate() or a CSS
 * animation. linOK false (an older WebView without linear()): a cubic-bézier with a small overshoot instead.
 */
export function spring(stiffness, damping, linOK = true) {
  const w0 = Math.sqrt(stiffness), z = damping / (2 * w0), wd = w0 * Math.sqrt(1 - z * z);
  const x = t => 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t));
  let T = 0;
  for (let t = 0; t < 3; t += 0.005) if (Math.abs(1 - x(t)) > 0.002) T = t;
  T += 0.005;
  const pts = [];
  for (let i = 0; i <= 48; i++) pts.push(+x(i / 48 * T).toFixed(4));
  pts[48] = 1;
  return linOK ? { easing: `linear(${pts.join(", ")})`, duration: Math.round(T * 1000) } : { easing: "cubic-bezier(.34,1.36,.64,1)", duration: 480 };
}
/** The tab bar's highlight (it slides under the tab you tap) and the sheets' rise. */
export const SPRING_BAR = [380, 26], SPRING_SHEET = [300, 27];

/** Where the tab bar's highlight sits: the index of the active tab among the tabs shown (-1: none of them). */
export const barIndex = (tabs, on) => tabs.findIndex(t => (t.id ?? t) === on);

/**
 * How a change of screen plays (nav.js). kind: "push" | "pop" | "fade" (a tab). reduced: the phone asks for less
 * motion, so every change is the same short fade of the page left (150 ms, linear). Otherwise pages keep the
 * iPhone slide (null: nav.js plays it) and tabs fade through: the old tab fades out quickly (90 ms), then the new
 * one fades in while growing from 96 % (210 ms).
 */
export const REDUCED_FADE = 150;
export function changeMotion(kind, reduced) {
  if (reduced) return { out: { duration: REDUCED_FADE, easing: "linear" }, total: REDUCED_FADE };
  if (kind !== "fade") return null;
  const out = { duration: 90, easing: "cubic-bezier(.4,0,1,1)" }, inn = { duration: 210, delay: 90, easing: "cubic-bezier(0,0,.2,1)", from: 0.96 };
  return { out, in: inn, total: inn.delay + inn.duration };
}

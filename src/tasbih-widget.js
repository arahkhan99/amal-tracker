/*
 * The tasbīḥ "+1" outside the app (31 Dec 2026; owner's choices from design-review/mockups2/redesign/tasbih-beads):
 *   W2 Android medium widget (4×2): bead ring, dhikr, "21 of 33", "Tasbīḥ Fāṭimah · 1 of 3", +1, Undo, ⇄.
 *   W6 Android ongoing notification while counting (off by default, settings.tasbih.notify): "Subḥānallāh · 21 / 33",
 *      a progress bar, +1 / Undo / Stop; silent; works on the lock screen; goes at the end of the set or on Stop.
 *   W4 iPhone small (ring, count, +1) and medium (ring, name, ⇄, Undo, +1) widgets, iOS 17 App Intents.
 * With settings.tasbih.hideName every one of them says only "Tasbīḥ" (no dhikr or tasbīḥ name).
 *
 * The native side can't run JS, so (like the prayer one-tap queue, src/pending.js):
 *   1. The app puts `tasbih` (buildTasbihSnapshot) in the widget snapshot (src/widgets.js buildSnapshot).
 *   2. A native +1 / Undo / ⇄ appends an entry to its own queue ("tasbihQueue", next to "pendingLogs") and redraws
 *      at once from the snapshot with the queue laid over it (tasbihWidgetModel: the reference for the Java and
 *      Swift ports, android/.../widget/TasbihModel.java and ios/App/ZadWidget/TasbihModel.swift).
 *   3. On open / resume / "pendingChanged" the app merges the queue into S (applyTasbihQueue, from pending.js
 *      mergePendingLogs), commits, pushes a new snapshot whose `merged` lists the ids it applied (the native side
 *      drops those from its queue as it stores the snapshot, so nothing is ever counted twice on the widget), then
 *      clears them (ZadWidgets.clearPending, which clears both queues).
 *
 * SNAPSHOT  snapshot.tasbih (null when the Adhkār tool is hidden):
 *   { v: 1,
 *     cur: "fatimah", step: null | int,          // the counter in use (settings.tasbih.last; step: chosen by hand)
 *     defs: [{ id, name, free, steps: [{ unit, name, target, rounds }] }],   // presets then the person's own, in
 *                                                 // list order (⇄ cycles them). Hidden names: name "Tasbīḥ", step
 *                                                 // names null.
 *     days: [{ key, until, counts: { unit: n } }] // the tasbīḥ day (tasbih.dayKey: before Fajr it is the day before)
 *                                                 // now and the next ones (TB_DAYS in all): `key` applies until `until`
 *                                                 // (epoch ms, the Fajr that ends it). Past the last one (the app not
 *                                                 // opened for a week): still the day before until Fajr, by the last
 *                                                 // known Fajr's time of day (tbFallback), no counts.
 *     hidden, vibrate: "every" | "round" | "off",
 *     notify: bool (Android notification switched on), session: ms (last counted in the app; 0: not counting),
 *     sessionKey: the tasbīḥ day of that session,
 *     merged: [ids]                               // queue ids already in `days[].counts` (see 3)
 *     labels: { ... } }                           // English words, so the native code types none
 *
 * QUEUE  (Android SharedPreferences "zad_widgets"/"tasbihQueue", iOS App Group UserDefaults "tasbihQueue"; a JSON array)
 *   { id, kind: "tb", def: "fatimah", unit: "fatimah.subhan", delta: 1 | -1, day: "YYYY-MM-DD", at, src }
 *   { id, kind: "tbsel", def: "three", step: null, at, src }        // ⇄: the counter in use
 *   src: "widget" | "ongoing" (the notification); informational. ids are unique (UUIDs); the app remembers the ids it
 *   merged for a few days (TB_SEEN_KEY), so an entry is never applied twice.
 *   At most TB_QUEUE_MAX entries (Android WidgetStore.MAX_TB, iOS TasbihQueue.maxEntries): once full, a tap is refused
 *   (an older one is never dropped: every counted tap is kept) and the widget / notification say "Open Zad to keep
 *   counting" (labels.full) until the app has merged the queue.
 *
 * THE NOTIFICATION shows while notify && session > 0 && the native "stopped" stamp < session && sessionKey is
 *   today's tasbīḥ day. The app stamps session on every tap in the counter (markCounting) and sets it to 0 when a set is
 *   finished there; the native side stamps "stopped" on Stop and when its own +1 finishes a set.
 *
 * Pure apart from the small localStorage helpers at the end (storage injectable for tests).
 */
import { GENERIC_NAME, settingsOf, lastOf, allDefs, defOf, dayKey, countsFor, positionOf, addCount, setLast } from "./tasbih.js";
import { timesFor } from "./times.js";
import { dkey, addDays, parseKey } from "./util.js";

export const TB_SNAPSHOT_VERSION = 1;
/**
 * How many tasbīḥ days the snapshot covers (now and the next ones): a week and a day, so a widget counting night after
 * night without the app opened still has each day's real Fajr (past them: tbFallback). About 60 bytes a day.
 */
export const TB_DAYS = 8;
/**
 * The most entries the native tasbīḥ queue holds (Android WidgetStore.MAX_TB, iOS TasbihQueue.maxEntries: keep the
 * three the same). About 160 bytes each, so a full queue is about 320 KB of JSON: two sets of 1,000, or twenty
 * Tasbīḥ Fāṭimah, without opening Zad (the app merges the queue whenever it opens). 10,000 until 1 Jan 2027: 1.6 MB
 * rewritten on every tap was too much for an iPhone widget (review D). When full, a tap is refused and the widget
 * says labels.full; nothing already counted is ever dropped.
 */
export const TB_QUEUE_MAX = 2000;
export const TB_SOURCES = ["widget", "ongoing"];

/** English words for the tasbīḥ widgets and notification ({t} a target, {r} a round, {a}/{b} numbers, {name} a name). */
export const TB_LABELS = {
  generic: GENERIC_NAME,
  of: "of {t}",
  ofRound: "of {t} · round {r} of {rs}",
  counted: "counted",
  stepOf: "{a} of {b}",
  roundOf: "Round {r} of {rs}",
  plus: "+1",
  undo: "Undo",
  stop: "Stop",
  next: "Next dhikr",
  countOne: "Count one",
  undoOne: "Undo one",
  done: "{name} done",
  open: "Open Zad to use the counter",
  full: "Open Zad to keep counting", // the queue is full (TB_QUEUE_MAX): taps wait until the app has merged it
};

const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ---------- the snapshot (app → native) ---------- */

/** The Fajr that ends tasbīḥ day `key` (the next morning's), or the next midnight when there are no times. */
function dayEnd(S, key) {
  const next = addDays(parseKey(key), 1);
  try {
    const f = timesFor(next, S?.settings || {}).Fajr;
    if (f && Number.isFinite(+f)) return +f;
  } catch { /* no times */ }
  return +next;
}

/**
 * snapshot.tasbih (see the header). opts: { session: { at, key } | null (the app's counting session, getSession),
 * merged: ids just merged }. Null when the Adhkār tool is hidden (the counter is gone from the app too).
 */
export function buildTasbihSnapshot(S, now = new Date(), { session = null, merged = [], visible = true } = {}) {
  if (!visible) return null;
  const st = settingsOf(S), l = lastOf(S), hidden = st.hideName;
  // A step without a whole target above 0 can't be counted to an end: the whole tasbīḥ is then sent as free (it counts
  // on its first step), the same on all three platforms (review E: Java dropped it, Swift counted freely, JS gave NaN)
  const okTarget = s => Number.isInteger(s.target) && s.target > 0;
  const defs = allDefs(S).map(d => ({
    id: d.id, name: hidden ? GENERIC_NAME : d.name, free: !!d.free || !d.steps.every(okTarget),
    steps: d.steps.map(s => ({ unit: s.unit, name: hidden ? null : s.name, target: okTarget(s) ? s.target : null, rounds: s.rounds || 1 })),
  }));
  const k0 = dayKey(S, now), days = [];
  for (let i = 0, k = k0; i < TB_DAYS; i++, k = dkey(addDays(parseKey(k), 1))) {
    const counts = {};
    for (const [u, n] of Object.entries(countsFor(S, k))) if (n > 0) counts[u] = n;
    days.push({ key: k, until: dayEnd(S, k), counts });
  }
  const sess = isObj(session) && Number.isFinite(session.at) && session.at > 0 ? session : null;
  return {
    v: TB_SNAPSHOT_VERSION,
    cur: l.id, step: Number.isInteger(l.step) ? l.step : null,
    defs, days, hidden, vibrate: st.vibrate,
    notify: !!st.notify, session: sess ? sess.at : 0, sessionKey: sess ? sess.key || null : null,
    merged: Array.isArray(merged) ? merged.slice() : [],
    labels: { ...TB_LABELS },
  };
}

/* ---------- the widget logic (reference for the native ports) ---------- */

/** A well-formed queue entry. */
export function validTbEntry(e) {
  if (!isObj(e) || typeof e.id !== "string" || !e.id || e.id.length > 100 || !Number.isFinite(e.at) || e.at <= 0) return false;
  if (typeof e.def !== "string" || !e.def || e.def.length > 40) return false;
  if (e.kind === "tbsel") return e.step == null || (Number.isInteger(e.step) && e.step >= 0 && e.step < 10);
  if (e.kind === "tb") return typeof e.unit === "string" && !!e.unit && e.unit.length <= 40 && (e.delta === 1 || e.delta === -1) && KEY_RE.test(e.day || "");
  return false;
}
const byTime = (a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The tasbīḥ day at nowMs: the first window not over yet, else (stale) tbFallback with no counts. */
export function tbWindow(tb, nowMs) {
  const days = (Array.isArray(tb?.days) ? tb.days : []).filter(w => w && KEY_RE.test(w.key));
  for (const w of days) if (nowMs < w.until) return w;
  return { ...tbFallback(days, nowMs), counts: {}, stale: true };
}
/**
 * Past the snapshot's last tasbīḥ day: { key, until } by the before-Fajr rule, with Fajr taken at the time of day of
 * the last known one (the last window's `until`), so a count at 3 am still goes to the day before. Without a window
 * (or from a snapshot made without prayer times, whose days end at midnight) it is simply the calendar day.
 * until: the next such Fajr (when the widget redraws). The native ports copy this.
 */
export function tbFallback(days, nowMs) {
  const last = Array.isArray(days) && days.length ? days[days.length - 1] : null, now = new Date(nowMs);
  if (!last || !Number.isFinite(last.until) || last.until <= 0) return { key: dkey(now), until: Infinity };
  const f = new Date(last.until);
  const fajrOn = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), f.getHours(), f.getMinutes(), f.getSeconds(), f.getMilliseconds());
  const today = +fajrOn(now);
  if (nowMs < today) return { key: dkey(addDays(now, -1)), until: today };
  return { key: dkey(now), until: +fajrOn(addDays(now, 1)) };
}
/** Whether the native queue is full (TB_QUEUE_MAX): a tap is then refused, never an older entry dropped. */
export const tbQueueFull = queue => Array.isArray(queue) && queue.length >= TB_QUEUE_MAX;

/** Whether +1 on `unit` just finished the step chosen by hand (the counter then forgets the choice, as the app's tap). */
function preferDone(def, counts, prefer, unit) {
  return prefer != null && def?.steps[prefer]?.unit === unit && positionOf(def, counts, prefer).step !== prefer;
}

/**
 * The snapshot with the unmerged queue laid over it: { key, counts, def, prefer }. Entries the snapshot already has
 * (tb.merged) are skipped; "tbsel" picks the counter; "tb" counts on its day (an Undo never goes below 0).
 */
export function tbState(tb, queue, nowMs) {
  const w = tbWindow(tb, nowMs), merged = new Set(Array.isArray(tb.merged) ? tb.merged : []);
  const defs = tb.defs, find = id => defs.find(d => d.id === id);
  const counts = {};
  for (const [u, n] of Object.entries(isObj(w.counts) ? w.counts : {})) if (Number.isFinite(n) && n > 0) counts[u] = Math.floor(n);
  let cur = find(tb.cur) ? tb.cur : defs[0].id, prefer = Number.isInteger(tb.step) ? tb.step : null;
  const list = (Array.isArray(queue) ? queue : []).filter(e => validTbEntry(e) && !merged.has(e.id)).sort(byTime);
  for (const e of list) {
    if (e.kind === "tbsel") { if (find(e.def)) { cur = e.def; prefer = Number.isInteger(e.step) ? e.step : null; } continue; }
    if (e.day !== w.key) continue;
    const had = counts[e.unit] || 0;
    if (e.delta < 0 && !had) continue;
    counts[e.unit] = Math.max(0, had + e.delta);
    if (e.def === cur && e.delta > 0 && preferDone(find(cur), counts, prefer, e.unit)) prefer = null;
  }
  return { key: w.key, counts, def: find(cur), prefer };
}

/** Beads for a place, as the counter's ring (views/tools/tasbih.js ringModel): a free count loops 33; over 100, a bead is a hundredth. */
export function tbRing(def, p) {
  if (def.free) return { n: 33, on: p.n ? ((p.n - 1) % 33) + 1 : 0, seps: [] };
  if (p.target > 100) return { n: 100, on: Math.floor(p.inRound * 100 / p.target), seps: [] };
  return { n: p.target, on: p.inRound, seps: p.target === 100 ? [32, 65] : [] };
}

const fill = (s, o) => String(s).replace(/\{(\w+)\}/g, (m, k) => (o[k] != null ? String(o[k]) : m));
const num = n => Number(n).toLocaleString("en-US");

/**
 * What the tasbīḥ widgets and the notification show at nowMs (null without a usable snapshot: "Open Zad").
 * opts.stoppedAt: the native "stopped" stamp (Stop, or a set finished from the widget / notification).
 * { key, id, name, dhikr, kicker, count, target, countLabel, title, n, total, step, steps, round, rounds, sets,
 *   free, hidden, ring: { n, on, seps }, progress (0..1, this round), notify, vibrate, full, labels }
 *   full: the queue is full (tbQueueFull): taps are refused, the widget / notification show labels.full.
 *   name: the tasbīḥ ("Tasbīḥ Fāṭimah"); dhikr: the step said now ("Subḥānallāh"); both "Tasbīḥ" when hidden.
 *   kicker: "Tasbīḥ Fāṭimah · 1 of 3" (several steps; hidden: "1 of 3"), "Round 2 of 3" (several rounds), else null.
 *   countLabel: "of 33" | "of 1,000 · round 2 of 3" | "counted" (a free count).
 *   title: the notification's "Subḥānallāh · 21 / 33" ("Tasbīḥ · 21 / 33"; a free count "Subḥānallāh · 21").
 */
export function tasbihWidgetModel(tb, queue = [], nowMs = Date.now(), { stoppedAt = 0 } = {}) {
  if (!isObj(tb) || tb.v !== TB_SNAPSHOT_VERSION || !Array.isArray(tb.defs) || !tb.defs.length) return null;
  const L = { ...TB_LABELS, ...(isObj(tb.labels) ? tb.labels : {}) };
  const s = tbState(tb, queue, nowMs), def = s.def, p = positionOf(def, s.counts, s.prefer);
  const hidden = !!tb.hidden, step = def.steps[p.step];
  const name = hidden ? L.generic : def.name, dhikr = hidden ? L.generic : (step.name || def.name);
  let kicker = null;
  if (def.steps.length > 1) {
    const of = fill(L.stepOf, { a: p.step + 1, b: def.steps.length });
    kicker = hidden ? of : `${def.name} · ${of}`;
  } else if (!def.free && p.rounds > 1) kicker = fill(L.roundOf, { r: p.round + 1, rs: p.rounds });
  const count = def.free ? p.n : p.inRound;
  const countLabel = def.free ? L.counted : p.rounds > 1 ? fill(L.ofRound, { t: num(p.target), r: p.round + 1, rs: p.rounds }) : fill(L.of, { t: num(p.target) });
  const title = def.free ? `${dhikr} · ${num(count)}` : `${dhikr} · ${num(count)} / ${num(p.target)}`;
  const session = Number(tb.session) || 0;
  return {
    key: s.key, id: def.id, name, dhikr, kicker, count, target: def.free ? null : p.target, countLabel, title,
    n: p.n, total: p.total, step: p.step, steps: def.steps.length, round: p.round, rounds: p.rounds, sets: p.sets,
    free: !!def.free, hidden, ring: tbRing(def, p), progress: def.free ? 0 : p.inRound / p.target,
    notify: !!tb.notify && session > 0 && stoppedAt < session && tb.sessionKey === s.key,
    vibrate: ["every", "round", "off"].includes(tb.vibrate) ? tb.vibrate : "every",
    full: tbQueueFull(queue),
    labels: L,
  };
}

/**
 * A native +1 (reference): the entry to queue and what it did. event as tasbih.tap: "tick" | "round" | "step" | "set"
 * ("set": the native side then stamps "stopped", so the notification goes). Null without a snapshot, or when the
 * queue is full (tbQueueFull; Undo and ⇄ too: each would add an entry).
 */
export function tbTapEntry(tb, queue, nowMs, { id, src = "widget" } = {}) {
  if (tbQueueFull(queue) || !tasbihWidgetModel(tb, queue, nowMs)) return null;
  const s = tbState(tb, queue, nowMs), def = s.def, before = positionOf(def, s.counts, s.prefer);
  const unit = def.steps[before.step].unit;
  const entry = { id, kind: "tb", def: def.id, unit, delta: 1, day: s.key, at: nowMs, src };
  const counts = { ...s.counts, [unit]: (s.counts[unit] || 0) + 1 };
  const after = positionOf(def, counts, preferDone(def, counts, s.prefer, unit) ? null : s.prefer);
  let event = "tick";
  if (!def.free) {
    if (after.sets > before.sets) event = "set";
    else if (before.n + 1 >= before.total) event = "step";
    else if ((before.inRound + 1) % before.target === 0) event = "round";
  }
  return { entry, event };
}

/** A native Undo (reference; tasbih.undo without a last unit): the step under way, else the one before. Null: nothing to undo. */
export function tbUndoEntry(tb, queue, nowMs, { id, src = "widget" } = {}) {
  if (tbQueueFull(queue) || !tasbihWidgetModel(tb, queue, nowMs)) return null;
  const s = tbState(tb, queue, nowMs), def = s.def, p = positionOf(def, s.counts, s.prefer), k = def.steps.length;
  for (let back = 0; back <= k; back++) {
    const i = (p.step - back + k * 2) % k, u = def.steps[i].unit;
    if (back === 0 ? p.n > 0 : (s.counts[u] || 0) > 0) return { id, kind: "tb", def: def.id, unit: u, delta: -1, day: s.key, at: nowMs, src };
  }
  return null;
}

/** A native ⇄ (reference): the next tasbīḥ in list order (after the last, the first). */
export function tbSwitchEntry(tb, queue, nowMs, { id, src = "widget" } = {}) {
  if (tbQueueFull(queue) || !tasbihWidgetModel(tb, queue, nowMs)) return null;
  const s = tbState(tb, queue, nowMs), i = tb.defs.findIndex(d => d.id === s.def.id);
  return { id, kind: "tbsel", def: tb.defs[(i + 1) % tb.defs.length].id, step: null, at: nowMs, src };
}

/* ---------- the merge (native queue → S) ---------- */

export const TB_SEEN_MS = 4 * 86400e3;
/** More than TB_QUEUE_MAX, so a whole full queue merged at once is remembered (never applied twice). */
export const TB_SEEN_MAX = 12000;
export const TB_SEEN_KEY = "zad-tb-seen";

/**
 * Apply tasbīḥ queue entries to S (pure apart from S). seen: [[id, seenAt]] from earlier merges (never applied twice).
 * Each +1 / Undo goes to its own unit on its own day (addCount: never below 0), stamped now (the counts change now:
 * the cloud merge goes by tbu); a "tbsel" sets the counter in use; a +1 that finishes the step chosen by hand forgets
 * the choice, as the counter's tap does. Refused (and cleared): malformed, an unknown tasbīḥ or a unit not its own, a
 * day in the future.
 * Returns { processed (ids to clear), applied, refused: [{ id, reason }], changed, seen }.
 */
export function applyTasbihQueue(S, entries, { seen = [], now = new Date() } = {}) {
  const stamp = +now;
  const keep = (Array.isArray(seen) ? seen : []).filter(r => Array.isArray(r) && typeof r[0] === "string" && stamp - (Number(r[1]) || 0) < TB_SEEN_MS);
  const known = new Set(keep.map(r => r[0]));
  const processed = [], applied = [], refused = [];
  let changed = false;
  const list = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!isObj(e)) continue;
    if (!validTbEntry(e)) { if (typeof e.id === "string" && e.id) { processed.push(e.id); refused.push({ id: e.id, reason: "invalid" }); } continue; }
    list.push(e);
  }
  list.sort(byTime);
  const latest = dkey(addDays(now, 1)); // a day ahead at most (time zones); a later day is a broken clock
  const done = (e, reason) => {
    processed.push(e.id); known.add(e.id); keep.push([e.id, stamp]);
    if (reason) refused.push({ id: e.id, reason }); else applied.push(e.id);
  };
  for (const e of list) {
    if (known.has(e.id)) { if (!processed.includes(e.id)) processed.push(e.id); continue; } // already merged
    const def = defOf(S, e.def);
    if (e.kind === "tbsel") {
      if (!def || def.del) { done(e, "unknown"); continue; }
      const step = Number.isInteger(e.step) && e.step < def.steps.length ? e.step : null;
      const l = settingsOf(S).last;
      if (!l || l.id !== def.id || l.step !== step) { setLast(S, def.id, step); changed = true; }
      done(e);
      continue;
    }
    if (!def || !def.steps.some(s => s.unit === e.unit)) { done(e, "unknown"); continue; }
    if (e.day > latest) { done(e, "future"); continue; }
    const before = countsFor(S, e.day)[e.unit] || 0;
    if (e.delta < 0 && !before) { done(e); continue; } // nothing to undo: a no-op, still merged
    addCount(S, e.unit, e.delta, e.day, stamp);
    changed = true;
    const l = settingsOf(S).last;
    if (e.delta > 0 && l && l.id === def.id && l.step != null && preferDone(def, countsFor(S, e.day), l.step, e.unit)) setLast(S, l.id, null);
    done(e);
  }
  const nextSeen = keep.sort((a, b) => a[1] - b[1]).slice(-TB_SEEN_MAX);
  return { processed, applied, refused, changed, seen: nextSeen };
}

export function loadTbSeen(storage = globalThis.localStorage) {
  try { const v = JSON.parse(storage?.getItem(TB_SEEN_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function saveTbSeen(seen, storage = globalThis.localStorage) {
  try { storage?.setItem(TB_SEEN_KEY, JSON.stringify(seen)); } catch { /* storage full or blocked */ }
}

/* ---------- what the app adds: the counting session and the ids just merged ---------- */

export const TB_SESSION_KEY = "zad-tb-session";
/** The counting session (for the notification): { at, key } or null. Device-only (localStorage), not synced. */
export function getSession(storage = globalThis.localStorage) {
  try { const v = JSON.parse(storage?.getItem(TB_SESSION_KEY) || "null"); return isObj(v) && Number.isFinite(v.at) && v.at > 0 ? v : null; } catch { return null; }
}
export function setSession(v, storage = globalThis.localStorage) {
  try { if (v) storage?.setItem(TB_SESSION_KEY, JSON.stringify(v)); else storage?.removeItem(TB_SESSION_KEY); } catch { /* blocked */ }
}
/**
 * A tap in the app's counter (event from tasbih.tap, or "undo"): with the notification switched on, keep the
 * session going (stamped now, so a Stop tapped earlier no longer hides it), or end it when the set is finished.
 * Returns whether anything changed.
 */
export function markCounting(S, event, now = Date.now(), storage = globalThis.localStorage) {
  if (!settingsOf(S).notify) return false;
  if (event === "set") { const had = !!getSession(storage); setSession(null, storage); return had; }
  setSession({ at: now, key: dayKey(S, new Date(now)) }, storage);
  return true;
}

let merged = [];
/** The queue ids the last merge applied, for the next snapshot (cleared once the queue is cleared). */
export const mergedIds = () => merged;
export function setMergedIds(ids) { merged = Array.isArray(ids) ? ids.slice() : []; }

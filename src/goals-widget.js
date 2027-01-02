/*
 * The Goals home-screen widget (1 Jan 2027): today's goals, each with a ring (how far) or a tick (met),
 * "Fajr on time ✓ · Istighfār 40/100 · Witr", and "2 of 5 done". A tap opens Progress → Goals (a goal's row: that goal).
 *   Android: medium (4×2, up to six goals in two columns) and small (2×2, the day's ring "2/5").
 *   iPhone: small and medium (home screen only; no lock-screen kind, so no goal ever shows on the lock screen).
 *
 * THE +1 / ✓ (owner, 2 Jan 2027; the medium widgets only, iPhone from iOS 17): a goal entered by hand ("You add it":
 * GL.isManual, its numbers in day.g) has a button on its row: "+1" (the Good deeds sheet's quick step, views/goals.js
 * addBtn: +1, +10 or +100 by the target's size, +15 for minutes) or "✓" for a done-or-not goal. ✓ only ticks: it shows
 * until the day is done, and a tick is taken back in the app. Goals worked out from other logs (prayers, tasbīh, Qurʾān,
 * readings, deeds ...) have no button: a tap on them opens the app, as before. Only the app can work goals out (from the
 * whole log, src/goals.js), so, like the tasbīh +1 (src/tasbih-widget.js):
 *   1. snapshot.goals carries, for each hand-entered goal, what the widget needs to redraw its row (item.hand).
 *   2. A tap appends an entry to the goals queue ("goalsQueue", next to "pendingLogs" and "tasbihQueue") and the widget
 *      redraws at once from the snapshot with the queue laid over it (goalsWidgetModel's `queue`).
 *   3. On open / resume / "pendingChanged" the app merges the queue (applyGoalsQueue, from pending.js mergePendingLogs)
 *      as a tap in the app would (GD.setManual: day.gu and day.u only move forward), commits, pushes a snapshot whose
 *      goals.merged lists the ids it applied (the native side drops those from its queue as it stores the snapshot, so
 *      nothing is counted twice on the widget), then clears them (ZadWidgets.clearPending clears all three queues).
 * A goal's day is the calendar day (todayGoals, the app's todayKey; not the tasbīh's before-Fajr day): an entry takes
 * the local date of the tap, and the widget lays over today's row only the entries of today.
 *
 * The native side can't run src/goals.js, so the app works each day out and the widget only picks today's:
 *   snapshot.goals (src/widgets.js buildSnapshot) = null (goals off: Progress off) | {
 *     v: 1,
 *     hidden: bool,          "Show times only" (settings.showTimesOnly): no goal names or progress; the widget says
 *                            labels.hidden. days[] is then empty: nothing private is stored for the widget at all.
 *     any: bool,             there is at least one goal (else the widget says labels.empty)
 *     days: [{ date, done, of, items: [{ id, name, amt, state, frac, line, hand? }] }]   today and the next 2 days
 *                            (GOALS_DAYS), as Progress → Goals would show each if nothing more is logged; items: at most
 *                            GOALS_MAX, the daily goals due that day first, then the weekly ones (this week so far)
 *       name   the goal's name ("Fajr on time", "Istighfār"); a Tasbīh goal says only "Tasbīh" with the counter's
 *              "Hide the dhikr name" (settings.tasbih.hideName), as the Tasbīh widget does
 *       amt    "40/100", "2/3" (a weekly goal's week), "" (done-or-not goals: the mark says it)
 *       state  "met" | "ex" (exceeded) | "open" (not yet)      frac  0–1, the ring
 *       line   the words for a screen reader ("40 of 100", "Done", "Not yet today", "2 of 3 nights")
 *       hand   a goal entered by hand only: {
 *                op    "plus" | "tick" (a done-or-not goal)          step  what one "plus" adds (1, 10, 100, 15)
 *                v     the amount now (the day's; a weekly goal: the week's so far)
 *                n     the target (a weekly goal: the week's need)     s  the stretch (0: none)
 *                on    tick: the day is already ticked (no button)
 *                at    amt with "{v}" where the amount goes ("{v}/100"; "" for none)
 *                lt    line with "{v}" ("{v} of 100"), or for a daily tick the line once ticked ("Done")
 *                lbl   the button ("+1", "+15", "✓")               aria  its words ("Istighfār: Add 1") }
 *              After queued taps: v + the plus steps (a tick: v + 1, on), state "met" once v >= n ("ex" once v >= s
 *              with a stretch), frac min(1, v / n), amt / line from at / lt; the day's `done` moves with the states.
 *     merged: [ids]          goals queue ids already in these numbers (see 3)
 *     labels: { title, doneOf, more, none, empty, hidden, stale, done, notYet, full } }
 * QUEUE (Android SharedPreferences "zad_widgets"/"goalsQueue", iOS App Group UserDefaults "goalsQueue"; a JSON array)
 *   { id, kind: "goal", goal: "<goal id>", op: "plus" | "tick", delta: <the step> | 1 (tick), day: "YYYY-MM-DD", at, src }
 *   src "widget" (informational). ids are unique (UUIDs); the app remembers the ids it merged for a few days
 *   (GL_SEEN_KEY), so an entry is never applied twice. At most GL_QUEUE_MAX entries (Android WidgetStore.MAX_GL, iOS
 *   GoalsQueue.maxEntries): once full the buttons go and the head says labels.full until the app has merged the queue
 *   (nothing queued is ever dropped).
 * goalsWidgetModel and glTapEntry below are the reference for the ports (android/.../widget/GoalsModel.java,
 * ios/App/ZadWidget/GoalsWidget.swift). Deep links: zad://goals and zad://goals?id=<goal id> (widgets.js parseDeepLink).
 * Pure apart from the small localStorage helpers at the end (storage injectable for tests).
 */
import * as GL from "./goals.js";
import * as GD from "./goals-data.js";
import { GOALS as G } from "./strings.js";
import { settingsOf, GENERIC_NAME } from "./tasbih.js";
import { dkey, addDays, parseKey } from "./util.js";

export const GOALS_SNAPSHOT_VERSION = 1;
/** Days in snapshot.goals: today and the next two (the widget turns at midnight even if Zad isn't opened). */
export const GOALS_DAYS = 3;
/** Goals kept a day (the medium widget shows six; the header counts them all). */
export const GOALS_MAX = 8;
/** The medium widget's goal rows (two columns of three). */
export const GOALS_SHOWN = 6;
/**
 * The most entries the native goals queue holds (Android WidgetStore.MAX_GL, iOS GoalsQueue.maxEntries: keep the three
 * the same). About 150 bytes each. Once full the buttons go until the app has merged it; nothing queued is dropped.
 */
export const GL_QUEUE_MAX = 500;

export const GOALS_LABELS = { ...G.widget };

const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/; // a goal id (widgets.js parseDeepLink takes the same)
const f1 = x => Math.round(x * 10) / 10;
const num = x => (Number.isInteger(x) ? x.toLocaleString("en") : String(f1(x)));
const r2 = x => Math.round(Math.max(0, Math.min(1, x)) * 100) / 100;

/** What one "+1" adds to a hand-entered goal: the Good deeds sheet's quick step (views/goals.js stepOf / addBtn). */
export function quickStep(g) {
  if (g?.src === "mutalaah" && g.p?.unit !== "pages") return 15; // minutes
  const n = GD.currentTarget(g)?.n || 0;
  return n >= 500 ? 100 : n >= 50 ? 10 : 1;
}

/** A hand-entered goal's button and the numbers to redraw its row (the header's item.hand), or null. */
function handOf(S, it, name, weekly) {
  const { g, res, week } = it;
  if (!GL.isManual(g)) return null;
  const bin = GL.isBinary(g), u = GL.unitOf(S, g, res.e);
  const v = weekly ? week.sum : res.v || 0, n = weekly ? week.need : res.n || 0, s = (weekly ? week.stretch : res.s) || 0;
  if (bin) {
    const on = weekly ? res.state === "done" : GL.isDone(res.state);
    return { op: "tick", step: 1, v, n, s, on, at: weekly ? `{v}/${num(n)}` : "", lt: weekly ? G.ofN("{v}", n, u) : G.done, lbl: "✓", aria: `${name}: ${G.widget.markDone}` };
  }
  const step = quickStep(g);
  return { op: "plus", step, v, n, s, on: false, at: `{v}/${num(n)}`, lt: G.ofN("{v}", n, u), lbl: `+${num(step)}`, aria: `${name}: ${G.stepAria(step, GL.unitOf(S, g))}` };
}

/** One goal's widget item from a todayGoals entry (src/goals.js). */
function itemOf(S, it, hideTb) {
  const { g, res, week } = it;
  const weekly = it.weekly || res.e?.per === "week";
  const name = g.src === "tasbih" && hideTb ? GENERIC_NAME : GL.goalName(S, g);
  let amt = "", frac = 0, state;
  if (weekly) {
    amt = `${num(week.sum)}/${num(week.need)}`;
    frac = week.need ? week.sum / week.need : 0;
    state = week.state === "met" || week.state === "ex" ? week.state : "open";
  } else {
    state = GL.isDone(res.state) ? res.state : "open";
    frac = res.n ? res.v / res.n : 0;
    if (!GL.isBinary(g)) amt = `${num(res.v)}/${num(res.n)}`;
  }
  const hand = handOf(S, it, name, weekly);
  return { id: g.id, name, amt, state, frac: r2(frac), line: GL.progressText(S, it, { stretch: false }), ...(hand ? { hand } : {}) };
}

/** A day's goals as the widget shows them (see the header). */
function dayOf(S, date, hideTb) {
  const items = GL.todayGoals(S, date)
    .filter(it => !it.paused && (it.weekly ? it.res.state !== "none" && it.res.state !== "nc" : GL.counted(it.res.state)))
    .map(it => itemOf(S, it, hideTb));
  return { date: dkey(date), done: items.filter(x => x.state !== "open").length, of: items.length, items: items.slice(0, GOALS_MAX) };
}

/** snapshot.goals (see the header). Null while goals are off. opts.merged: the goals queue ids just merged. */
export function buildGoalsSnapshot(S, now = new Date(), { merged = [] } = {}) {
  if (!GL.goalsOn(S)) return null;
  const hidden = !!S.settings?.showTimesOnly;
  const any = GD.liveGoals(S, dkey(now)).length > 0;
  const hideTb = !!settingsOf(S).hideName;
  const days = [];
  if (!hidden && any) {
    // each day as it would be at noon (a goal's day is the calendar day)
    for (let i = 0; i < GOALS_DAYS; i++) { const d = addDays(parseKey(dkey(now)), i); d.setHours(12); days.push(dayOf(S, d, hideTb)); }
  }
  return { v: GOALS_SNAPSHOT_VERSION, hidden, any, days, merged: Array.isArray(merged) ? merged.slice() : [], labels: { ...GOALS_LABELS } };
}

const fill = (s, map) => Object.entries(map).reduce((t, [k, v]) => t.replace(`{${k}}`, String(v)), s || "");

/* ---------- the queue, laid over the snapshot (the reference for the native ports) ---------- */

/** A well-formed goals queue entry. */
export function validGlEntry(e) {
  return isObj(e) && e.kind === "goal" && typeof e.id === "string" && !!e.id && e.id.length <= 100
    && Number.isFinite(e.at) && e.at > 0 && typeof e.goal === "string" && ID_RE.test(e.goal) && KEY_RE.test(e.day || "")
    && (e.op === "tick" || (e.op === "plus" && Number.isInteger(e.delta) && e.delta > 0 && e.delta <= 1000));
}
/** Whether the native goals queue is full (GL_QUEUE_MAX): the buttons then go, never a queued tap. */
export const glQueueFull = queue => Array.isArray(queue) && queue.length >= GL_QUEUE_MAX;

/** The unmerged queue's taps on day `key`, by goal: { [id]: { add (the plus steps), tick } }. */
function queuedOn(gs, queue, key) {
  const merged = new Set(Array.isArray(gs.merged) ? gs.merged : []), out = {};
  for (const e of Array.isArray(queue) ? queue : []) {
    if (!validGlEntry(e) || merged.has(e.id) || e.day !== key) continue;
    const q = (out[e.goal] ||= { add: 0, tick: false });
    if (e.op === "plus") q.add += e.delta; else q.tick = true;
  }
  return out;
}
const withV = (s, v) => String(s || "").split("{v}").join(num(v));
/** An item with its queued taps laid over it (see the header's item.hand). */
function overlaid(it, q) {
  const h = it?.hand;
  if (!h || !q) return it;
  let v = h.v, on = !!h.on;
  if (h.op === "plus" && q.add > 0) v = h.v + q.add;
  else if (h.op === "tick" && q.tick && !on) { v = h.v + 1; on = true; }
  else return it;
  const state = h.n > 0 && v >= h.n ? (h.s > 0 && v >= h.s ? "ex" : "met") : "open";
  return { ...it, amt: h.at ? withV(h.at, v) : "", state, frac: r2(h.n > 0 ? v / h.n : 0), line: withV(h.lt, v), hand: { ...h, v, on } };
}
/** The row's button: { op, lbl, aria } for a hand-entered goal (a tick only until the day is ticked), else null. */
const btnOf = (it, full) => {
  const h = it.hand;
  return !full && h && (h.op === "plus" || !h.on) ? { op: h.op, lbl: h.lbl, aria: h.aria } : null;
};

/**
 * What the widget shows at `nowMs` (the reference for the native ports): {
 *   message: null | string   (hidden: labels.hidden; no goals: labels.empty; none due today: labels.none)
 *   items: the first `shown` items (the queue laid over each, with btn: { op, lbl, aria } | null), done, of,
 *   more (of - shown, at least 0), head: "2 of 5 done" ("" with a message; labels.full while the queue is full),
 *   frac: done / of (the small widget's ring), count: "2/5", full
 * } or null when the snapshot has no goals part or doesn't cover today ("Open Zad to update": labels.stale).
 * opts: { shown, queue: the unmerged goals queue }.
 */
export function goalsWidgetModel(snap, nowMs, { shown = GOALS_SHOWN, queue = [] } = {}) {
  const gs = snap?.goals;
  if (!gs || gs.v !== GOALS_SNAPSHOT_VERSION) return null;
  const L = { ...GOALS_LABELS, ...(gs.labels || {}) };
  const blank = message => ({ message, items: [], done: 0, of: 0, more: 0, head: "", frac: 0, count: "", title: L.title, full: false });
  if (gs.hidden) return blank(L.hidden);
  if (!gs.any) return blank(L.empty);
  const key = dkey(new Date(nowMs));
  const day = (Array.isArray(gs.days) ? gs.days : []).find(d => d && d.date === key);
  if (!day) return null;
  if (!day.of) return blank(L.none);
  const q = queuedOn(gs, queue, key), full = glQueueFull(queue);
  let done = day.done || 0;
  const all = (day.items || []).map(it => {
    const x = overlaid(it, q[it.id]);
    if (x !== it) done += (x.state !== "open" ? 1 : 0) - (it.state !== "open" ? 1 : 0);
    return x;
  });
  const items = all.slice(0, shown).map(it => ({ ...it, btn: btnOf(it, full) }));
  return {
    message: null, items, done, of: day.of, more: Math.max(0, day.of - items.length),
    head: full ? L.full : fill(L.doneOf, { a: done, b: day.of }), frac: day.of ? done / day.of : 0, count: `${done}/${day.of}`, title: L.title, full,
  };
}

/**
 * A tap on goal `goalId`'s button (reference): the entry to queue, or null (no snapshot for today, the goal not shown
 * with a button now, the queue full). The widget then redraws with it laid over (goalsWidgetModel).
 */
export function glTapEntry(snap, queue, nowMs, goalId, { id, src = "widget" } = {}) {
  const m = goalsWidgetModel(snap, nowMs, { shown: GOALS_MAX, queue });
  const it = m && !m.message ? m.items.find(x => x.id === goalId) : null;
  if (!it?.btn) return null;
  return { id, kind: "goal", goal: goalId, op: it.btn.op, delta: it.btn.op === "plus" ? it.hand.step : 1, day: dkey(new Date(nowMs)), at: nowMs, src };
}

/* ---------- the merge (native queue → S) ---------- */

export const GL_SEEN_MS = 4 * 86400e3;
/** More than GL_QUEUE_MAX, so a whole full queue merged at once is remembered (never applied twice). */
export const GL_SEEN_MAX = 2000;
export const GL_SEEN_KEY = "zad-gl-seen";
const byTime = (a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Apply goals queue entries to S (pure apart from S). seen: [[id, seenAt]] from earlier merges (never applied twice).
 * A "plus" adds its step to the goal's hand-entered number on its day, a "tick" sets it to 1 when it is 0 (already
 * ticked: a no-op, still merged), both through GD.setManual stamped with the tap's time (e.at, at most now; the goal's
 * stamp, day.gu and day.u only move forward); the day's first log (day.first) is the tap's time, as a prayer log from a
 * widget.
 * Refused (and cleared): malformed; "unknown": no such goal, deleted, not entered by hand, or not running that day;
 * "future": a day after tomorrow (a broken clock).
 * Returns { processed (ids to clear), applied, refused: [{ id, reason }], changed, seen }.
 */
export function applyGoalsQueue(S, entries, { seen = [], now = new Date() } = {}) {
  const stamp = +now;
  const keep = (Array.isArray(seen) ? seen : []).filter(r => Array.isArray(r) && typeof r[0] === "string" && stamp - (Number(r[1]) || 0) < GL_SEEN_MS);
  const known = new Set(keep.map(r => r[0]));
  const processed = [], applied = [], refused = [];
  let changed = false;
  const list = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!isObj(e)) continue;
    if (!validGlEntry(e)) { if (typeof e.id === "string" && e.id) { processed.push(e.id); refused.push({ id: e.id, reason: "invalid" }); } continue; }
    list.push(e);
  }
  list.sort(byTime);
  const latest = dkey(addDays(now, 1)); // a day ahead at most (time zones)
  const done = (e, reason) => {
    processed.push(e.id); known.add(e.id); keep.push([e.id, stamp]);
    if (reason) refused.push({ id: e.id, reason }); else applied.push(e.id);
  };
  for (const e of list) {
    if (known.has(e.id)) { if (!processed.includes(e.id)) processed.push(e.id); continue; } // already merged
    const g = GD.goalsOf(S)[e.goal];
    if (!g || g.del || !GL.isManual(g) || !GD.targetOn(g, e.day) || (g.end && e.day >= g.end)) { done(e, "unknown"); continue; }
    if (e.day > latest) { done(e, "future"); continue; }
    const before = GD.manualOn(S, g.id, e.day);
    if (e.op === "tick" && before > 0) { done(e); continue; }
    const hadFirst = S.days?.[e.day]?.first > 0;
    // stamped with the tap's time (never after this merge; setManual never goes back past the stamp it replaces), so
    // a number entered later on another phone stays the later one in the cloud merge
    GD.setManual(S, g.id, e.day, e.op === "tick" ? 1 : before + e.delta, Math.min(e.at, stamp));
    const d = S.days[e.day];
    if (!hadFirst && d.first > 0 && e.at < d.first) d.first = e.at;
    changed = true;
    done(e);
  }
  const nextSeen = keep.sort((a, b) => a[1] - b[1]).slice(-GL_SEEN_MAX);
  return { processed, applied, refused, changed, seen: nextSeen };
}

export function loadGlSeen(storage = globalThis.localStorage) {
  try { const v = JSON.parse(storage?.getItem(GL_SEEN_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function saveGlSeen(seen, storage = globalThis.localStorage) {
  try { storage?.setItem(GL_SEEN_KEY, JSON.stringify(seen)); } catch { /* storage full or blocked */ }
}

let merged = [];
/** The goals queue ids the last merge applied, for the next snapshot (cleared once the queue is cleared). */
export const glMergedIds = () => merged;
export function setGlMergedIds(ids) { merged = Array.isArray(ids) ? ids.slice() : []; }

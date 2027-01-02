/*
 * The Goals home-screen widget (1 Jan 2027; v1, read-only): today's goals, each with a ring (how far) or a tick (met),
 * "Fajr on time ✓ · Istighfār 40/100 · Witr", and "2 of 5 done". A tap opens Progress → Goals (a goal's row: that goal).
 *   Android: medium (4×2, up to six goals in two columns) and small (2×2, the day's ring "2/5").
 *   iPhone: small and medium (home screen only; no lock-screen kind, so no goal ever shows on the lock screen).
 * Read-only on purpose: goals are worked out from the whole log (src/goals.js), which only the app can do; the widget
 * shows what the app last worked out, and a one-tap +1 would need its own queue and merge for little gain (the Tasbīḥ
 * widget already counts). It follows the app the next time Zad is open (a prayer logged from a widget, a tasbīḥ +1).
 *
 * The native side can't run src/goals.js, so the app works each day out and the widget only picks today's:
 *   snapshot.goals (src/widgets.js buildSnapshot) = null (goals off: Progress off) | {
 *     v: 1,
 *     hidden: bool,          "Show times only" (settings.showTimesOnly): no goal names or progress; the widget says
 *                            labels.hidden. days[] is then empty: nothing private is stored for the widget at all.
 *     any: bool,             there is at least one goal (else the widget says labels.empty)
 *     days: [{ date, done, of, items: [{ id, name, amt, state, frac, line }] }]   today and the next 2 days (GOALS_DAYS),
 *                            as Progress → Goals would show each if nothing more is logged; items: at most GOALS_MAX,
 *                            the daily goals due that day first, then the weekly ones (this week so far)
 *       name   the goal's name ("Fajr on time", "Istighfār"); a Tasbīḥ goal says only "Tasbīḥ" with the counter's
 *              "Hide the dhikr name" (settings.tasbih.hideName), as the Tasbīḥ widget does
 *       amt    "40/100", "2/3" (a weekly goal's week), "" (done-or-not goals: the mark says it)
 *       state  "met" | "ex" (exceeded) | "open" (not yet)      frac  0–1, the ring
 *       line   the words for a screen reader ("40 of 100", "Done", "Not yet today", "2 of 3 nights")
 *     labels: { title, doneOf, more, none, empty, hidden, stale, done, notYet } }
 * goalsWidgetModel below is the reference for the ports (android/.../widget/GoalsModel.java,
 * ios/App/ZadWidget/GoalsWidget.swift). Deep links: zad://goals and zad://goals?id=<goal id> (widgets.js parseDeepLink).
 * Pure: no DOM, no storage.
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

export const GOALS_LABELS = { ...G.widget };

const f1 = x => Math.round(x * 10) / 10;
const num = x => (Number.isInteger(x) ? x.toLocaleString("en") : String(f1(x)));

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
  return { id: g.id, name, amt, state, frac: Math.round(Math.max(0, Math.min(1, frac)) * 100) / 100, line: GL.progressText(S, it, { stretch: false }) };
}

/** A day's goals as the widget shows them (see the header). */
function dayOf(S, date, hideTb) {
  const items = GL.todayGoals(S, date)
    .filter(it => !it.paused && (it.weekly ? it.res.state !== "none" && it.res.state !== "nc" : GL.counted(it.res.state)))
    .map(it => itemOf(S, it, hideTb));
  return { date: dkey(date), done: items.filter(x => x.state !== "open").length, of: items.length, items: items.slice(0, GOALS_MAX) };
}

/** snapshot.goals (see the header). Null while goals are off. */
export function buildGoalsSnapshot(S, now = new Date()) {
  if (!GL.goalsOn(S)) return null;
  const hidden = !!S.settings?.showTimesOnly;
  const any = GD.liveGoals(S, dkey(now)).length > 0;
  const hideTb = !!settingsOf(S).hideName;
  const days = [];
  if (!hidden && any) {
    // each day as it would be at noon (a goal's day is the calendar day)
    for (let i = 0; i < GOALS_DAYS; i++) { const d = addDays(parseKey(dkey(now)), i); d.setHours(12); days.push(dayOf(S, d, hideTb)); }
  }
  return { v: GOALS_SNAPSHOT_VERSION, hidden, any, days, labels: { ...GOALS_LABELS } };
}

const fill = (s, map) => Object.entries(map).reduce((t, [k, v]) => t.replace(`{${k}}`, String(v)), s || "");

/**
 * What the widget shows at `nowMs` (the reference for the native ports): {
 *   message: null | string   (hidden: labels.hidden; no goals: labels.empty; none due today: labels.none)
 *   items: the first `shown` items, done, of, more (of - shown, at least 0),
 *   head: "2 of 5 done" ("" with a message), frac: done / of (the small widget's ring), count: "2/5"
 * } or null when the snapshot has no goals part or doesn't cover today ("Open Zad to update": labels.stale).
 */
export function goalsWidgetModel(snap, nowMs, { shown = GOALS_SHOWN } = {}) {
  const gs = snap?.goals;
  if (!gs || gs.v !== GOALS_SNAPSHOT_VERSION) return null;
  const L = { ...GOALS_LABELS, ...(gs.labels || {}) };
  const blank = message => ({ message, items: [], done: 0, of: 0, more: 0, head: "", frac: 0, count: "", title: L.title });
  if (gs.hidden) return blank(L.hidden);
  if (!gs.any) return blank(L.empty);
  const day = (Array.isArray(gs.days) ? gs.days : []).find(d => d && d.date === dkey(new Date(nowMs)));
  if (!day) return null;
  if (!day.of) return blank(L.none);
  const items = (day.items || []).slice(0, shown);
  return {
    message: null, items, done: day.done, of: day.of, more: Math.max(0, day.of - items.length),
    head: fill(L.doneOf, { a: day.done, b: day.of }), frac: day.of ? day.done / day.of : 0, count: `${day.done}/${day.of}`, title: L.title,
  };
}

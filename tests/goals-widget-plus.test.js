// The Goals widget's +1 / ✓ (owner, 2 Jan 2027; src/goals-widget.js): a button only on goals entered by hand, the queue
// laid over the snapshot at once (the optimistic value the native ports draw), the tap's entry, and the app's merge
// (ids once, the calendar day, day.gu / day.u only forward, goals worked out from other logs refused).
import { describe, it, expect, afterEach } from "vitest";
import * as store from "../src/store.js";
import * as GD from "../src/goals-data.js";
import * as GL from "../src/goals.js";
import { buildGoalsSnapshot, goalsWidgetModel, glTapEntry, applyGoalsQueue, validGlEntry, quickStep, GL_QUEUE_MAX, glMergedIds, setGlMergedIds } from "../src/goals-widget.js";
import { buildSnapshot, snapshotInputSig } from "../src/widgets.js";
import { mergePendingLogs } from "../src/pending.js";
import { dkey, addDays } from "../src/util.js";

const NOWD = new Date(2026, 11, 17, 15, 0); // Thu 17 Dec 2026
const TODAY = dkey(NOWD), TOMORROW = dkey(addDays(NOWD, 1));
const memStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
const fresh = () => {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true; S.createdKey = "2026-10-01";
  S.tools = { quran: { mushaf: "indopak15", pages: { indopak15: 1 } } };
  return S;
};
/** Two goals worked out from the logs (Fajr, Istighfār by the counter) and four entered by hand. */
const withGoals = () => {
  const S = fresh();
  GD.addGoal(S, { id: "gf", src: "prayers", p: { lvl: "ontime", p: "Fajr" }, n: 1, per: "day" }, "2026-12-01", 1);
  GD.addGoal(S, { id: "gi", src: "tasbih", p: { unit: "three.istighfar" }, n: 100, per: "day" }, "2026-12-01", 2);
  GD.addGoal(S, { id: "gc", src: "custom", name: "Memorise", unit: "lines", n: 3, s: 5, per: "day", mode: "manual" }, "2026-12-01", 3);
  GD.addGoal(S, { id: "gm", src: "mutalaah", p: { unit: "min" }, n: 30, per: "day" }, "2026-12-01", 4);
  GD.addGoal(S, { id: "gs", src: "fast", n: 1, per: "day" }, "2026-12-01", 5);
  GD.addGoal(S, { id: "gw", src: "custom", name: "Visits", n: 2, per: "week", mode: "manual" }, "2026-12-01", 6);
  store.setPrayer(S, TODAY, "Fajr", "ontime", NOWD);
  S.days[TODAY].tb = { "three.istighfar": 40 };
  return S;
};
const entry = (id, goal, op, delta = 1, day = TODAY, at = +NOWD + 1000) => ({ id, kind: "goal", goal, op, delta, day, at, src: "widget" });
const byId = list => Object.fromEntries(list.map(x => [x.id, x]));

afterEach(() => setGlMergedIds([]));

describe("snapshot.goals: a button only on goals entered by hand", () => {
  it("hand-entered goals carry item.hand; goals worked out from other logs don't", () => {
    const S = withGoals(), day = buildGoalsSnapshot(S, NOWD).days[0], it = byId(day.items);
    expect(it.gf.hand).toBeUndefined(); // prayers
    expect(it.gi.hand).toBeUndefined(); // the tasbīh counter
    expect(it.gc.hand).toEqual({ op: "plus", step: 1, v: 0, n: 3, s: 5, on: false, at: "{v}/3", lt: "{v} of 3 lines", lbl: "+1", aria: "Memorise: Add 1 lines" });
    expect(it.gm.hand).toMatchObject({ op: "plus", step: 15, v: 0, n: 30, lbl: "+15", aria: "Mutālaʿah: Add 15 min" });
    expect(it.gs.hand).toMatchObject({ op: "tick", v: 0, n: 1, on: false, at: "", lt: "Done", lbl: "✓", aria: "Fasts: Mark as done" });
    expect(it.gw.hand).toMatchObject({ op: "plus", v: 0, n: 2, at: "{v}/2" });
  });
  it("the quick step follows the Good deeds sheet: +1, +10, +100 by the target's size, +15 for minutes", () => {
    expect(quickStep({ src: "custom", t: [{ f: "2026-12-01", n: 20, per: "day" }] })).toBe(1);
    expect(quickStep({ src: "custom", t: [{ f: "2026-12-01", n: 50, per: "day" }] })).toBe(10);
    expect(quickStep({ src: "custom", t: [{ f: "2026-12-01", n: 1000, per: "day" }] })).toBe(100);
    expect(quickStep({ src: "mutalaah", p: { unit: "min" }, t: [{ f: "2026-12-01", n: 600, per: "day" }] })).toBe(15);
    expect(quickStep({ src: "mutalaah", p: { unit: "pages" }, t: [{ f: "2026-12-01", n: 10, per: "day" }] })).toBe(1);
  });
  it("a goal that can fill in by itself, set to “You add it”, is entered by hand", () => {
    const S = withGoals();
    GD.addGoal(S, { id: "gd", src: "tasbih", p: { unit: "three.durud" }, n: 100, per: "day", mode: "manual" }, "2026-12-01", 7);
    expect(GL.isManual(GD.goalsOf(S).gd)).toBe(true);
    expect(byId(buildGoalsSnapshot(S, NOWD).days[0].items).gd.hand).toMatchObject({ op: "plus", step: 10 });
  });
  it("a ticked day has no ✓; Show times only stores no goal (so no button)", () => {
    const S = withGoals();
    GD.setManual(S, "gs", TODAY, 1);
    expect(byId(buildGoalsSnapshot(S, NOWD).days[0].items).gs).toMatchObject({ state: "met", hand: { on: true } });
    S.settings.showTimesOnly = true;
    const snap = buildSnapshot(S, NOWD);
    expect(snap.goals.days).toEqual([]);
    expect(glTapEntry(snap, [], +NOWD, "gc", { id: "x" })).toBeNull();
  });
  it("the merged ids ride in the snapshot, and the input signature sees them", () => {
    const S = withGoals();
    expect(buildSnapshot(S, NOWD, { glMerged: ["a", "b"] }).goals.merged).toEqual(["a", "b"]);
    expect(snapshotInputSig(S, NOWD, { glMerged: ["a"] })).not.toBe(snapshotInputSig(S, NOWD));
  });
});

describe("goalsWidgetModel with the queue laid over (what the widget draws at once)", () => {
  it("+1s add to the row: amount, ring, line, met / exceeded and the day's count", () => {
    const snap = buildSnapshot(withGoals(), NOWD);
    const base = goalsWidgetModel(snap, +NOWD, { shown: 8 });
    expect(base).toMatchObject({ done: 1, of: 6, head: "1 of 6 done" });
    expect(byId(base.items).gc).toMatchObject({ amt: "0/3", state: "open", btn: { op: "plus", lbl: "+1", aria: "Memorise: Add 1 lines" } });
    expect(byId(base.items).gf.btn).toBeNull();
    const q = [entry("a", "gc", "plus"), entry("b", "gc", "plus"), entry("c", "gc", "plus")];
    let m = goalsWidgetModel(snap, +NOWD, { shown: 8, queue: q });
    expect(byId(m.items).gc).toMatchObject({ amt: "3/3", state: "met", frac: 1, line: "3 of 3 lines", btn: { op: "plus" } });
    expect(m).toMatchObject({ done: 2, head: "2 of 6 done", count: "2/6" });
    m = goalsWidgetModel(snap, +NOWD, { shown: 8, queue: [...q, entry("d", "gc", "plus"), entry("e", "gc", "plus")] });
    expect(byId(m.items).gc).toMatchObject({ amt: "5/3", state: "ex", frac: 1 }); // the stretch (5) reached
    const half = goalsWidgetModel(snap, +NOWD, { shown: 8, queue: [entry("m", "gm", "plus", 15)] });
    expect(byId(half.items).gm).toMatchObject({ amt: "15/30", state: "open", frac: 0.5, line: "15 of 30 min" });
  });
  it("✓ ticks the day and its button goes; a weekly goal's week moves on", () => {
    const snap = buildSnapshot(withGoals(), NOWD);
    const m = goalsWidgetModel(snap, +NOWD, { shown: 8, queue: [entry("t", "gs", "tick"), entry("w", "gw", "plus")] });
    expect(byId(m.items).gs).toMatchObject({ state: "met", frac: 1, amt: "", line: "Done", btn: null });
    expect(byId(m.items).gw).toMatchObject({ amt: "1/2", state: "open", frac: 0.5 });
    expect(m.done).toBe(2);
  });
  it("skips entries the snapshot already counts (merged), other days' and malformed ones", () => {
    const S = withGoals();
    const snap = buildSnapshot(S, NOWD, { glMerged: ["a"] });
    const q = [entry("a", "gc", "plus"), entry("b", "gc", "plus", 1, TOMORROW), { id: "c", kind: "goal", goal: "gc", op: "plus", delta: 0, day: TODAY, at: 5 }];
    expect(byId(goalsWidgetModel(snap, +NOWD, { shown: 8, queue: q }).items).gc.amt).toBe("0/3");
    // tomorrow's entry shows on tomorrow's list
    expect(byId(goalsWidgetModel(snap, +new Date(2026, 11, 18, 9), { shown: 8, queue: q }).items).gc.amt).toBe("1/3");
  });
  it("a full queue: no buttons, the head says so", () => {
    const snap = buildSnapshot(withGoals(), NOWD);
    const q = Array.from({ length: GL_QUEUE_MAX }, (_, i) => entry(`f${i}`, "gc", "plus", 1, "2026-12-16"));
    const m = goalsWidgetModel(snap, +NOWD, { shown: 8, queue: q });
    expect(m.full).toBe(true);
    expect(m.head).toBe("Open Zad to add more");
    expect(m.items.every(x => x.btn === null)).toBe(true);
    expect(glTapEntry(snap, q, +NOWD, "gc", { id: "z" })).toBeNull();
  });
});

describe("glTapEntry (the reference for the native taps)", () => {
  it("queues the row's step on today's calendar day; nothing for a goal without a button", () => {
    const snap = buildSnapshot(withGoals(), NOWD);
    expect(glTapEntry(snap, [], +NOWD, "gm", { id: "u1" })).toEqual({ id: "u1", kind: "goal", goal: "gm", op: "plus", delta: 15, day: TODAY, at: +NOWD, src: "widget" });
    expect(glTapEntry(snap, [], +NOWD, "gs", { id: "u2" })).toMatchObject({ op: "tick", delta: 1 });
    expect(glTapEntry(snap, [], +NOWD, "gf", { id: "u3" })).toBeNull(); // prayers: opens the app instead
    expect(glTapEntry(snap, [], +NOWD, "nope", { id: "u4" })).toBeNull();
    expect(glTapEntry(snap, [entry("t", "gs", "tick")], +NOWD, "gs", { id: "u5" })).toBeNull(); // already ticked
    expect(glTapEntry({}, [], +NOWD, "gc", { id: "u6" })).toBeNull();
    // at 00:30 the tap is the new calendar day's (goals don't use the before-Fajr day)
    const late = new Date(2026, 11, 18, 0, 30);
    expect(glTapEntry(snap, [], +late, "gc", { id: "u7" }).day).toBe(TOMORROW);
    expect(validGlEntry(glTapEntry(snap, [], +NOWD, "gc", { id: "u8" }))).toBe(true);
  });
});

describe("applyGoalsQueue (the app's merge)", () => {
  it("adds each +1 on its day once, ticks a done-or-not goal, and remembers the ids", () => {
    const S = withGoals(), q = [entry("a", "gc", "plus"), entry("b", "gc", "plus"), entry("m", "gm", "plus", 15), entry("t", "gs", "tick")];
    const r = applyGoalsQueue(S, q, { now: new Date(+NOWD + 5000) });
    expect(r.applied.sort()).toEqual(["a", "b", "m", "t"]);
    expect(r.changed).toBe(true);
    expect(S.days[TODAY].g).toMatchObject({ gc: 2, gm: 15, gs: 1 });
    // the same queue again (it failed to clear): nothing applied twice
    const r2 = applyGoalsQueue(S, q, { seen: r.seen, now: new Date(+NOWD + 9000) });
    expect(r2.applied).toEqual([]);
    expect(r2.processed.sort()).toEqual(["a", "b", "m", "t"]);
    expect(r2.changed).toBe(false);
    expect(S.days[TODAY].g.gc).toBe(2);
    // a duplicate within one batch is applied once
    const S2 = withGoals();
    applyGoalsQueue(S2, [entry("d", "gc", "plus"), entry("d", "gc", "plus")], { now: NOWD });
    expect(S2.days[TODAY].g.gc).toBe(1);
  });
  it("a ✓ on a day already ticked changes nothing (still merged); a number set in the app is added to", () => {
    const S = withGoals();
    GD.setManual(S, "gs", TODAY, 1); GD.setManual(S, "gc", TODAY, 4);
    const r = applyGoalsQueue(S, [entry("t", "gs", "tick"), entry("p", "gc", "plus")], { now: NOWD });
    expect(r.applied.sort()).toEqual(["p", "t"]);
    expect(S.days[TODAY].g).toMatchObject({ gs: 1, gc: 5 });
  });
  it("day.gu and day.u only move forward (a clock that was ahead, put right); day.first is the tap's time", () => {
    const S = withGoals(), ahead = +NOWD + 3600e3;
    S.days[TODAY].gu = ahead; S.days[TODAY].u = ahead;
    delete S.days[TODAY].first;
    applyGoalsQueue(S, [entry("a", "gc", "plus", 1, TODAY, +NOWD - 60000)], { now: NOWD });
    expect(S.days[TODAY].gu).toBe(ahead + 1);
    expect(S.days[TODAY].u).toBeGreaterThan(ahead);
    expect(S.days[TODAY].first).toBe(+NOWD - 60000);
    // a normal clock: stamped with the tap's time (final review #4), not the merge's
    const S2 = withGoals();
    applyGoalsQueue(S2, [entry("b", "gc", "plus")], { now: new Date(+NOWD + 7000) });
    expect(S2.days[TODAY].gu).toBe(+NOWD + 1000);
    expect(S2.days[TODAY].gs.gc).toEqual([+NOWD + 1000, 1]);
    // the cloud merge then keeps the widget's number over an older copy
    const older = { g: { gc: 0 }, gu: +NOWD };
    expect(GD.mergeDayG(S2.days[TODAY], older).g.gc).toBe(1);
  });
  it("refuses goals worked out from other logs, unknown or ended goals, a day far ahead, and malformed entries", () => {
    const S = withGoals();
    GD.removeGoal(S, "gw", TODAY, +NOWD);
    const r = applyGoalsQueue(S, [
      entry("a", "gf", "plus"), entry("b", "gi", "plus"), entry("c", "nope", "plus"), entry("d", "gw", "plus"),
      entry("e", "gc", "plus", 1, "2026-12-25"), entry("f", "gc", "plus", 1, "2026-11-01"),
      { id: "g", kind: "goal", goal: "gc", op: "plus", delta: 5000, day: TODAY, at: 1 }, { id: "h", kind: "tb" },
    ], { now: NOWD });
    const why = Object.fromEntries(r.refused.map(x => [x.id, x.reason]));
    expect(why).toEqual({ a: "unknown", b: "unknown", c: "unknown", d: "unknown", e: "future", f: "unknown", g: "invalid", h: "invalid" });
    expect(r.processed.sort()).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
    expect(r.changed).toBe(false);
    expect(S.days[TODAY].g).toBeUndefined();
  });
});

describe("pending.js merges the goals queue with the others", () => {
  const plugin = goals => {
    const p = { goals, cleared: [], getPending: async () => ({ logs: [], tasbih: [], goals: p.goals.slice() }),
      clearPending: async ({ ids }) => { p.cleared.push(...ids); p.goals = p.goals.filter(e => !ids.includes(e.id)); } };
    return p;
  };
  it("applies, pushes a snapshot naming the merged ids, then clears them", async () => {
    const S = withGoals(), q = [entry("a", "gc", "plus"), entry("t", "gs", "tick")];
    const pl = plugin(q.slice());
    let commits = 0, mergedAtRefresh = null, snapAtRefresh = null;
    const res = await mergePendingLogs(S, { plugin: pl, storage: memStorage(), now: new Date(+NOWD + 1000), commit: () => commits++,
      refresh: async () => { mergedAtRefresh = glMergedIds().slice(); snapAtRefresh = buildSnapshot(S, NOWD, { glMerged: glMergedIds() }); } });
    expect(res.goals.applied.sort()).toEqual(["a", "t"]);
    expect(commits).toBe(1);
    expect(mergedAtRefresh.sort()).toEqual(["a", "t"]);
    // the snapshot pushed has the numbers and the ids, so the widget doesn't lay the taps over them again
    const m = goalsWidgetModel(snapAtRefresh, +NOWD, { shown: 8, queue: q });
    expect(byId(m.items).gc.amt).toBe("1/3");
    expect(byId(m.items).gs.state).toBe("met");
    expect(pl.cleared.sort()).toEqual(["a", "t"]);
    expect(glMergedIds()).toEqual([]);
  });
  it("a queue that failed to clear is not added twice on the next open", async () => {
    const S = withGoals(), pl = plugin([entry("a", "gc", "plus")]), storage = memStorage();
    pl.clearPending = async () => { throw new Error("native failed"); };
    await mergePendingLogs(S, { plugin: pl, storage, now: NOWD, commit() {}, refresh: async () => {} });
    setGlMergedIds([]);
    await mergePendingLogs(S, { plugin: pl, storage, now: NOWD, commit() {}, refresh: async () => {} });
    expect(S.days[TODAY].g.gc).toBe(1);
  });
});

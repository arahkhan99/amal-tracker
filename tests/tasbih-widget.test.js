// The tasbīḥ +1 outside the app (src/tasbih-widget.js, 31 Dec 2026): the snapshot the widgets and the notification
// read (snapshot.tasbih), the reference logic the Java / Swift ports follow (the queue laid over the snapshot, +1 /
// Undo / ⇄), the merge of the native queue into S (once each, on its own day), hideName, the counting session, and
// the pending.js pass that merges it with the prayer queue.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import * as store from "../src/store.js";
import * as tb from "../src/tasbih.js";
import { timesFor } from "../src/times.js";
import { dkey } from "../src/util.js";
import { buildSnapshot, parseDeepLink, deepLink } from "../src/widgets.js";
import { mergePendingLogs } from "../src/pending.js";
import {
  buildTasbihSnapshot, tasbihWidgetModel, tbState, tbWindow, tbRing, tbTapEntry, tbUndoEntry, tbSwitchEntry, validTbEntry,
  applyTasbihQueue, loadTbSeen, saveTbSeen, getSession, setSession, markCounting, mergedIds, setMergedIds, TB_LABELS,
  TB_DAYS, TB_QUEUE_MAX, TB_SEEN_MAX, tbFallback,
} from "../src/tasbih-widget.js";

// tests run in America/Chicago (vite.config.js), so the place is Chicago too
const PLACE = { location: { lat: 41.88, lng: -87.63 }, method: "NorthAmerica", madhhab: "hanafi", asr: "hanafi" };
const KEY = "2026-11-19";
const NOON = new Date(2026, 10, 19, 12, 0);
function fresh(extra = {}) {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true;
  Object.assign(S.settings, PLACE, extra);
  return S;
}
const fajr = d => +timesFor(d, PLACE).Fajr;
const memStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
let n = 0;
const uid = () => `id${++n}`;
/** Taps on the widget: each +1 appended to the queue as the native side does. */
function widgetTaps(snap, queue, k, at) {
  let r;
  for (let i = 0; i < k; i++) { r = tbTapEntry(snap, queue, at + i, { id: uid() }); queue.push(r.entry); }
  return r;
}

describe("the snapshot (snapshot.tasbih)", () => {
  it("carries the counter in use, every tasbīḥ in list order, today's counts and the tasbīḥ days", () => {
    const S = fresh();
    tb.addCustom(S, { name: "Istighfār after ʿIshāʾ", target: 100, rounds: 3 }, "k1");
    tb.setLast(S, "three", 1);
    tb.tap(S, "three", { key: KEY, now: 1, prefer: 1 });
    const t = buildTasbihSnapshot(S, NOON);
    expect(t).toMatchObject({ v: 1, cur: "three", step: 1, hidden: false, vibrate: "every", notify: false, session: 0, merged: [] });
    expect(t.defs.map(d => d.id)).toEqual(["fatimah", "three", "tahlil", "c-k1"]);
    expect(t.defs[0].steps[0]).toEqual({ unit: "fatimah.subhan", name: "Subḥānallāh", target: 33, rounds: 1 });
    expect(t.defs[3]).toMatchObject({ name: "Istighfār after ʿIshāʾ", free: false, steps: [{ unit: "c-k1", target: 100, rounds: 3 }] });
    // a week and a day (TB_DAYS), so nights counted without opening the app keep their real Fajr
    expect(t.days.map(d => d.key)).toEqual(["2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]);
    expect(t.days.length).toBe(TB_DAYS);
    expect(t.days[7].until).toBe(fajr(new Date(2026, 10, 27)));
    expect(JSON.stringify(t.days).length).toBeLessThan(800); // small: the whole widget snapshot stays under 7 kB (widgets.test.js)
    expect(t.days[0].counts).toEqual({ "three.durud": 1 });
    // each tasbīḥ day ends at the next morning's Fajr
    expect(t.days[0].until).toBe(fajr(new Date(2026, 10, 20)));
    expect(t.days[1].until).toBe(fajr(new Date(2026, 10, 21)));
    expect(t.labels).toEqual(TB_LABELS);
  });
  it("before Fajr the tasbīḥ day is still yesterday (tasbih.dayKey)", () => {
    const S = fresh(), early = new Date(2026, 10, 19, 3, 0);
    const t = buildTasbihSnapshot(S, early);
    expect(t.days[0]).toMatchObject({ key: "2026-11-18", until: fajr(new Date(2026, 10, 19)) });
  });
  it("hideName: no tasbīḥ or dhikr name anywhere in it", () => {
    const S = fresh();
    tb.addCustom(S, { name: "My secret dhikr", target: 33 }, "k2");
    tb.setSettings(S, { hideName: true });
    const t = buildTasbihSnapshot(S, NOON), json = JSON.stringify(t);
    for (const name of ["Tasbīḥ Fāṭimah", "Subḥānallāh", "Durūd", "My secret dhikr", "Lā ilāha illallāh"]) expect(json).not.toContain(name);
    expect(t.hidden).toBe(true);
    expect(t.defs.every(d => d.name === "Tasbīḥ" && d.steps.every(s => s.name === null))).toBe(true);
  });
  it("is in the widget snapshot, and null with the Adhkār tool hidden", () => {
    const S = fresh();
    expect(buildSnapshot(S, NOON).tasbih).toMatchObject({ v: 1, cur: "fatimah" });
    expect(buildSnapshot(S, NOON, { tbSession: { at: 5, key: KEY }, tbMerged: ["a"] }).tasbih).toMatchObject({ session: 5, sessionKey: KEY, merged: ["a"] });
    S.settings.hiddenTools = ["adhkar"];
    expect(buildSnapshot(S, NOON).tasbih).toBeNull();
  });
});

describe("what the widgets show (tasbihWidgetModel, the native ports' reference)", () => {
  it("the counter in use: name, dhikr, step, count of the round, ring", () => {
    const S = fresh();
    for (let i = 0; i < 21; i++) tb.tap(S, "fatimah", { key: KEY, now: 1 + i });
    const m = tasbihWidgetModel(buildTasbihSnapshot(S, NOON), [], +NOON);
    expect(m).toMatchObject({ key: KEY, id: "fatimah", name: "Tasbīḥ Fāṭimah", dhikr: "Subḥānallāh", kicker: "Tasbīḥ Fāṭimah · 1 of 3",
      count: 21, target: 33, countLabel: "of 33", title: "Subḥānallāh · 21 / 33", step: 0, steps: 3, free: false, hidden: false, notify: false });
    expect(m.ring).toEqual({ n: 33, on: 21, seps: [] });
    expect(m.progress).toBeCloseTo(21 / 33);
  });
  it("hideName: “Tasbīḥ · 21 / 33” and only the step number", () => {
    const S = fresh();
    for (let i = 0; i < 21; i++) tb.tap(S, "fatimah", { key: KEY, now: 1 + i });
    tb.setSettings(S, { hideName: true });
    const m = tasbihWidgetModel(buildTasbihSnapshot(S, NOON), [], +NOON);
    expect(m).toMatchObject({ name: "Tasbīḥ", dhikr: "Tasbīḥ", kicker: "1 of 3", title: "Tasbīḥ · 21 / 33", hidden: true });
  });
  it("rounds, big targets and free counts", () => {
    const S = fresh();
    tb.addCustom(S, { name: "A", target: 1000, rounds: 3 }, "big");
    tb.addCustom(S, { name: "Free", target: null }, "free");
    for (let i = 0; i < 1250; i++) tb.addCount(S, "c-big", 1, KEY, 1);
    tb.addCount(S, "c-free", 40, KEY, 1);
    tb.setLast(S, "c-big");
    let m = tasbihWidgetModel(buildTasbihSnapshot(S, NOON), [], +NOON);
    expect(m).toMatchObject({ count: 250, target: 1000, round: 1, rounds: 3, kicker: "Round 2 of 3", countLabel: "of 1,000 · round 2 of 3", title: "A · 250 / 1,000" });
    expect(m.ring).toEqual({ n: 100, on: 25, seps: [] });
    tb.setLast(S, "c-free");
    m = tasbihWidgetModel(buildTasbihSnapshot(S, NOON), [], +NOON);
    expect(m).toMatchObject({ count: 40, target: null, free: true, countLabel: "counted", title: "Free · 40", kicker: null, progress: 0 });
    expect(m.ring).toEqual({ n: 33, on: 7, seps: [] });
    expect(tbRing({ free: false }, { target: 100, inRound: 50 })).toEqual({ n: 100, on: 50, seps: [32, 65] });
  });
  it("+1 counts at once on the widget (the queue laid over the snapshot) and moves on at the end of a step", () => {
    const S = fresh(), snap = buildTasbihSnapshot(S, NOON), q = [], at = +NOON;
    let r = widgetTaps(snap, q, 1, at);
    expect(r.entry).toMatchObject({ kind: "tb", def: "fatimah", unit: "fatimah.subhan", delta: 1, day: KEY, at, src: "widget" });
    expect(validTbEntry(r.entry)).toBe(true);
    expect(r.event).toBe("tick");
    r = widgetTaps(snap, q, 32, at + 10);
    expect(r.event).toBe("step");
    let m = tasbihWidgetModel(snap, q, at + 100);
    expect(m).toMatchObject({ step: 1, dhikr: "Alhamdulillāh", count: 0, target: 33, kicker: "Tasbīḥ Fāṭimah · 2 of 3" });
    widgetTaps(snap, q, 33 + 33, at + 200);
    r = widgetTaps(snap, q, 1, at + 400);
    expect(r.event).toBe("set");
    m = tasbihWidgetModel(snap, q, at + 500);
    expect(m).toMatchObject({ sets: 1, step: 0, count: 0 });
  });
  it("a round of a custom tasbīḥ ends with event round", () => {
    const S = fresh();
    tb.addCustom(S, { name: "R", target: 33, rounds: 2 }, "r2");
    tb.setLast(S, "c-r2");
    const snap = buildTasbihSnapshot(S, NOON), q = [];
    expect(widgetTaps(snap, q, 33, +NOON).event).toBe("round");
    expect(tasbihWidgetModel(snap, q, +NOON + 99)).toMatchObject({ count: 0, round: 1, kicker: "Round 2 of 2" });
  });
  it("Undo takes the last bead back, across the start of a step, and never below 0", () => {
    const S = fresh(), snap = buildTasbihSnapshot(S, NOON), q = [], at = +NOON;
    expect(tbUndoEntry(snap, q, at, { id: uid() })).toBeNull();
    widgetTaps(snap, q, 33, at);
    const u = tbUndoEntry(snap, q, at + 50, { id: uid() });
    expect(u).toMatchObject({ kind: "tb", unit: "fatimah.subhan", delta: -1, day: KEY });
    q.push(u);
    expect(tasbihWidgetModel(snap, q, at + 60)).toMatchObject({ step: 0, count: 32 });
  });
  it("⇄ cycles the presets and the person's own, then back to the first", () => {
    const S = fresh();
    tb.addCustom(S, { name: "Mine", target: 33 }, "m1");
    const snap = buildTasbihSnapshot(S, NOON), q = [], seen = [];
    for (let i = 0; i < 5; i++) {
      const e = tbSwitchEntry(snap, q, +NOON + i, { id: uid() });
      q.push(e); seen.push(tasbihWidgetModel(snap, q, +NOON + i).id);
    }
    expect(seen).toEqual(["three", "tahlil", "c-m1", "fatimah", "three"]);
    expect(q[0]).toMatchObject({ kind: "tbsel", def: "three", step: null });
  });
  it("a step chosen by hand: counted until it is done, then the counter goes on in order", () => {
    const S = fresh();
    tb.setLast(S, "three", 2); // Istighfār first
    const snap = buildTasbihSnapshot(S, NOON), q = [];
    expect(tasbihWidgetModel(snap, q, +NOON)).toMatchObject({ step: 2, dhikr: "Istighfār" });
    widgetTaps(snap, q, 100, +NOON);
    expect(tbState(snap, q, +NOON + 200).prefer).toBeNull();
    expect(tasbihWidgetModel(snap, q, +NOON + 200)).toMatchObject({ step: 0, dhikr: "Third kalimah" });
  });
  it("the day: counts start again at Fajr; a snapshot too old falls back to the calendar day", () => {
    const S = fresh();
    for (let i = 0; i < 10; i++) tb.tap(S, "fatimah", { key: KEY, now: 1 + i });
    const snap = buildTasbihSnapshot(S, NOON), q = [];
    const nextFajr = fajr(new Date(2026, 10, 20));
    widgetTaps(snap, q, 5, nextFajr - 60000); // late at night: still the 19th
    expect(q[0].day).toBe(KEY);
    expect(tasbihWidgetModel(snap, q, nextFajr - 1000).count).toBe(15);
    expect(tasbihWidgetModel(snap, q, nextFajr + 1000)).toMatchObject({ key: "2026-11-20", count: 0 });
    expect(widgetTaps(snap, q, 1, nextFajr + 2000).entry.day).toBe("2026-11-20");
    const far = +new Date(2026, 11, 5, 12);
    expect(tbWindow(snap, far)).toMatchObject({ key: "2026-12-05", stale: true, counts: {} });
  });
  it("past the snapshot's last day, a count before Fajr still goes to the day before (the last Fajr's time of day)", () => {
    const S = fresh(), snap = buildTasbihSnapshot(S, NOON), q = [];
    const lastFajr = new Date(snap.days[snap.days.length - 1].until); // Fajr on 27 Nov, the end of the last window
    expect(lastFajr.getDate()).toBe(27);
    const at = (d, h, m = 0) => +new Date(2026, 11, d, h, m);
    // 3 am on 5 Dec, a week after the snapshot ran out: still the night of the 4th
    expect(tbWindow(snap, at(5, 3))).toMatchObject({ key: "2026-12-04", stale: true });
    expect(tbWindow(snap, at(5, 3)).until).toBe(+new Date(2026, 11, 5, lastFajr.getHours(), lastFajr.getMinutes(), lastFajr.getSeconds(), lastFajr.getMilliseconds()));
    expect(widgetTaps(snap, q, 1, at(5, 3)).entry.day).toBe("2026-12-04");
    // after that Fajr time: the calendar day, until the next morning's
    expect(tbWindow(snap, at(5, 9))).toMatchObject({ key: "2026-12-05", stale: true });
    expect(new Date(tbWindow(snap, at(5, 9)).until).getDate()).toBe(6);
    expect(widgetTaps(snap, q, 1, at(5, 9)).entry.day).toBe("2026-12-05");
    // each day counts on its own: 1 on the night of the 4th, 1 on the 5th
    expect(tasbihWidgetModel(snap, q, at(5, 9) + 10).count).toBe(1);
    // no window to go by (or no prayer times: days ending at midnight): the calendar day
    expect(tbFallback([], at(5, 3))).toEqual({ key: "2026-12-05", until: Infinity });
    expect(tbFallback([{ key: "2026-11-19", until: +new Date(2026, 10, 20) }], at(5, 3))).toMatchObject({ key: "2026-12-05" });
  });
  it("a full queue refuses the tap (Open Zad to keep counting) and never drops a counted one", () => {
    const S = fresh(), snap = buildTasbihSnapshot(S, NOON);
    const q = Array.from({ length: TB_QUEUE_MAX - 1 }, (_, i) => ({ id: `f${i}`, kind: "tb", def: "tahlil", unit: "tahlil", delta: 1, day: KEY, at: +NOON + i, src: "widget" }));
    expect(tasbihWidgetModel(snap, q, +NOON + 1e6).full).toBe(false);
    const last = tbTapEntry(snap, q, +NOON + 1e6, { id: "last" });
    expect(last).not.toBeNull();
    q.push(last.entry);
    expect(q.length).toBe(TB_QUEUE_MAX);
    const m = tasbihWidgetModel(snap, q, +NOON + 1e6 + 1);
    expect(m.full).toBe(true);
    expect(m.labels.full).toBe("Open Zad to keep counting");
    for (const f of [tbTapEntry, tbUndoEntry, tbSwitchEntry]) expect(f(snap, q, +NOON + 1e6 + 2, { id: "x" })).toBeNull();
    expect(q[0].id).toBe("f0"); // the oldest tap is still there
    // a full queue is about 1.6 MB of JSON (TB_QUEUE_MAX's note), and the app can remember every id of it as merged
    const real = Array.from({ length: 100 }, () => ({ id: crypto.randomUUID(), kind: "tb", def: "fatimah", unit: "fatimah.subhan", delta: 1, day: KEY, at: +NOON, src: "widget" }));
    expect(JSON.stringify(real).length * TB_QUEUE_MAX / 100).toBeLessThan(1.8e6);
    expect(TB_SEEN_MAX).toBeGreaterThan(TB_QUEUE_MAX);
  });
  it("entries the snapshot already has (merged) are not counted again", () => {
    const S = fresh(), snap = buildTasbihSnapshot(S, NOON), q = [];
    widgetTaps(snap, q, 3, +NOON);
    applyTasbihQueue(S, q, { now: new Date(+NOON + 10) });
    const after = buildTasbihSnapshot(S, NOON, { merged: q.map(e => e.id) });
    expect(tasbihWidgetModel(after, q, +NOON + 20).count).toBe(3); // the queue not cleared yet: still 3, not 6
    expect(tasbihWidgetModel(after, [], +NOON + 20).count).toBe(3);
  });
  it("the notification shows while counting: switched on, a session today, not stopped since", () => {
    const S = fresh();
    tb.setSettings(S, { notify: true });
    const sess = { at: +NOON, key: KEY };
    expect(tasbihWidgetModel(buildTasbihSnapshot(S, NOON), [], +NOON).notify).toBe(false); // no session
    const snap = buildTasbihSnapshot(S, NOON, { session: sess });
    expect(tasbihWidgetModel(snap, [], +NOON + 5).notify).toBe(true);
    expect(tasbihWidgetModel(snap, [], +NOON + 5, { stoppedAt: +NOON + 1 }).notify).toBe(false); // Stop
    expect(tasbihWidgetModel(snap, [], fajr(new Date(2026, 10, 20)) + 1000).notify).toBe(false); // the next day
    tb.setSettings(S, { notify: false });
    expect(tasbihWidgetModel(buildTasbihSnapshot(S, NOON, { session: sess }), [], +NOON + 5).notify).toBe(false);
  });
  it("no snapshot, or a broken one: null (the widget says “Open Zad”)", () => {
    expect(tasbihWidgetModel(null)).toBeNull();
    expect(tasbihWidgetModel({ v: 2, defs: [] })).toBeNull();
    expect(tbTapEntry(null, [], 1, { id: "x" })).toBeNull();
  });
});

describe("the merge (applyTasbihQueue)", () => {
  it("adds each +1 / Undo to its unit on its day, stamped now, and the result matches what the widget showed", () => {
    const S = fresh(), snap = buildTasbihSnapshot(S, NOON), q = [];
    widgetTaps(snap, q, 40, +NOON);
    q.push(tbUndoEntry(snap, q, +NOON + 100, { id: uid() }));
    const shown = tasbihWidgetModel(snap, q, +NOON + 200);
    const mergeAt = new Date(+NOON + 60000);
    const r = applyTasbihQueue(S, q, { now: mergeAt });
    expect(r.changed).toBe(true);
    expect(r.applied.length).toBe(41);
    expect(r.processed.length).toBe(41);
    expect(tb.countsFor(S, KEY)).toEqual({ "fatimah.subhan": 33, "fatimah.hamd": 6 });
    expect(S.days[KEY].tbu).toBe(+mergeAt);
    expect(tb.snapshot(S, new Date(+NOON + 200))).toMatchObject({ step: shown.step, count: shown.count });
  });
  it("never applies an entry twice (seen ids, and the same id twice in one batch)", () => {
    const S = fresh(), snap = buildTasbihSnapshot(S, NOON), q = [];
    widgetTaps(snap, q, 5, +NOON);
    const first = applyTasbihQueue(S, [...q, q[0]], { now: NOON });
    expect(tb.countsFor(S, KEY)["fatimah.subhan"]).toBe(5);
    const again = applyTasbihQueue(S, q, { seen: first.seen, now: NOON });
    expect(again.changed).toBe(false);
    expect(again.applied).toEqual([]);
    expect(again.processed.sort()).toEqual(q.map(e => e.id).sort());
    expect(tb.countsFor(S, KEY)["fatimah.subhan"]).toBe(5);
    // the seen list survives a save / load
    const st = memStorage();
    saveTbSeen(first.seen, st);
    expect(loadTbSeen(st)).toEqual(first.seen);
    // and forgets after a few days
    expect(applyTasbihQueue(S, [], { seen: first.seen, now: new Date(+NOON + 5 * 86400e3) }).seen).toEqual([]);
  });
  it("an Undo with nothing to undo changes nothing; ⇄ sets the counter in use", () => {
    const S = fresh();
    const r = applyTasbihQueue(S, [
      { id: "u", kind: "tb", def: "fatimah", unit: "fatimah.subhan", delta: -1, day: KEY, at: 1, src: "widget" },
      { id: "s", kind: "tbsel", def: "tahlil", step: null, at: 2, src: "widget" },
    ], { now: NOON });
    expect(r.applied).toEqual(["u", "s"]);
    expect(S.days[KEY]).toBeUndefined();
    expect(tb.lastOf(S)).toMatchObject({ id: "tahlil", step: null });
  });
  it("refuses (and clears) malformed entries, unknown tasbīḥāt, units not their own and days in the future", () => {
    const S = fresh();
    const r = applyTasbihQueue(S, [
      { id: "a", kind: "tb", def: "fatimah", unit: "fatimah.subhan", delta: 2, day: KEY, at: 1 },
      { id: "b", kind: "tb", def: "c-gone", unit: "c-gone", delta: 1, day: KEY, at: 1 },
      { id: "c", kind: "tb", def: "fatimah", unit: "tahlil", delta: 1, day: KEY, at: 1 },
      { id: "d", kind: "tb", def: "fatimah", unit: "fatimah.subhan", delta: 1, day: "2027-01-05", at: 1 },
      { id: "e", kind: "tbsel", def: "nope", at: 1 },
      { kind: "tb" },
    ], { now: NOON });
    expect(r.refused).toEqual([{ id: "a", reason: "invalid" }, { id: "b", reason: "unknown" }, { id: "c", reason: "unknown" }, { id: "d", reason: "future" }, { id: "e", reason: "unknown" }]);
    expect(r.processed.sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(r.changed).toBe(false);
  });
  it("counts on an earlier day when the tap was made then (before Fajr: the day before)", () => {
    const S = fresh();
    applyTasbihQueue(S, [{ id: "x", kind: "tb", def: "tahlil", unit: "tahlil", delta: 1, day: "2026-11-18", at: +new Date(2026, 10, 19, 3), src: "ongoing" }], { now: NOON });
    expect(tb.countsFor(S, "2026-11-18")).toEqual({ tahlil: 1 });
    expect(tb.countsFor(S, KEY)).toEqual({});
  });
  it("a step chosen by hand is forgotten once a merged +1 finishes it (as the counter's tap)", () => {
    const S = fresh();
    tb.setLast(S, "three", 1);
    for (let i = 0; i < 99; i++) tb.addCount(S, "three.durud", 1, KEY, 1);
    applyTasbihQueue(S, [{ id: "f", kind: "tb", def: "three", unit: "three.durud", delta: 1, day: KEY, at: 5 }], { now: NOON });
    expect(tb.lastOf(S)).toMatchObject({ id: "three", step: null });
  });
  it("deleted custom tasbīḥ: its +1 still counts (history), but ⇄ can't pick it", () => {
    const S = fresh();
    tb.addCustom(S, { name: "Old", target: 33 }, "old");
    tb.deleteCustom(S, "c-old");
    const r = applyTasbihQueue(S, [
      { id: "p", kind: "tb", def: "c-old", unit: "c-old", delta: 1, day: KEY, at: 1 },
      { id: "q", kind: "tbsel", def: "c-old", at: 2 },
    ], { now: NOON });
    expect(tb.countsFor(S, KEY)).toEqual({ "c-old": 1 });
    expect(r.refused).toEqual([{ id: "q", reason: "unknown" }]);
  });
});

describe("pending.js merges the tasbīḥ queue with the prayer queue", () => {
  const plugin = (tasbih, logs = []) => {
    const p = { logs, tasbih, cleared: [], getPending: async () => ({ logs: p.logs.slice(), tasbih: p.tasbih.slice() }),
      clearPending: async ({ ids }) => { p.cleared.push(...ids); p.tasbih = p.tasbih.filter(e => !ids.includes(e.id)); p.logs = p.logs.filter(e => !ids.includes(e.id)); } };
    return p;
  };
  it("applies, pushes a snapshot naming the merged ids, then clears both queues", async () => {
    const S = fresh(), snap = buildTasbihSnapshot(S, NOON), q = [];
    widgetTaps(snap, q, 3, +NOON);
    const pl = plugin(q.slice()), storage = memStorage();
    let commits = 0, mergedAtRefresh = null;
    const res = await mergePendingLogs(S, { plugin: pl, storage, now: new Date(+NOON + 1000), commit: () => commits++, refresh: async () => { mergedAtRefresh = mergedIds().slice(); } });
    expect(res.tasbih.applied.length).toBe(3);
    expect(commits).toBe(1);
    expect(mergedAtRefresh.sort()).toEqual(q.map(e => e.id).sort());
    expect(pl.cleared.sort()).toEqual(q.map(e => e.id).sort());
    expect(pl.tasbih).toEqual([]);
    expect(mergedIds()).toEqual([]);
    expect(tb.countsFor(S, KEY)["fatimah.subhan"]).toBe(3);
  });
  it("a queue that failed to clear is not counted twice on the next open", async () => {
    const S = fresh(), snap = buildTasbihSnapshot(S, NOON), q = [];
    widgetTaps(snap, q, 4, +NOON);
    const pl = plugin(q.slice()), storage = memStorage();
    pl.clearPending = async () => { throw new Error("native failed"); };
    await mergePendingLogs(S, { plugin: pl, storage, now: NOON, commit() {}, refresh: async () => {} });
    expect(tb.countsFor(S, KEY)["fatimah.subhan"]).toBe(4);
    setMergedIds([]);
    await mergePendingLogs(S, { plugin: pl, storage, now: NOON, commit() {}, refresh: async () => {} });
    expect(tb.countsFor(S, KEY)["fatimah.subhan"]).toBe(4);
  });
});

describe("the counting session and the link", () => {
  it("is kept by taps in the counter only with the notification switched on, and ends with the set", () => {
    const S = fresh(), st = memStorage();
    expect(markCounting(S, "tick", +NOON, st)).toBe(false);
    expect(getSession(st)).toBeNull();
    tb.setSettings(S, { notify: true });
    expect(markCounting(S, "tick", +NOON, st)).toBe(true);
    expect(getSession(st)).toEqual({ at: +NOON, key: KEY });
    markCounting(S, "set", +NOON + 5, st);
    expect(getSession(st)).toBeNull();
    setSession({ at: 3, key: KEY }, st);
    expect(getSession(st)).toEqual({ at: 3, key: KEY });
  });
  it("zad://tasbih opens the counter", () => {
    expect(deepLink.tasbih()).toBe("zad://tasbih");
    expect(parseDeepLink("zad://tasbih")).toEqual({ kind: "tasbih" });
    expect(dkey(NOON)).toBe(KEY);
  });
});

// The Java and Swift ports can't run here: these check, in their source, the review fixes of 31 Dec 2026 (the snapshot
// read with the queue under one lock, a full queue refusing the tap, the fallback day). The iPhone side is unbuilt here.
describe("the native ports follow the reference", () => {
  const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const store = read("android/app/src/main/java/com/zad/app/widget/WidgetStore.java");
  const recv = read("android/app/src/main/java/com/zad/app/widget/TasbihActionReceiver.java");
  const jm = read("android/app/src/main/java/com/zad/app/widget/TasbihModel.java");
  const ju = read("android/app/src/main/java/com/zad/app/widget/TasbihUpdater.java");
  const sm = read("ios/App/ZadWidget/TasbihModel.swift"), sw = read("ios/App/ZadWidget/TasbihWidget.swift");
  it("a tap reads the snapshot inside the queue's lock (never an old snapshot with a trimmed queue)", () => {
    expect(store).toMatch(/synchronized \(LOCK\) \{\s+JSONArray all = tasbihQueue\(c\);\s+if \(tbFull\(all\)\) return null;[^\n]*\n\s+JSONObject e = d\.decide\(read\(c\), all\);/);
    expect(recv).not.toContain("TasbihModel.parse(WidgetStore.read(c))");
    expect(recv).toContain("WidgetStore.appendTb(c, (json, q) -> {");
    expect(sm).toMatch(/PendingStore\.withLock \{[^}]*var entries = raw\(\)\s+guard !isFull\(entries\), let tb = TasbihStore\.load\(\), let e = decide\(tb, entries\)/);
    expect(sm).not.toMatch(/if let tb = TasbihStore\.load\(\) \{\s+added = TasbihQueue\.append/);
  });
  it("the same queue cap everywhere; full refuses (nothing dropped) and says Open Zad to keep counting", () => {
    expect(store).toContain(`static final int MAX_TB = ${TB_QUEUE_MAX};`);
    expect(sm).toContain(`static let maxEntries = ${TB_QUEUE_MAX}`);
    expect(store).not.toMatch(/all\.length\(\) - MAX_TB/); // no oldest-first trimming
    expect(sm).not.toContain("entries.suffix(maxEntries)");
    expect(jm).toContain(`DEFAULT_LABELS.put("full", "${TB_LABELS.full}");`);
    expect(sm).toContain(`"full": "${TB_LABELS.full}"`);
    expect(jm).toContain("m.full = WidgetStore.tbFull(queue);");
    expect(ju).toContain('String kicker = m.full ? m.snap.label("full") : m.kicker;');
    expect(ju).toContain('String text = m.full ? m.snap.label("full") : m.kicker;');
    expect(sm).toContain("full: TasbihQueue.isFull(queue), labels: L)");
    expect(sw).toContain('if let k = m.full ? m.label("full") : m.kicker');
  });
  it("past the snapshot, the before-Fajr rule by the last Fajr's time of day", () => {
    expect(jm).toMatch(/Window last = s\.days\.isEmpty\(\) \? null : s\.days\.get\(s\.days\.size\(\) - 1\);/);
    expect(jm).toMatch(/if \(now < today\) \{[\s\S]*?y\.add\(Calendar\.DAY_OF_MONTH, -1\);/);
    expect(sm).toContain("return fallback(days, nowMs)");
    expect(sm).toMatch(/if nowMs < todayMs \{\s+let y = cal\.date\(byAdding: \.day, value: -1, to: now\) \?\? now/);
  });
});

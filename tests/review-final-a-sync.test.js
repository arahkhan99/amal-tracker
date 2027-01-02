// Final merge review (1 Jan 2027), the two-phone findings: the reviewer's probes p1-p4 and p7 as tests.
// #1 a Ramadan day's fast (day.fast / fastWhy / fastAuto) and Sadaqat al-Fitr (day.fitr) had no merge stamp, so another
//    phone's later edit of the same day dropped them (the make-up fast stayed counted). Now stamped fields (markKey).
// #2 the make-up fasts were double counted when both phones logged the same day's "not fasting" (missCounts now counts
//    them, like missed prayers).
// #4 one stamp per day for day.g and day.tb: edits of different goals / units on two phones lost one. Now per entry.
// #8 day.tba's tie-break, stampAmounts' stamp; #9 settings.ramadan key by key; #6 no real make-up fast from the preview.
import { describe, it, expect, vi, afterEach } from "vitest";
import * as store from "../src/store.js";
import * as tb from "../src/tasbih.js";
import * as GD from "../src/goals-data.js";
import { applyGoalsQueue } from "../src/goals-widget.js";
import { ramadanInfo, setPreviewShift, previewShiftFor } from "../src/ramadan.js";
import { dkey } from "../src/util.js";

const clone = x => JSON.parse(JSON.stringify(x));
const RK = "2027-02-12"; // a Ramadan 1448 day
const at = (ms, fn) => { const s = vi.spyOn(Date, "now").mockReturnValue(ms); try { return fn(new Date(ms)); } finally { s.mockRestore(); } };
const base0 = () => { const s = store.defaultState(new Date(2026, 9, 1)); s.profile.onboarded = true; return s; };
const sync = (mine, theirs, was) => store.mergeStates(mine, theirs, { base: store.syncBase(was) });
const both = (A, B, was) => [sync(A, B, was), sync(B, A, was)];
const ms = s => new Date(s).getTime();

afterEach(() => setPreviewShift(0));

describe("#1 a Ramadan day's fast and Sadaqat al-Fitr survive the other phone's later edit of the day", () => {
  it("is a Ramadan day", () => expect(ramadanInfo(RK)?.day).toBeGreaterThan(0));

  it("p1: not fasting logged on B, a prayer on A a few minutes later: the fast and its make-up stay", () => {
    const base = base0(), A = clone(base), B = clone(base);
    at(ms(RK + "T09:00:00"), now => store.setFast(B, RK, "notFasting", "illness", now));
    at(ms(RK + "T09:05:00"), now => store.setPrayer(A, RK, "Fajr", "ontime", now));
    for (const m of both(A, B, base)) {
      expect(m.days[RK].fast).toBe("notFasting");
      expect(m.days[RK].fastWhy).toBe("illness");
      expect(m.days[RK].prayers.Fajr).toBe("ontime");
      expect(m.qada.fasts).toBe(1);
    }
    expect(store.mergeDay(A.days[RK], B.days[RK])).toEqual(store.mergeDay(B.days[RK], A.days[RK]));
  });

  it("p7: excused day on A (not fasting on its own), a deed on B later: kept, and logging it again doesn't add a second", () => {
    const base = base0(), A = clone(base), B = clone(base);
    at(ms(RK + "T08:00:00"), now => store.setExcusedDay(A, RK, true, now));
    at(ms("2027-03-01T08:00:00"), now => store.setAmal(B, RK, B.amalList[0].id, true, "", now));
    for (const m of both(A, B, base)) {
      expect(m.days[RK]).toMatchObject({ excused: true, fast: "notFasting", fastWhy: "hayd", fastAuto: true });
      expect(m.qada.fasts).toBe(1);
      at(ms(RK + "T20:00:00"), now => store.setFast(m, RK, "notFasting", "hayd", now));
      expect(m.qada.fasts).toBe(1);
    }
  });

  it("a fast changed on one phone (not fasting → fasted) and a prayer on the other: fasted, no make-up", () => {
    const base = base0();
    at(ms(RK + "T07:00:00"), now => store.setFast(base, RK, "notFasting", "travel", now));
    const A = clone(base), B = clone(base);
    at(ms(RK + "T10:00:00"), now => store.setFast(A, RK, "fasted", null, now));
    at(ms(RK + "T11:00:00"), now => store.setPrayer(B, RK, "Dhuhr", "ontime", now));
    for (const m of both(A, B, base)) {
      expect(m.days[RK].fast).toBe("fasted");
      expect(m.days[RK].fastWhy).toBeUndefined();
      expect(m.qada.fasts).toBe(0);
    }
  });

  it("a cleared fast stays cleared (a tombstone), also after an Undo (restoreDay)", () => {
    const base = base0();
    at(ms(RK + "T07:00:00"), now => store.setFast(base, RK, "fasted", null, now));
    const A = clone(base), B = clone(base);
    at(ms(RK + "T10:00:00"), now => store.setFast(A, RK, null, null, now));
    at(ms(RK + "T11:00:00"), now => store.setPrayer(B, RK, "Dhuhr", "ontime", now));
    for (const m of both(A, B, base)) { expect(m.days[RK].fast).toBeUndefined(); expect(m.days[RK].prayers.Dhuhr).toBe("ontime"); }
    // Undo of a fast logged on C: the cloud's copy (with the fast) can't bring it back
    const C = clone(base), snap = clone(C.days[RK]);
    at(ms(RK + "T12:00:00"), now => store.setFast(C, RK, "notFasting", "illness", now));
    const cloud = clone(C);
    at(ms(RK + "T12:01:00"), now => store.restoreDay(C, RK, snap, +now));
    expect(C.days[RK].fast).toBe("fasted");
    expect(store.mergeDay(C.days[RK], cloud.days[RK]).fast).toBe("fasted");
    expect(store.mergeDay(cloud.days[RK], C.days[RK]).fastWhy).toBeUndefined();
  });

  it("Sadaqat al-Fitr given on A (store.setFitr), a prayer on B later: kept", () => {
    const base = base0(), A = clone(base), B = clone(base);
    at(ms(RK + "T09:00:00"), now => store.setFitr(A, RK, true, now));
    at(ms(RK + "T13:00:00"), now => store.setPrayer(B, RK, "Dhuhr", "ontime", now));
    for (const m of both(A, B, base)) { expect(m.days[RK].fitr).toBe(true); expect(m.days[RK].prayers.Dhuhr).toBe("ontime"); }
    expect(A.days[RK].first).toBe(ms(RK + "T09:00:00"));
  });

  it("data from before the stamps (no stamp on either copy): the copy edited last, as before", () => {
    const a = { prayers: {}, amal: {}, note: "", fast: "fasted", u: 2000 };
    const b = { prayers: { Fajr: "ontime" }, amal: {}, note: "", u: 3000 };
    expect(store.mergeDay(a, b).fast).toBeUndefined();
    expect(store.mergeDay(b, a)).toEqual(store.mergeDay(a, b));
    // one copy stamped, the other from before: the stamped fast stays
    const c = at(ms(RK + "T01:00:00"), now => { const S = base0(); S.days[RK] = clone(a); S.days[RK].u = 1000; store.setFast(S, RK, "notFasting", "other", now); return S.days[RK]; });
    expect(store.mergeDay(c, { ...b, u: ms(RK + "T02:00:00") }).fast).toBe("notFasting");
  });

  it("an older app version that changed the fast after its stamp: counts as changed at that copy's u", () => {
    // A: fasted, stamped at 1000, then an older version cleared it at u 5000 (the stamp stays, positive)
    const a = { prayers: {}, amal: {}, note: "", at: { "v:fast": 1000 }, u: 5000 };
    const b = { prayers: {}, amal: {}, note: "", fast: "fasted", at: { "v:fast": 1000 }, u: 3000 };
    expect(store.mergeDay(a, b).fast).toBeUndefined();
    expect(store.mergeDay(b, a).fast).toBeUndefined();
  });
});

describe("#2 make-up fasts: a day both phones logged not fasting counts once", () => {
  it("p2: both phones in excused mode the same morning: 1, not 2", () => {
    const base = base0(), A = clone(base), B = clone(base);
    at(ms(RK + "T08:00:00"), now => store.setExcusedDay(A, RK, true, now));
    at(ms(RK + "T08:10:00"), now => store.setExcusedDay(B, RK, true, now));
    for (const m of both(A, B, base)) expect(m.qada.fasts).toBe(1);
  });

  it("both by hand: 1; cleared after the merge: 0", () => {
    const base = base0(), C = clone(base), D = clone(base);
    at(ms(RK + "T08:00:00"), now => store.setFast(C, RK, "notFasting", "illness", now));
    at(ms(RK + "T08:10:00"), now => store.setFast(D, RK, "notFasting", "travel", now));
    const m = sync(C, D, base);
    expect(m.qada.fasts).toBe(1);
    expect(m.days[RK].fastWhy).toBe("travel"); // the later log
    store.setFast(m, RK, null, null, new Date(ms(RK + "T09:00:00")));
    expect(m.qada.fasts).toBe(0);
  });

  it("make-up fasts kept on one phone and a not-fasting day on the other add up", () => {
    const base = base0(); base.qada.fasts = 5;
    const A = clone(base), B = clone(base);
    store.madeUpFast(A, new Date(2027, 0, 20)); store.madeUpFast(A, new Date(2027, 0, 21)); // 5 → 3
    at(ms(RK + "T08:00:00"), now => store.setFast(B, RK, "notFasting", "illness", now)); // 5 → 6
    for (const m of both(A, B, base)) expect(m.qada.fasts).toBe(4);
  });

  it("syncBase keeps the days' not-fasting count; a base from before it (no miss.fasts) merges as before", () => {
    const base = base0();
    at(ms(RK + "T07:00:00"), now => store.setFast(base, RK, "notFasting", "illness", now));
    expect(store.syncBase(base).miss.fasts).toBe(1);
    expect(store.missCounts(base.days).fasts).toBe(1);
    const A = clone(base), B = clone(base), old = store.syncBase(base);
    delete old.miss.fasts;
    store.madeUpFast(A, new Date(2027, 0, 20)); // 1 → 0
    for (const m of [store.mergeStates(A, B, { base: old }), store.mergeStates(B, A, { base: old })]) expect(m.qada.fasts).toBe(0);
  });
});

describe("#4 per-goal and per-unit stamps", () => {
  const KEY = "2026-12-20", t0 = ms(KEY + "T08:00:00");

  it("p3: goal X changed on A, goal Y on B later: both stay", () => {
    const base = base0();
    GD.setManual(base, "gX", KEY, 1, t0); GD.setManual(base, "gY", KEY, 1, t0 + 1);
    const A = clone(base), B = clone(base);
    GD.setManual(A, "gX", KEY, 2, t0 + 3600e3);
    GD.setManual(B, "gY", KEY, 3, t0 + 2 * 3600e3);
    for (const m of both(A, B, base)) expect(m.days[KEY].g).toEqual({ gX: 2, gY: 3 });
    expect(GD.mergeDayG(A.days[KEY], B.days[KEY])).toEqual(GD.mergeDayG(B.days[KEY], A.days[KEY]));
  });

  it("the same goal on both phones: the later entry wins", () => {
    const base = base0();
    GD.setManual(base, "gX", KEY, 1, t0);
    const A = clone(base), B = clone(base);
    GD.setManual(A, "gX", KEY, 5, t0 + 2 * 3600e3);
    GD.setManual(B, "gX", KEY, 3, t0 + 3600e3);
    GD.setManual(B, "gY", KEY, 1, t0 + 3 * 3600e3); // B's day edited last, but not goal X
    for (const m of both(A, B, base)) expect(m.days[KEY].g).toEqual({ gX: 5, gY: 1 });
  });

  it("numbers entered before the per-goal stamps (gu only): edited on both phones, both stay", () => {
    const base = base0();
    base.days[KEY] = { prayers: {}, amal: {}, note: "", g: { gX: 1, gY: 1 }, gu: t0, u: t0 };
    const A = clone(base), B = clone(base);
    GD.setManual(A, "gX", KEY, 2, t0 + 3600e3);
    GD.setManual(B, "gY", KEY, 3, t0 + 2 * 3600e3);
    for (const m of both(A, B, base)) expect(m.days[KEY].g).toEqual({ gX: 2, gY: 3 });
  });

  it("an older version that changed a number after its stamp: that goal goes by gu, as before", () => {
    const a = { g: { gX: 7 }, gs: { gX: [100, 2] }, gu: 900 }; // gX changed to 7 at 900 by an older version
    const b = { g: { gX: 4 }, gs: { gX: [500, 4] }, gu: 500 };
    expect(GD.mergeDayG(a, b).g.gX).toBe(7);
    expect(GD.mergeDayG(b, a).g.gX).toBe(7);
    // neither copy has per-goal stamps: exactly as before
    expect(GD.mergeDayG({ g: { a: 1 }, gu: 5 }, { g: { a: 2 }, gu: 4 })).toEqual({ g: { a: 1 }, gu: 5 });
  });

  it("the goals widget's queue is stamped with the tap's time (never going back)", () => {
    const S = base0();
    GD.addGoal(S, { id: "gc", src: "custom", name: "Lines", n: 3, per: "day", mode: "manual" }, "2026-12-01", 1);
    const B = clone(S);
    GD.setManual(B, "gc", KEY, 4, t0 + 2 * 3600e3); // on B at 10:00
    // A's widget tap at 09:00, merged into the app at 12:00: the later entry (B's) wins
    applyGoalsQueue(S, [{ id: "w1", kind: "goal", goal: "gc", op: "plus", delta: 1, day: KEY, at: t0 + 3600e3, src: "widget" }], { now: new Date(t0 + 4 * 3600e3) });
    expect(S.days[KEY].g.gc).toBe(1);
    expect(GD.mergeDayG(S.days[KEY], B.days[KEY]).g.gc).toBe(4);
    // a number stamped ahead (a clock that was ahead, put right): the tap still comes after it
    const C = clone(B); C.days[KEY].gs.gc[0] = t0 + 9 * 3600e3;
    applyGoalsQueue(C, [{ id: "w2", kind: "goal", goal: "gc", op: "plus", delta: 1, day: KEY, at: t0 + 3600e3, src: "widget" }], { now: new Date(t0 + 4 * 3600e3) });
    expect(C.days[KEY].gs.gc[0]).toBeGreaterThan(t0 + 9 * 3600e3);
  });

  it("p4: Tasbīh Fātimah on A, Durūd on B later, the same day: both counts stay", () => {
    const base = base0();
    tb.addCount(base, "fatimah.subhan", 33, KEY, t0); tb.addCount(base, "three.durud", 100, KEY, t0 + 1);
    const A = clone(base), B = clone(base);
    tb.addCount(A, "fatimah.subhan", 33, KEY, t0 + 3600e3);
    tb.addCount(B, "three.durud", 100, KEY, t0 + 7200e3);
    for (const m of both(A, B, base)) expect(m.days[KEY].tb).toEqual({ "fatimah.subhan": 66, "three.durud": 200 });
    expect(tb.mergeTb(A.days[KEY], B.days[KEY])).toEqual(tb.mergeTb(B.days[KEY], A.days[KEY]));
  });

  it("p4 on counts from before the per-unit stamps (tbu only): both stay", () => {
    const base = base0();
    base.days[KEY] = { prayers: {}, amal: {}, note: "", tb: { "fatimah.subhan": 33, "three.durud": 100 }, tbu: t0, tba: {}, u: t0 };
    const A = clone(base), B = clone(base);
    tb.addCount(A, "fatimah.subhan", 33, KEY, t0 + 3600e3);
    tb.addCount(B, "three.durud", 100, KEY, t0 + 7200e3);
    for (const m of both(A, B, base)) expect(m.days[KEY].tb).toEqual({ "fatimah.subhan": 66, "three.durud": 200 });
  });

  it("the same unit counted on two phones offline: the later phone's count of it wins", () => {
    const base = base0();
    tb.addCount(base, "tahlil", 10, KEY, t0);
    const A = clone(base), B = clone(base);
    tb.addCount(A, "tahlil", 50, KEY, t0 + 3600e3); // 60 at 09:00
    tb.addCount(B, "tahlil", 5, KEY, t0 + 7200e3); // 15 at 10:00
    tb.addCount(A, "three.kalimah", 1, KEY, t0 + 9000e3); // A's day changed last, another unit
    for (const m of both(A, B, base)) expect(m.days[KEY].tb).toEqual({ tahlil: 15, "three.kalimah": 1 });
  });

  it("an older version that changed a count after its stamp: that unit goes by tbu, as before", () => {
    const a = { tb: { tahlil: 90 }, tbs: { tahlil: [100, 40] }, tbu: 900 };
    const b = { tb: { tahlil: 50 }, tbs: { tahlil: [500, 50] }, tbu: 500 };
    expect(tb.mergeTb(a, b).tb.tahlil).toBe(90);
    expect(tb.mergeTb(b, a).tb.tahlil).toBe(90);
  });

  it("a merged day settles: merging it again with either copy changes nothing (no sync loop), old and new copies mixed", () => {
    const oldB = { prayers: {}, amal: {}, note: "", tb: { tahlil: 3, "three.durud": 100 }, tbu: 200, tba: {}, g: { gX: 2 }, gu: 200, u: 200 };
    const newA = { prayers: {}, amal: {}, note: "", tb: { tahlil: 5 }, tbs: { tahlil: [100, 5] }, tbu: 100, tba: {}, g: { gX: 4, gY: 1 }, gs: { gX: [150, 4], gY: [90, 1] }, gu: 150, u: 150 };
    const m = store.mergeDay(newA, oldB);
    expect(m).toEqual(store.mergeDay(oldB, newA));
    expect(m.tb).toEqual({ tahlil: 3, "three.durud": 100 }); // unit stamped on one copy only: by tbu, as before
    expect(m.g).toEqual({ gX: 2, gY: 1 });
    for (const x of [newA, oldB]) { expect(store.mergeDay(m, x)).toEqual(m); expect(store.mergeDay(x, m)).toEqual(m); }
    // neither copy stamped: no stamps are added (old days don't all change on the first sync)
    const o1 = { prayers: {}, amal: {}, note: "", tb: { tahlil: 3 }, tbu: 200, g: { gX: 2 }, gu: 200, u: 200 };
    const o2 = { prayers: { Fajr: "ontime" }, amal: {}, note: "", tb: { tahlil: 4 }, tbu: 300, g: { gX: 1 }, gu: 100, u: 300 };
    const mo = store.mergeDay(o1, o2);
    expect(mo.tbs).toBeUndefined(); expect(mo.gs).toBeUndefined();
    expect(mo.tb).toEqual({ tahlil: 4 }); expect(mo.g).toEqual({ gX: 2 });
  });

  it("clampStamps brings per-entry stamps that are ahead back too", () => {
    const S = base0();
    S.days[KEY] = { prayers: {}, amal: {}, note: "", tb: { tahlil: 3 }, tbs: { tahlil: [9e12, 3] }, tbu: 9e12, g: { gX: 1 }, gs: { gX: [9e12, 1] }, gu: 9e12, u: 9e12 };
    store.clampStamps(S, 2e12);
    expect(S.days[KEY].tbs.tahlil).toEqual([2e12, 3]);
    expect(S.days[KEY].gs.gX).toEqual([2e12, 1]);
  });
});

describe("#8 the day's tasbīh amounts: one tie-break, stamps never go back", () => {
  it("equal tbu: mergeDay keeps mergeTb's joined amounts (the higher per unit), either way round", () => {
    const a = { prayers: {}, amal: {}, note: "", tb: { tahlil: 5, "three.durud": 3 }, tbu: 100, tba: { tahlil: 1000 }, u: 100 };
    const b = { prayers: { Fajr: "ontime" }, amal: {}, note: "", tb: { tahlil: 5, "three.durud": 3 }, tbu: 100, tba: { "three.durud": 300 }, u: 200 };
    const want = tb.mergeTb(a, b).tba;
    expect(want).toEqual({ tahlil: 1000, "three.durud": 300 });
    expect(store.mergeDay(a, b).tba).toEqual(want);
    expect(store.mergeDay(b, a).tba).toEqual(want);
  });

  it("stampAmounts: tbu and u move on past a stamp that was ahead", () => {
    const S = base0(), KEY = "2026-12-20";
    tb.addCount(S, "tahlil", 5, KEY, 5e12); // written while the clock was ahead
    S.settings.tasbih = { ...(S.settings.tasbih || {}), amounts: { tahlil: 1000 } };
    expect(tb.stampAmounts(S, KEY, 2e12)).toBe(true);
    expect(S.days[KEY].tbu).toBeGreaterThan(5e12);
    expect(S.days[KEY].u).toBeGreaterThan(5e12);
  });
});

describe("#9 settings.ramadan merges key by key", () => {
  it("suhūr reminder on A, iftār reminder off on B: both stay", () => {
    const base = base0(); base.settings.ramadan = { mode: "auto", suhoorAlert: false, iftarAlert: true, oddNights: true };
    base.updatedAt = 1000;
    const A = clone(base), B = clone(base);
    A.settings.ramadan.suhoorAlert = true; A.updatedAt = 2000;
    B.settings.ramadan.iftarAlert = false; B.updatedAt = 3000;
    for (const m of both(A, B, base)) expect(m.settings.ramadan).toMatchObject({ suhoorAlert: true, iftarAlert: false, oddNights: true });
  });
});

describe("#6 the Ramadan preview adds no real make-up fast", () => {
  it("an excused day while the preview is on: not marked not fasting", () => {
    const today = new Date(2026, 11, 20), key = dkey(today);
    const shift = previewShiftFor(5, today);
    expect(shift).not.toBeNull();
    setPreviewShift(shift);
    const S = base0();
    store.setExcusedDay(S, key, true, today);
    expect(S.days[key].excused).toBe(true);
    expect(S.days[key].fast).toBeUndefined();
    expect(S.qada.fasts).toBe(0);
    setPreviewShift(0);
    const T = base0();
    store.setExcusedDay(T, RK, true, new Date(ms(RK + "T08:00:00")));
    expect(T.qada.fasts).toBe(1);
  });
});

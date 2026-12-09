// Sunnah chips on the home-screen widgets (Dec 2026): the snapshot's days[].sunnahChips, the widget model's chips
// (only before the fard is logged; Witr after ʿIshāʾ until Fajr), per-day excused, and merging chip taps
// (status "sunnah") from the one-tap queue.
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { addDays } from "../src/util.js";
import { buildSnapshot, widgetModel } from "../src/widgets.js";
import { witrShown } from "../src/witr.js";
import { applyPendingLogs, validEntry } from "../src/pending.js";

const NOW = new Date(2026, 10, 5, 14, 18); // Thu 5 Nov 2026, 2:18 PM (Chicago): Zuhr's time
const KEY = "2026-11-05", YEST = "2026-11-04", TOM = "2026-11-06";
const fresh = (madhhab = "hanafi") => {
  const S = store.defaultState(NOW);
  S.createdKey = "2026-11-01";
  S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  S.settings.madhhab = madhhab;
  return S;
};
const T = (S, d = NOW) => timesFor(d, S.settings);
const ids = list => (list || []).map(c => c.id);
let n = 0;
const chipE = (chip, on, o = {}) => ({ id: `c${++n}`, date: KEY, prayer: "Dhuhr", status: "sunnah", chip, on, src: "widget", at: +NOW, ...o });

describe("buildSnapshot: sunnah chips", () => {
  it("each fard's chips as Today shows them, plus Witr on ʿIshāʾ (Hanafi)", () => {
    const S = fresh(), snap = buildSnapshot(S, NOW), today = snap.days[1];
    expect(snap.sunnahOn).toBe(true);
    for (const p of ["Fajr", "Dhuhr", "Asr", "Maghrib"]) expect(ids(today.sunnahChips[p])).toEqual(ids(store.sunnahChips(S, KEY, p)));
    expect(ids(today.sunnahChips.Isha)).toEqual(["isha-b4", "isha-a2", "witr"]);
    expect(today.sunnahChips.Dhuhr).toEqual([{ id: "dhuhr-b4", label: "4 before" }, { id: "dhuhr-a2", label: "2 after" }]);
    expect(today.sunnahChips.Isha[2]).toEqual({ id: "witr", label: "Witr", witr: true });
    // Friday: the Jumuʿah list
    expect(ids(snap.days[2].sunnahChips.Dhuhr)).toEqual(["jumuah-b4", "jumuah-a4"]);
    // yesterday: only last night's ʿIshāʾ (before Fajr)
    expect(Object.keys(snap.days[0].sunnahChips)).toEqual(["Isha"]);
  });

  it("follows the madhhab (store.sunnahChips) and the nafl option", () => {
    const sh = buildSnapshot(fresh("shafii"), NOW).days[1].sunnahChips;
    expect(ids(sh.Dhuhr)).toEqual(["dhuhr-b2", "dhuhr-a2"]);
    expect(ids(sh.Isha)).toEqual(["isha-a2", "witr"]);
    const ma = buildSnapshot(fresh("maliki"), NOW).days[1].sunnahChips;
    expect(ids(ma.Dhuhr)).toEqual(["dhuhr-b4", "dhuhr-a4"]);
    expect(ids(ma.Isha)).toEqual(["isha-a2", "witr"]);
    const S = fresh(); S.settings.sunnahNafl = true;
    const isha = buildSnapshot(S, NOW).days[1].sunnahChips.Isha;
    expect(ids(isha)).toEqual(["isha-b4", "isha-a2", "witr-a2n", "witr"]);
    expect(isha[2].nafl).toBe(true);
    const S2 = fresh(); S2.settings.sunnahGhayr = false;
    expect(buildSnapshot(S2, NOW).days[1].sunnahChips.Asr).toBeUndefined();
  });

  it("marks what is done (sunnah logged, Witr done or made up)", () => {
    const S = fresh();
    store.setSunnah(S, KEY, "dhuhr-b4", true, NOW);
    store.setWitr(S, KEY, "madeup", NOW);
    const c = buildSnapshot(S, NOW).days[1].sunnahChips;
    expect(c.Dhuhr[0].done).toBe(true);
    expect(c.Dhuhr[1].done).toBeUndefined();
    expect(c.Isha.find(x => x.witr).done).toBe(true);
  });

  it("none after a missed fard (Witr too), none on an excused day", () => {
    const S = fresh();
    store.setPrayer(S, KEY, "Dhuhr", "missed", NOW);
    store.setPrayer(S, KEY, "Isha", "missed", NOW);
    let c = buildSnapshot(S, NOW).days[1].sunnahChips;
    expect(c.Dhuhr).toBeUndefined();
    expect(c.Isha).toBeUndefined();
    expect(c.Asr).toBeDefined();
    const S2 = fresh();
    store.setExcusedDay(S2, KEY, true, NOW);
    c = buildSnapshot(S2, NOW).days[1].sunnahChips;
    expect(c).toEqual({});
  });

  it("Sunnah option off: only Witr, where it is owed (Hanafi), as Today's witrShown", () => {
    const S = fresh(); S.settings.features = { ...S.settings.features, sunnah: false };
    const snap = buildSnapshot(S, NOW);
    expect(snap.sunnahOn).toBe(false);
    expect(snap.days[1].sunnahChips).toEqual({ Isha: [{ id: "witr", label: "Witr", witr: true }] });
    expect(witrShown(S, KEY)).not.toBeNull();
    const S2 = fresh("shafii"); S2.settings.features = { ...S2.settings.features, sunnah: false };
    expect(buildSnapshot(S2, NOW).days[1].sunnahChips).toEqual({});
    expect(witrShown(S2, KEY)).toBeNull();
  });
});

describe("buildSnapshot: excused per day", () => {
  it("excused mode carries to the days ahead; the day before it started isn't excused", () => {
    const S = fresh();
    store.startExcused(S, KEY, NOW);
    const snap = buildSnapshot(S, NOW);
    expect(snap.days.map(d => d.excused)).toEqual([false, true, true, true]);
    expect(snap.days[2].sunnahChips).toEqual({});
    // tomorrow, from the same (stale) snapshot: still excused
    expect(widgetModel(snap, +new Date(2026, 10, 6, 13, 0)).excusedToday).toBe(true);
  });

  it("a stale snapshot doesn't carry one excused day over to the next (the top-level flag was the build day's)", () => {
    const S = fresh();
    store.setExcusedDay(S, KEY, true, NOW); // just today, no excused mode
    const snap = buildSnapshot(S, NOW);
    expect(snap.excused).toBe(true);
    expect(widgetModel(snap, +NOW).excusedToday).toBe(true);
    const m = widgetModel(snap, +new Date(2026, 10, 6, 13, 0)); // after midnight, app not opened
    expect(m.excusedToday).toBe(false);
    expect(m.action).toBe("log");
    expect(m.prayers.some(x => x.state === "excused")).toBe(false);
  });
});

describe("widgetModel: chips only before the fard is logged", () => {
  it("the open prayer's chips while it isn't logged", () => {
    const m = widgetModel(buildSnapshot(fresh(), NOW), +NOW);
    expect(m.mode).toBe("now");
    expect(m.chips).toMatchObject({ p: "Dhuhr", date: KEY, name: "Zuhr" });
    expect(ids(m.chips.list)).toEqual(["dhuhr-b4", "dhuhr-a2"]);
    expect(m.chips.list.every(c => !c.done)).toBe(true);
  });

  it("a queued tick shows at once; the latest tap wins; a fard Undo leaves it", () => {
    const snap = buildSnapshot(fresh(), NOW);
    const tick = chipE("dhuhr-b4", true);
    let m = widgetModel(snap, +NOW + 1000, { pending: [tick] });
    expect(m.chips.list.find(c => c.id === "dhuhr-b4").done).toBe(true);
    m = widgetModel(snap, +NOW + 2000, { pending: [tick, chipE("dhuhr-b4", false, { at: +NOW + 500 })] });
    expect(m.chips.list.find(c => c.id === "dhuhr-b4").done).toBe(false);
    const log = { id: "l1", date: KEY, prayer: "Dhuhr", status: "ontime", at: +NOW + 100, src: "widget" };
    const undo = { id: "u1", date: KEY, prayer: "Dhuhr", status: "undo", at: +NOW + 200, src: "widget" };
    m = widgetModel(snap, +NOW + 1000, { pending: [tick, log, undo] });
    expect(m.mode).toBe("now");
    expect(m.chips.list.find(c => c.id === "dhuhr-b4").done).toBe(true);
  });

  it("none once the fard is logged: in the app, or by a tap (the widget moves straight on)", () => {
    const S = fresh();
    store.setPrayer(S, KEY, "Dhuhr", "ontime", NOW);
    expect(widgetModel(buildSnapshot(S, NOW), +NOW).chips).toBeNull();
    const snap = buildSnapshot(fresh(), NOW);
    const e = { id: "t1", date: KEY, prayer: "Dhuhr", status: "congregation", at: +NOW, src: "widget" };
    const m = widgetModel(snap, +NOW + 1000, { pending: [e] });
    expect(m.mode).toBe("next");
    expect(m.chips).toBeNull();
  });

  it("none with Show times only, on an excused day, after a missed fard, or between sunrise and Zuhr", () => {
    const S = fresh(); S.settings.showTimesOnly = true;
    expect(widgetModel(buildSnapshot(S, NOW), +NOW).chips).toBeNull();
    const S2 = fresh(); store.setExcusedDay(S2, KEY, true, NOW);
    expect(widgetModel(buildSnapshot(S2, NOW), +NOW).chips).toBeNull();
    const S3 = fresh(); store.setPrayer(S3, KEY, "Dhuhr", "missed", NOW);
    expect(widgetModel(buildSnapshot(S3, NOW), +NOW).chips).toBeNull();
    const S4 = fresh();
    expect(widgetModel(buildSnapshot(S4, NOW), +T(S4).Sunrise + 3600e3).chips).toBeNull();
  });

  it("Sunnah option off: no chips but Witr at ʿIshāʾ", () => {
    const S = fresh(); S.settings.features = { ...S.settings.features, sunnah: false };
    const snap = buildSnapshot(S, NOW);
    expect(widgetModel(snap, +NOW).chips).toBeNull();
    const m = widgetModel(snap, +T(S).Isha + 600e3);
    expect(m.mode).toBe("now");
    expect(m.chips.list).toEqual([{ id: "witr", label: "Witr", witr: true, nafl: false, done: false }]);
  });

  it("ʿIshāʾ before it is logged: its sunnah and Witr", () => {
    const S = fresh();
    const m = widgetModel(buildSnapshot(S, NOW), +T(S).Isha + 600e3);
    expect(m.chips.p).toBe("Isha");
    expect(ids(m.chips.list)).toEqual(["isha-b4", "isha-a2", "witr"]);
  });

  it("after ʿIshāʾ is logged: only Witr (not done), until Fajr, also after midnight", () => {
    const S = fresh();
    store.setSunnah(S, KEY, "isha-a2", true, NOW);
    store.setPrayer(S, KEY, "Isha", "congregation", NOW);
    const snap = buildSnapshot(S, NOW), t = T(S), tomorrow = T(S, addDays(NOW, 1));
    let m = widgetModel(snap, +t.Isha + 1800e3);
    expect(m.mode).toBe("next");
    expect(m.focus).toMatchObject({ p: "Fajr", date: TOM });
    expect(m.chips).toMatchObject({ p: "Isha", date: KEY });
    expect(ids(m.chips.list)).toEqual(["witr"]);
    m = widgetModel(snap, +new Date(2026, 10, 6, 1, 30)); // after midnight, still before Fajr
    expect(m.chips).toMatchObject({ p: "Isha", date: KEY });
    m = widgetModel(snap, +tomorrow.Fajr + 60e3); // Fajr: Witr gone, Fajr's own chip
    expect(m.chips).toMatchObject({ p: "Fajr", date: TOM });
    expect(ids(m.chips.list)).toEqual(["fajr-b2"]);
    // ticked from the widget: it stays (ticked) so it can be cleared again
    const tick = { id: "w1", date: KEY, prayer: "Isha", status: "sunnah", chip: "witr", on: true, at: +t.Isha + 1900e3, src: "widget" };
    m = widgetModel(snap, +t.Isha + 2000e3, { pending: [tick] });
    expect(m.chips.list).toMatchObject([{ id: "witr", done: true }]);
    // done in the app: no chip
    store.setWitr(S, KEY, "done", NOW);
    expect(widgetModel(buildSnapshot(S, NOW), +t.Isha + 1800e3).chips).toBeNull();
  });

  it("ʿIshāʾ logged by a tap: straight on to tomorrow's Fajr, and Witr stays until Fajr", () => {
    const S = fresh(), t = T(S);
    const e = { id: "t2", date: KEY, prayer: "Isha", status: "ontime", at: +t.Isha + 600e3, src: "widget" };
    const m = widgetModel(buildSnapshot(S, NOW), +t.Isha + 700e3, { pending: [e] });
    expect(m.mode).toBe("next");
    expect(m.focus).toMatchObject({ p: "Fajr", date: TOM });
    expect(m.chips).toMatchObject({ p: "Isha", date: KEY });
    expect(ids(m.chips.list)).toEqual(["witr"]);
  });

  it("sisters: the same chips", () => {
    const S = fresh(); store.applyGender(S, "f", { todayKey: KEY }, NOW);
    const m = widgetModel(buildSnapshot(S, NOW), +NOW);
    expect(m.sister).toBe(true);
    expect(ids(m.chips.list)).toEqual(["dhuhr-b4", "dhuhr-a2"]);
  });
});

describe("applyPendingLogs: sunnah chips", () => {
  const begun = S => +T(S).Dhuhr + 60e3;

  it("validEntry needs a chip id and a boolean on", () => {
    expect(validEntry(chipE("dhuhr-b4", true))).toBe(true);
    expect(validEntry(chipE("dhuhr-b4", "yes"))).toBe(false);
    expect(validEntry(chipE("", true))).toBe(false);
    expect(validEntry(chipE("Dhuhr B4", true))).toBe(false);
    const { chip, ...noChip } = chipE("x", true);
    expect(validEntry(noChip)).toBe(false);
  });

  it("ticks and clears a chip as Today would, stamping day.first", () => {
    const S = fresh(), at = begun(S);
    let r = applyPendingLogs(S, [chipE("dhuhr-b4", true, { at })], { now: NOW });
    expect(r.changed).toBe(true);
    expect(store.sunnahDone(S, KEY, "dhuhr-b4")).toBe(true);
    expect(S.days[KEY].first).toBe(at);
    r = applyPendingLogs(S, [chipE("dhuhr-b4", false, { at: at + 1000 })], { seen: r.seen, now: NOW });
    expect(r.changed).toBe(true);
    expect(store.sunnahDone(S, KEY, "dhuhr-b4")).toBe(false);
    // clearing what isn't ticked: a no-op, handled
    r = applyPendingLogs(S, [chipE("dhuhr-a2", false, { at: at + 2000 })], { seen: r.seen, now: NOW });
    expect(r.changed).toBe(false);
    expect(r.applied).toHaveLength(1);
  });

  it("refuses a tick before the prayer began (a clear is always allowed)", () => {
    const S = fresh(), early = +T(S).Dhuhr - 60e3;
    let r = applyPendingLogs(S, [chipE("dhuhr-b4", true, { at: early })], { now: NOW });
    expect(r.refused[0].reason).toBe("notStarted");
    expect(store.sunnahDone(S, KEY, "dhuhr-b4")).toBe(false);
    store.setSunnah(S, KEY, "dhuhr-b4", true, NOW);
    r = applyPendingLogs(S, [chipE("dhuhr-b4", false, { at: early })], { now: NOW });
    expect(r.refused).toEqual([]);
    expect(store.sunnahDone(S, KEY, "dhuhr-b4")).toBe(false);
  });

  it("refuses a chip that isn't that prayer's, and a tick on a missed fard", () => {
    const S = fresh(), at = begun(S);
    let r = applyPendingLogs(S, [chipE("asr-b4", true, { at }), chipE("witr", true, { at: at + 1 }), chipE("nope", true, { at: at + 2 })], { now: NOW });
    expect(r.refused.map(x => x.reason)).toEqual(["mismatch", "mismatch", "mismatch"]);
    expect(r.processed).toHaveLength(3);
    store.setPrayer(S, KEY, "Dhuhr", "missed", NOW);
    r = applyPendingLogs(S, [chipE("dhuhr-b4", true, { at })], { now: NOW });
    expect(r.refused[0].reason).toBe("notAllowed");
  });

  it("Witr: ticked as done, cleared only when done", () => {
    const S = fresh(), at = +T(S).Isha + 60e3;
    const w = (on, o = {}) => chipE("witr", on, { prayer: "Isha", at, ...o });
    let r = applyPendingLogs(S, [w(true)], { now: NOW });
    expect(S.days[KEY].witr).toBe("done");
    r = applyPendingLogs(S, [w(false, { at: at + 1000 })], { seen: r.seen, now: NOW });
    expect(S.days[KEY].witr).toBeUndefined();
    store.setWitr(S, KEY, "madeup", NOW);
    r = applyPendingLogs(S, [w(false, { at: at + 2000 })], { seen: r.seen, now: NOW });
    expect(S.days[KEY].witr).toBe("madeup");
    expect(r.changed).toBe(false);
    // before ʿIshāʾ began: refused
    const S2 = fresh();
    r = applyPendingLogs(S2, [w(true, { at: +T(S2).Isha - 60e3 })], { now: NOW });
    expect(r.refused[0].reason).toBe("notStarted");
    // missed ʿIshāʾ: refused
    store.setPrayer(S2, KEY, "Isha", "missed", NOW);
    r = applyPendingLogs(S2, [w(true)], { now: NOW });
    expect(r.refused[0].reason).toBe("notAllowed");
  });

  it("applies each id once (a replayed queue changes nothing)", () => {
    const S = fresh(), at = begun(S);
    const e = chipE("dhuhr-b4", true, { at });
    const r1 = applyPendingLogs(S, [e, { ...e }], { now: NOW });
    expect(r1.applied).toEqual([e.id]);
    store.setSunnah(S, KEY, "dhuhr-b4", false, NOW); // cleared in the app since
    const r2 = applyPendingLogs(S, [e], { seen: r1.seen, now: NOW });
    expect(r2.changed).toBe(false);
    expect(r2.processed).toEqual([e.id]);
    expect(store.sunnahDone(S, KEY, "dhuhr-b4")).toBe(false);
  });

  it("the fard's Undo never undoes a sunnah tick", () => {
    const S = fresh(), at = begun(S);
    const log = { id: "f1", date: KEY, prayer: "Dhuhr", status: "ontime", at, src: "widget" };
    const tick = chipE("dhuhr-b4", true, { at: at + 1000 });
    const undo = { id: "f2", date: KEY, prayer: "Dhuhr", status: "undo", at: at + 2000, src: "widget" };
    applyPendingLogs(S, [log, tick, undo], { now: NOW });
    expect(S.days[KEY].prayers.Dhuhr).toBeUndefined();
    expect(store.sunnahDone(S, KEY, "dhuhr-b4")).toBe(true);
    // an Undo with only a sunnah tick before it has nothing to undo
    const S2 = fresh();
    const r = applyPendingLogs(S2, [chipE("dhuhr-b4", true, { at }), { ...undo, id: "f3" }], { now: NOW });
    expect(r.refused).toEqual([{ id: "f3", reason: "nothing" }]);
    expect(store.sunnahDone(S2, KEY, "dhuhr-b4")).toBe(true);
  });
});

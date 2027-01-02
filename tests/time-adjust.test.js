// Adjust times (owner, 2 Jan 2027): settings.timeAdjust moves each calculated time by whole minutes (-30..+30) to match
// a local masjid's timetable. Applied in times.js timesFor, so every reader follows: windows, reminders, Ramadan
// suḥūr and ifṭār, the widgets' snapshot, the tasbīh day. The order of the times never changes; the setting syncs
// prayer by prayer; the memo recomputes when it changes.
import { describe, it, expect, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { timesFor, adjustOf, isAdjusted, ADJUST_KEYS, ADJUST_MAX, windowEnd, currentWindow, nextPrayer, ishaBestBefore, madeUpDeadline } from "../src/times.js";
import { setHijriSource } from "../src/hijri.js";
import { planNotifications, RAMADAN_IDS } from "../src/notify.js";
import { buildSnapshot } from "../src/widgets.js";
import { ramadanNow } from "../src/ramadan.js";
import { dayKey as tasbihDayKey } from "../src/tasbih.js";
import { HOME } from "../src/strings.js";
import { addDays } from "../src/util.js";

const mem = {};
globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
const MIN = 60000;
const CHI = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
const st = (timeAdjust, more = {}) => ({ location: CHI, method: "Karachi", madhhab: "hanafi", asr: "hanafi", ...(timeAdjust ? { timeAdjust } : {}), ...more });
const D = new Date(2027, 0, 10);
const fresh = (now = new Date(2027, 0, 1)) => { const S = store.defaultState(now); S.profile.onboarded = true; S.createdKey = "2027-01-01"; S.settings.location = CHI; return S; };

beforeEach(() => { for (const k in mem) delete mem[k]; setHijriSource(() => ({ method: "umalqura" })); });

describe("adjustOf: whole minutes in range, no zeros, only the six times", () => {
  it("validates and clamps", () => {
    expect(adjustOf({})).toEqual({});
    expect(adjustOf({ timeAdjust: null })).toEqual({});
    expect(adjustOf({ timeAdjust: "5" })).toEqual({});
    expect(adjustOf({ timeAdjust: { Fajr: 2, Maghrib: -3, Dhuhr: 0, Asr: 45, Isha: -99, Sunrise: 1.6, Witr: 4, Tahajjud: 2 } }))
      .toEqual({ Fajr: 2, Maghrib: -3, Asr: ADJUST_MAX, Isha: -ADJUST_MAX, Sunrise: 2 });
    expect(adjustOf({ timeAdjust: { Fajr: "2", Asr: NaN, Isha: Infinity } })).toEqual({});
    expect(ADJUST_KEYS).toEqual(["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"]);
    expect(isAdjusted(st())).toBe(false);
    expect(isAdjusted(st({ Fajr: 0 }))).toBe(false);
    expect(isAdjusted(st({ Fajr: 1 }))).toBe(true);
  });
  it("normalize keeps the valid part and drops an empty one", () => {
    const S = fresh();
    S.settings.timeAdjust = { Fajr: 2.2, Asr: 40, Dhuhr: 0, bogus: 3 };
    expect(store.normalize(S).settings.timeAdjust).toEqual({ Fajr: 2, Asr: 30 });
    S.settings.timeAdjust = { Dhuhr: 0 };
    expect("timeAdjust" in store.normalize(S).settings).toBe(false);
    expect("timeAdjust" in store.defaultState().settings).toBe(false);
  });
});

describe("timesFor applies the adjustments", () => {
  it("each time moves by its own minutes", () => {
    const base = timesFor(D, st()), adj = { Fajr: 2, Sunrise: -1, Dhuhr: 5, Asr: -4, Maghrib: 3, Isha: 30 };
    const t = timesFor(D, st(adj));
    for (const k of ADJUST_KEYS) expect((t[k] - base[k]) / MIN).toBe(adj[k]);
  });
  it("nothing adjusted: the calculated times, unchanged", () => {
    const a = timesFor(D, st()), b = timesFor(D, st({}));
    for (const k of ADJUST_KEYS) expect(+b[k]).toBe(+a[k]);
  });
  it("the memo recomputes when the adjustments change, and goes back on reset", () => {
    const s = st();
    const base = timesFor(D, s).Fajr;
    s.timeAdjust = { Fajr: 5 };
    expect((timesFor(D, s).Fajr - base) / MIN).toBe(5);
    s.timeAdjust = { Fajr: 6 };
    expect((timesFor(D, s).Fajr - base) / MIN).toBe(6);
    s.timeAdjust.Fajr = -7; // changed in place (the sheet's steppers): still recomputed
    expect((timesFor(D, s).Fajr - base) / MIN).toBe(-7);
    delete s.timeAdjust;
    expect(+timesFor(D, s).Fajr).toBe(+base);
  });
  it("applied after Umm al-Qura's Ramadan ʿIshāʾ (Maghrib + 120 min)", () => {
    const d = new Date(2027, 1, 10); // a night of Ramadan 1448 (Umm al-Qura)
    const base = timesFor(d, st(null, { method: "UmmAlQura" }));
    expect((base.Isha - base.Maghrib) / MIN).toBe(120);
    const t = timesFor(d, st({ Isha: 10, Maghrib: 2 }, { method: "UmmAlQura" }));
    expect((t.Isha - base.Isha) / MIN).toBe(10);
    expect((t.Isha - t.Maghrib) / MIN).toBe(128);
  });
  it("applied after the high-latitude rule", () => {
    const LON = { lat: 51.51, lng: -0.13, label: "London", source: "city" };
    const d = new Date(2027, 5, 21);
    const base = timesFor(d, { ...st(), location: LON }), t = timesFor(d, { ...st({ Fajr: 3, Isha: -4 }), location: LON });
    expect((t.Fajr - base.Fajr) / MIN).toBe(3);
    expect((t.Isha - base.Isha) / MIN).toBe(-4);
  });
});

describe("the order is kept", () => {
  // 65.5° N in June with the middle-of-the-night rule: ʿIshāʾ is only about half an hour after Maghrib
  const NORTH = { lat: 65.5, lng: 18, label: "North", source: "city" };
  const s = ta => ({ location: NORTH, method: "MuslimWorldLeague", madhhab: "hanafi", asr: "hanafi", highLat: "middle", ...(ta ? { timeAdjust: ta } : {}) });
  const d = new Date(2027, 5, 21);
  it("a time never comes before the one before it (it stays a minute after)", () => {
    const base = timesFor(d, s());
    expect((base.Isha - base.Maghrib) / MIN).toBeLessThan(60);
    const t = timesFor(d, s({ Maghrib: 30, Isha: -30 }));
    expect((t.Maghrib - base.Maghrib) / MIN).toBe(30);
    expect(t.Isha - t.Maghrib).toBe(MIN);
    for (let i = 1; i < ADJUST_KEYS.length; i++) expect(+t[ADJUST_KEYS[i]]).toBeGreaterThan(+t[ADJUST_KEYS[i - 1]]);
  });
  it("Fajr before sunrise, whatever the steppers say", () => {
    const t = timesFor(D, st({ Fajr: 30, Sunrise: -30 }));
    expect(+t.Sunrise).toBeGreaterThan(+t.Fajr);
    const many = timesFor(D, st({ Dhuhr: 30, Asr: -30, Maghrib: -30, Isha: -30 }));
    for (let i = 1; i < ADJUST_KEYS.length; i++) expect(+many[ADJUST_KEYS[i]]).toBeGreaterThan(+many[ADJUST_KEYS[i - 1]]);
  });
  it("ʿIshāʾ never goes past the next (adjusted) Fajr", () => {
    const LON = { lat: 51.51, lng: -0.13, label: "London", source: "city" };
    const m = ta => ({ location: LON, method: "Karachi", madhhab: "hanafi", asr: "hanafi", highLat: "middle", ...(ta ? { timeAdjust: ta } : {}) });
    const d2 = new Date(2027, 5, 21), base = timesFor(d2, m()), nb = timesFor(addDays(d2, 1), m());
    expect(Math.abs(base.Isha - nb.Fajr)).toBeLessThan(2 * MIN); // the middle of the night: they meet
    const t = timesFor(d2, m({ Isha: 20 })), n = timesFor(addDays(d2, 1), m({ Isha: 20 }));
    expect(+t.Isha).toBeLessThanOrEqual(+n.Fajr);
    expect(+t.Isha).toBeGreaterThan(+t.Maghrib);
  });
});

describe("every reader follows", () => {
  const adj = { Fajr: 7, Sunrise: -2, Dhuhr: 4, Asr: 3, Maghrib: 5, Isha: 6 };
  it("windows: windowEnd, currentWindow, nextPrayer, ʿIshāʾ best before, the make-up deadline", () => {
    const b = timesFor(D, st()), a = timesFor(D, st(adj)), next = timesFor(addDays(D, 1), st(adj));
    expect(+windowEnd(D, "Fajr", st(adj))).toBe(+a.Sunrise);
    expect(+windowEnd(D, "Asr", st(adj))).toBe(+a.Maghrib);
    expect(+windowEnd(D, "Isha", st(adj))).toBe(+next.Fajr);
    // between the calculated Maghrib and the adjusted one: still ʿAsr's time
    const mid = new Date(+b.Maghrib + 2 * MIN);
    expect(currentWindow(mid, st()).p).toBe("Maghrib");
    expect(currentWindow(mid, st(adj))).toMatchObject({ p: "Asr", end: a.Maghrib });
    expect(nextPrayer(mid, st(adj))).toMatchObject({ p: "Maghrib", time: a.Maghrib });
    expect(+madeUpDeadline(D, st(adj))).toBe(+next.Fajr);
    const best = ishaBestBefore(D, st(adj));
    expect(+best).toBe(+a.Maghrib + (next.Fajr - a.Maghrib) / 2);
  });
  it("prayer reminders and their ends", () => {
    const S = fresh(D);
    Object.assign(S.settings, { prayerAlerts: true, preQada: true, leadMin: 15, timeAdjust: adj });
    const now = new Date(+D + 60 * MIN), a = timesFor(D, S.settings);
    const list = planNotifications(S, now);
    const at = id => list.find(n => n.id === id);
    // slot 0 (today): 1000 + pi begins, 2000 + pi "ends in 15 min" (pi: Fajr 0, Zuhr 1, ʿAsr 2, Maghrib 3, ʿIshāʾ 4)
    expect(+at(1001).at).toBe(+a.Dhuhr);
    expect(+at(1003).at).toBe(+a.Maghrib);
    expect(+at(1004).at).toBe(+a.Isha);
    expect(+at(2000).at).toBe(+a.Sunrise - 15 * MIN);
    expect(at(1002).end).toBe(+a.Maghrib);
  });
  it("Ramadan: ifṭār at the adjusted Maghrib, suḥūr by the adjusted Fajr (and its margin)", () => {
    const d = new Date(2027, 1, 12), S = fresh(new Date(2027, 1, 1));
    S.settings.timeAdjust = adj;
    const a = timesFor(d, S.settings), tt = timesFor(addDays(d, 1), S.settings);
    const iftar = planNotifications(S, new Date(+d + 60 * MIN)).find(n => n.id === RAMADAN_IDS.iftar);
    expect(+iftar.at).toBe(+a.Maghrib);
    const before = new Date(+a.Fajr - 12 * MIN);
    expect(ramadanNow(before, { fajr: a.Fajr, maghrib: a.Maghrib, nextFajr: tt.Fajr, margin: 10 })).toMatchObject({ phase: "suhoor", at: new Date(+a.Fajr - 10 * MIN) });
  });
  it("the widgets' snapshot carries the adjusted times (the native widgets read only these)", () => {
    const S = fresh(D);
    S.settings.timeAdjust = adj;
    const snap = buildSnapshot(S, new Date(+D + 12 * 60 * MIN)), a = timesFor(D, S.settings);
    const today = snap.days.find(x => x.times && x.times.Fajr && new Date(x.times.Fajr).getDate() === D.getDate());
    for (const k of ADJUST_KEYS) expect(today.times[k]).toBe(+a[k]);
  });
  it("the tasbīh day turns at the adjusted Fajr", () => {
    const S = fresh(D);
    const b = timesFor(D, S.settings);
    S.settings.timeAdjust = { Fajr: 10 };
    const at = new Date(+b.Fajr + 5 * MIN); // after the calculated Fajr, before the adjusted one
    expect(tasbihDayKey(S, at)).toBe("2027-01-09");
    delete S.settings.timeAdjust;
    expect(tasbihDayKey(S, at)).toBe("2027-01-10");
  });
  it("the Today footer says adjusted", () => {
    expect(HOME.chipLegendFoot("Chicago", "Karachi", "Hanafi", false, true)).toBe("Chicago · Karachi · Hanafi ʿAsr · adjusted");
    expect(HOME.chipLegendFoot("Chicago", "Karachi", "Hanafi", false)).toBe("Chicago · Karachi · Hanafi ʿAsr");
  });
});

describe("sync: prayer by prayer", () => {
  const clone = x => JSON.parse(JSON.stringify(x));
  const sync = (mine, theirs, was) => store.mergeStates(mine, theirs, { base: store.syncBase(was) });
  it("Fajr changed on one phone, Maghrib on the other: both stay", () => {
    const cloud = fresh(); cloud.updatedAt = 1000;
    const A = clone(cloud), B = clone(cloud);
    A.settings.timeAdjust = { Fajr: 2 }; A.updatedAt = 2000;
    B.settings.timeAdjust = { Maghrib: 3 }; B.updatedAt = 3000;
    for (const m of [sync(A, B, cloud), sync(B, A, cloud)]) expect(m.settings.timeAdjust).toEqual({ Fajr: 2, Maghrib: 3 });
  });
  it("Reset all on one phone: gone on both", () => {
    const cloud = fresh(); cloud.updatedAt = 1000; cloud.settings.timeAdjust = { Fajr: 2, Isha: -1 };
    const A = clone(cloud), B = clone(cloud);
    delete A.settings.timeAdjust; A.updatedAt = 2000;
    for (const m of [sync(A, B, cloud), sync(B, A, cloud)]) expect(adjustOf(m.settings)).toEqual({});
  });
  it("the same prayer on both: the later save wins", () => {
    const cloud = fresh(); cloud.updatedAt = 1000;
    const A = clone(cloud), B = clone(cloud);
    A.settings.timeAdjust = { Fajr: 2 }; A.updatedAt = 2000;
    B.settings.timeAdjust = { Fajr: 4 }; B.updatedAt = 3000;
    for (const m of [sync(A, B, cloud), sync(B, A, cloud)]) expect(m.settings.timeAdjust).toEqual({ Fajr: 4 });
  });
});

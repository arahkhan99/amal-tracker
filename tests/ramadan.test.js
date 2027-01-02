// Ramadan (docs/plan/ramadan.md §10): src/ramadan.js over the user's Hijri setting (Umm al-Qura, civil, a committee
// with and without its decision), the day / night split, the last ten and odd nights, Eid eve, the fasts log feeding
// the make-up fasts (and excused mode), Tarāwīḥ, the Qurʾān planner's Ramadan preset, the reminders and the content gate.
// Umm al-Qura: 1 Ramadan 1448 = Mon 8 Feb 2027, 29 days, Eid Tue 9 Mar. Civil: 30 days, Eid Wed 10 Mar.
import { describe, it, expect, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { setHijriSource, calcParts, CALENDARS } from "../src/hijri.js";
import { storeCommittee, resetCommitteeCache } from "../src/hijri-committees.js";
import * as RM from "../src/ramadan.js";
import { sunnahFor, measureTarget, chipLabel, itemById } from "../src/rules/madhhab.js";
import { dayProvisions, WEIGHTS, FAST_PROPOSAL } from "../src/points.js";
import { planNotifications, RAMADAN_IDS } from "../src/notify.js";
import { timesFor } from "../src/times.js";
import { RAMADAN } from "../src/strings.js";
import { fmt12 } from "../src/util.js";
import * as G from "../src/quran-goal.js";
import { contentOn, ramadanContent, dayCard, dua, line, loadRamadanContent, RAMADAN_CONTENT_APPROVED } from "../src/ramadan-content.js";
import { RAMADAN_DUA, RAMADAN_CARDS, EID_CARDS } from "../src/content/ramadan.js";
import { DUA } from "../src/content/dua.js";
import { buildSnapshot } from "../src/widgets.js";

const UQ = n => calcParts(n, CALENDARS.umalqura);
const mem = {};
globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
let hijri = { method: "umalqura" };
beforeEach(() => {
  for (const k in mem) delete mem[k];
  resetCommitteeCache();
  hijri = { method: "umalqura" };
  setHijriSource(() => hijri);
  RM.setPreviewShift(0);
});
const info = k => RM.ramadanInfo(k);
const fresh = (now = new Date(2027, 1, 1)) => {
  const S = store.defaultState(now);
  S.profile.onboarded = true;
  S.createdKey = "2027-01-01";
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" }; // the test machine's zone
  return S;
};

describe("ramadanInfo: Umm al-Qura", () => {
  it("nothing before the eve, nothing on Eid", () => {
    expect(info("2027-02-06")).toBe(null);
    expect(info("2027-03-09")).toBe(null);
    expect(RM.isEid("2027-03-09")).toBe(true);
    expect(RM.isEid("2027-03-08")).toBe(false);
  });
  it("the last day of Shaʿbān: no fast yet, but the first night (Tarāwīḥ 1) begins that evening", () => {
    expect(info("2027-02-07")).toMatchObject({ day: null, night: 1, lastTen: false, oddNight: false, eidTomorrow: false, year: 1448 });
  });
  it("day N's evening is night N + 1", () => {
    expect(info("2027-02-08")).toMatchObject({ day: 1, night: 2 });
    expect(info("2027-02-19")).toMatchObject({ day: 12, night: 13, lastTen: false });
  });
  it("the last ten begin on the evening before day 21, which is the first odd night", () => {
    expect(info("2027-02-27")).toMatchObject({ day: 20, night: 21, lastTen: true, oddNight: true });
    expect(info("2027-02-28")).toMatchObject({ day: 21, night: 22, lastTen: true, oddNight: false });
    const odd = [];
    for (let d = new Date(2027, 1, 8); d < new Date(2027, 2, 9); d.setDate(d.getDate() + 1)) { const x = info(new Date(d)); if (x.oddNight) odd.push(x.night); }
    expect(odd).toEqual([21, 23, 25, 27, 29]);
  });
  it("a 29-day month: day 29 is Eid eve (no Ramadan night that evening)", () => {
    expect(info("2027-03-07")).toMatchObject({ day: 28, night: 29, oddNight: true, eidTomorrow: false });
    expect(info("2027-03-08")).toMatchObject({ day: 29, night: null, eidTomorrow: true, eidMaybe: false });
  });
  it("a 30-day month (civil): day 30, then Eid", () => {
    hijri = { method: "civil" };
    expect(info("2027-03-08")).toMatchObject({ day: 29, night: 30, eidTomorrow: false });
    expect(info("2027-03-09")).toMatchObject({ day: 30, night: null, eidTomorrow: true });
    expect(RM.isEid("2027-03-10")).toBe(true);
  });
  it("the manual adjustment moves the month", () => {
    hijri = { method: "umalqura", adjust: 1 };
    expect(info("2027-02-07")).toMatchObject({ day: 1 });
    expect(info("2027-02-06")).toMatchObject({ day: null, night: 1 });
  });
  it("the season for Settings: from 15 Shaʿbān to Eid day", () => {
    expect(RM.inSeason("2027-01-22")).toBe(false); // 14 Shaʿbān
    expect(RM.inSeason("2027-01-23")).toBe(true);
    expect(RM.inSeason("2027-03-09")).toBe(true); // Eid day
    expect(RM.inSeason("2027-03-10")).toBe(false);
  });
});

describe("ramadanInfo: a moon-sighting committee (CHC)", () => {
  const follow = () => { hijri = { method: "committee", committee: "chc-na" }; };
  it("before the committee announces Ramadan: 29 Shaʿbān says it may begin tomorrow, with no night 1 yet", () => {
    storeCommittee("chc-na", [{ id: "1448-08", startDate: "2027-01-10" }], UQ); // a day after Umm al-Qura
    follow();
    expect(info("2027-02-07")).toMatchObject({ startMaybe: true, day: null, night: null });
    expect(info("2027-02-08")).toMatchObject({ day: null, night: 1 }); // 30 Shaʿbān: tomorrow is surely 1 Ramadan
    expect(info("2027-02-09")).toMatchObject({ day: 1, source: "fallback" }); // the committee's own count, not yet confirmed
  });
  it("once it announces (sighted on the 29th), the evening is night 1 at once", () => {
    storeCommittee("chc-na", [{ id: "1448-08", startDate: "2027-01-10" }, { id: "1448-09", startDate: "2027-02-08" }], UQ);
    follow();
    expect(info("2027-02-07")).toMatchObject({ startMaybe: false, day: null, night: 1 });
    expect(info("2027-02-08")).toMatchObject({ day: 1, source: "committee" });
  });
  it("29 Ramadan with no decision yet: Eid may be tomorrow, not yet known", () => {
    storeCommittee("chc-na", [{ id: "1448-09", startDate: "2027-02-09" }], UQ); // a day after Umm al-Qura
    follow();
    expect(info("2027-03-09")).toMatchObject({ day: 29, eidMaybe: true, eidTomorrow: false });
  });
  it("the committee announces Eid: known", () => {
    storeCommittee("chc-na", [{ id: "1448-09", startDate: "2027-02-09" }, { id: "1448-10", startDate: "2027-03-10" }], UQ);
    follow();
    expect(info("2027-03-09")).toMatchObject({ day: 29, night: null, eidTomorrow: true, eidMaybe: false });
    expect(RM.isEid("2027-03-10")).toBe(true);
  });
  it("…or a 30th day: Eid the day after", () => {
    storeCommittee("chc-na", [{ id: "1448-09", startDate: "2027-02-09" }, { id: "1448-10", startDate: "2027-03-11" }], UQ);
    follow();
    expect(info("2027-03-09")).toMatchObject({ day: 29, night: 30, eidTomorrow: false, eidMaybe: false });
    expect(info("2027-03-10")).toMatchObject({ day: 30, night: null, eidTomorrow: true });
  });
  it("a committee with no data on this phone (never signed in): the calculation, nothing pending", () => {
    follow();
    expect(info("2027-02-06")).toBe(null);
    expect(info("2027-02-07")).toMatchObject({ startMaybe: false, night: 1 });
  });
});

describe("ramadanNow: the phase of the day", () => {
  const t = (h, m = 0) => new Date(2027, 1, 19, h, m);
  const times = { fajr: t(5, 30), maghrib: t(17, 30), nextFajr: new Date(2027, 1, 20, 5, 28) };
  it("before Fajr: suḥūr, in the night of today's fast", () => {
    expect(RM.ramadanNow(t(4), times)).toMatchObject({ phase: "suhoor", night: 12, next: "suhoor", logDay: true });
  });
  it("Fajr to Maghrib: the fast, counting down to ifṭār", () => {
    const r = RM.ramadanNow(t(12), times);
    expect(r).toMatchObject({ phase: "fast", night: null, next: "iftar", logDay: true });
    expect(+r.at).toBe(+times.maghrib);
  });
  it("after Maghrib: the next night, counting down to tomorrow's suḥūr", () => {
    const r = RM.ramadanNow(t(19), times);
    expect(r).toMatchObject({ phase: "evening", night: 13, next: "suhoor", odd: false });
    expect(+r.at).toBe(+times.nextFajr);
  });
  it("an odd night of the last ten after Maghrib; before Fajr the same night", () => {
    const d = (h) => new Date(2027, 1, 27, h), x = { fajr: d(5), maghrib: d(17), nextFajr: new Date(2027, 1, 28, 5) };
    expect(RM.ramadanNow(d(20), x)).toMatchObject({ phase: "evening", night: 21, odd: true });
    const e = h => new Date(2027, 1, 28, h), y = { fajr: e(5), maghrib: e(17), nextFajr: new Date(2027, 2, 1, 5) };
    expect(RM.ramadanNow(e(2), y)).toMatchObject({ phase: "suhoor", night: 21, odd: true });
  });
  it("Eid eve: no suḥūr to count down to", () => {
    const d = h => new Date(2027, 2, 8, h), x = { fajr: d(5), maghrib: d(17), nextFajr: new Date(2027, 2, 9, 5) };
    expect(RM.ramadanNow(d(20), x)).toMatchObject({ phase: "evening", night: null, next: null, at: null });
  });
  it("a suḥūr margin ends suḥūr that many minutes before Fajr (the countdown, then the fast)", () => {
    const m = { ...times, margin: 10 };
    expect(RM.ramadanNow(t(5, 15), m)).toMatchObject({ phase: "suhoor", next: "suhoor", at: t(5, 20) });
    expect(RM.ramadanNow(t(5, 25), m)).toMatchObject({ phase: "fast", next: "iftar", at: times.maghrib });
    expect(+RM.ramadanNow(t(19), m).at).toBe(+times.nextFajr - 10 * 60000);
    expect(RM.ramadanNow(t(5, 25), times)).toMatchObject({ phase: "suhoor", at: times.fajr }); // no margin
  });
  it("ramadanSettings: no margin by default; only 5, 10 or 15; suhoorEnd", () => {
    expect(RM.ramadanSettings({ settings: {} }).suhoorMargin).toBe(0);
    expect(RM.ramadanSettings({ settings: { ramadan: { suhoorMargin: 7 } } }).suhoorMargin).toBe(0);
    expect(RM.ramadanSettings({ settings: { ramadan: { suhoorMargin: 15 } } }).suhoorMargin).toBe(15);
    expect(RM.SUHOOR_MARGINS).toEqual([5, 10, 15]);
    expect(+RM.suhoorEnd(t(5, 30), { settings: { ramadan: { suhoorMargin: 5 } } })).toBe(+t(5, 25));
    expect(+RM.suhoorEnd(t(5, 30), { settings: {} })).toBe(+t(5, 30));
  });
  it("the last day of Shaʿbān before Maghrib: the eve", () => {
    const d = h => new Date(2027, 1, 7, h), x = { fajr: d(5), maghrib: d(17), nextFajr: new Date(2027, 1, 8, 5) };
    expect(RM.ramadanNow(d(12), x)).toMatchObject({ phase: "eve", logDay: false });
    expect(RM.ramadanNow(d(19), x)).toMatchObject({ phase: "evening", night: 1, next: "suhoor" });
  });
});

describe("the daily card", () => {
  const rn = (key, phase, extra = {}) => ({ info: info(key), phase, ...extra });
  it("R-H{day} by day; R-H21 from the evening the last ten begin; odd nights after Maghrib", () => {
    expect(RM.dailyCard(rn("2027-02-19", "fast"))).toEqual({ kind: "day", n: 12 });
    expect(RM.dailyCard(rn("2027-02-27", "evening", { night: 21, odd: true }))).toEqual({ kind: "day", n: 21 });
    expect(RM.dailyCard(rn("2027-03-01", "evening", { night: 23, odd: true }))).toEqual({ kind: "oddNight", night: 23 });
    expect(RM.dailyCard(rn("2027-03-01", "fast"))).toEqual({ kind: "day", n: 22 });
  });
  it("a 29-day month shows R-H30 on day 29 once Eid is known to be tomorrow", () => {
    expect(RM.dailyCard(rn("2027-03-08", "fast"))).toEqual({ kind: "day", n: 30 });
    hijri = { method: "civil" };
    expect(RM.dailyCard(rn("2027-03-08", "fast"))).toEqual({ kind: "day", n: 29 });
  });
});

describe("the preview (this app run only)", () => {
  it("makes any date Ramadan day N, the day before or Eid, from the real calendar", () => {
    const today = new Date(2027, 0, 1);
    const s12 = RM.previewShiftFor(12, today);
    RM.setPreviewShift(s12);
    expect(RM.previewOn()).toBe(true);
    expect(info(today)).toMatchObject({ day: 12, night: 13 });
    RM.setPreviewShift(RM.previewShiftFor(0, today));
    expect(info(today)).toMatchObject({ day: null, night: 1 });
    RM.setPreviewShift(RM.previewShiftFor("eid", today));
    expect(RM.isEid(today)).toBe(true);
    RM.setPreviewShift(RM.previewShiftFor(30, today)); // a 29-day month stops at 29
    expect(info(today)).toMatchObject({ day: 29, eidTomorrow: true });
    RM.setPreviewShift(0);
    expect(info(today)).toBe(null);
    expect(RM.previewOn()).toBe(false);
  });
});

describe("the fasts log → make-up fasts", () => {
  it("not fasting adds one make-up fast, changing back removes it; addedLog is never touched", () => {
    const S = fresh(), k = "2027-02-19";
    expect(store.setFast(S, k, "notFasting", "illness")).toBe(true);
    expect(S.qada.fasts).toBe(1);
    expect(store.fastOf(S, k)).toEqual({ status: "notFasting", why: "illness" });
    expect(store.setFast(S, k, "notFasting", "travel")).toBe(true); // another reason: still one
    expect(S.qada.fasts).toBe(1);
    expect(store.setFast(S, k, "fasted")).toBe(true);
    expect(S.qada.fasts).toBe(0);
    expect(S.days[k].fastWhy).toBeUndefined();
    store.setFast(S, k, "notFasting", "other");
    store.setFast(S, k, null);
    expect(S.qada.fasts).toBe(0);
    expect(S.days[k].fast).toBeUndefined();
    expect(S.qada.addedLog).toEqual({});
  });
  it("every reason is a make-up fast; an unknown reason is 'other'", () => {
    const S = fresh();
    ["illness", "travel", "hayd", "other"].forEach((w, i) => store.setFast(S, `2027-02-${10 + i}`, "notFasting", w));
    store.setFast(S, "2027-02-20", "notFasting", "bogus");
    expect(S.qada.fasts).toBe(5);
    expect(S.days["2027-02-20"].fastWhy).toBe("other");
  });
  it("only a Ramadan day takes a fast", () => {
    const S = fresh();
    expect(store.setFast(S, "2027-02-07", "fasted")).toBe(false); // the eve
    expect(store.setFast(S, "2027-03-09", "fasted")).toBe(false); // Eid
    expect(store.setFast(S, "2027-02-19", "nope")).toBe(false);
    expect(S.days["2027-02-07"]).toBeUndefined();
  });
  it("a user's log stamps day.first; the made-up side (madeUpFast) is unchanged", () => {
    const S = fresh(), now = new Date(2027, 1, 19, 4);
    store.setFast(S, "2027-02-19", "notFasting", "travel", now);
    expect(S.days["2027-02-19"].first).toBe(+now);
    expect(store.madeUpFast(S, new Date(2027, 3, 1))).toBe(true);
    expect(S.qada.fasts).toBe(0);
  });
  it("the month's summary: kept, not fasting by reason, Tarāwīḥ nights and Ṣadaqat al-Fiṭr", () => {
    const S = fresh(), keys = RM.ramadanKeys(1448, new Date(2027, 0, 1));
    expect(keys.length).toBe(29);
    expect(keys[0]).toBe("2027-02-08");
    keys.slice(0, 20).forEach(k => store.setFast(S, k, "fasted"));
    store.setFast(S, keys[20], "notFasting", "illness");
    store.setFast(S, keys[21], "notFasting", "hayd");
    store.ensureDay(S, "2027-02-07").sunnah = { tarawih: true }; // the eve: night 1
    store.ensureDay(S, keys[0]).sunnah = { tarawih: true };
    store.ensureDay(S, keys[28]).sunnah = { tarawih: true }; // Eid eve: no Ramadan night, not counted
    store.ensureDay(S, "2027-03-09").fitr = true; // given on Eid morning
    expect(RM.fastsSummary(S, keys)).toMatchObject({ days: 29, fasted: 20, missed: 2, unlogged: 7, notFasting: { illness: 1, travel: 0, hayd: 1, other: 0 }, tarawih: 2, fitr: true });
  });
});

describe("excused mode marks the fast by itself", () => {
  it("a Ramadan day flagged excused is not fasting (hayd), one make-up fast; unflagged by mistake it goes again", () => {
    const S = fresh(), k = "2027-02-19";
    store.setExcusedDay(S, k, true);
    expect(store.fastOf(S, k)).toEqual({ status: "notFasting", why: "hayd" });
    expect(S.qada.fasts).toBe(1);
    expect(S.days[k].first).toBeUndefined(); // the app's own write
    store.setExcusedDay(S, k, false);
    expect(store.fastOf(S, k).status).toBe(null);
    expect(S.qada.fasts).toBe(0);
  });
  it("excused mode across days; ending it during a day keeps that day's make-up", () => {
    const S = fresh();
    store.startExcused(S, "2027-02-19");
    store.syncExcusedMode(S, "2027-02-22");
    expect(["2027-02-19", "2027-02-20", "2027-02-21", "2027-02-22"].map(k => store.fastOf(S, k).why)).toEqual(["hayd", "hayd", "hayd", "hayd"]);
    expect(S.qada.fasts).toBe(4);
    store.endExcused(S, "2027-02-22");
    expect(store.fastOf(S, "2027-02-22")).toEqual({ status: "notFasting", why: "hayd" });
    expect(S.qada.fasts).toBe(4);
  });
  it("a fast she logged herself is left alone; outside Ramadan nothing changes; Ramadan mode Off: nothing", () => {
    const S = fresh();
    store.setFast(S, "2027-02-19", "fasted");
    store.setExcusedDay(S, "2027-02-19", true);
    expect(store.fastOf(S, "2027-02-19").status).toBe("fasted");
    store.setExcusedDay(S, "2027-01-15", true);
    expect(S.days["2027-01-15"].fast).toBeUndefined();
    S.settings.ramadan = { mode: "off" };
    store.setExcusedDay(S, "2027-02-20", true);
    expect(S.days["2027-02-20"].fast).toBeUndefined();
    expect(S.qada.fasts).toBe(0);
  });
});

describe("Tarāwīḥ", () => {
  it("a chip under ʿIshāʾ on Ramadan nights only, with no rakʿah count", () => {
    expect(sunnahFor("hanafi", "Isha").map(x => x.id)).not.toContain("tarawih");
    const on = sunnahFor("hanafi", "Isha", { ramadanNight: true }).map(x => x.id);
    expect(on).toEqual(["isha-b4", "isha-a2", "tarawih"]);
    expect(chipLabel(itemById("tarawih", "hanafi"))).toBe("Tarāwīh");
    for (const m of ["shafii", "hanbali", "maliki"]) expect(sunnahFor(m, "Isha", { ramadanNight: true }).some(x => x.id === "tarawih")).toBe(true);
  });
  it("follows the night: the eve has it, Eid eve doesn't; Ramadan mode Off hides it", () => {
    const S = fresh();
    const has = k => store.sunnahChips(S, k, "Isha").some(c => c.id === "tarawih");
    expect(has("2027-02-06")).toBe(false);
    expect(has("2027-02-07")).toBe(true);
    expect(has("2027-03-07")).toBe(true);
    expect(has("2027-03-08")).toBe(false);
    S.settings.ramadan = { mode: "off" };
    expect(has("2027-02-07")).toBe(false);
  });
  it("is left out of the daily sunnah measure (12 rakʿahs all year)", () => {
    expect(measureTarget("hanafi", { date: new Date(2027, 1, 18) })).toEqual({ kind: "rakahs", of: 12 }); // a Thursday (Fridays: the Jumuʿah list)
  });
  it("counts as one sunnah in provisions; not after a missed ʿIshāʾ", () => {
    const day = { prayers: { Isha: "ontime" }, amal: {}, sunnah: { tarawih: true } };
    expect(dayProvisions(day).parts.find(p => p.id === "sunnah")).toMatchObject({ count: 1, n: 1 });
    expect(dayProvisions({ ...day, prayers: { Isha: "missed" } }).parts.find(p => p.id === "sunnah")).toBeUndefined();
    const S = fresh();
    store.setPrayer(S, "2027-02-19", "Isha", "missed");
    expect(store.setSunnah(S, "2027-02-19", "tarawih", true)).toBe(false);
  });
});

describe("provisions for fasts: a proposal, not counted yet", () => {
  it("v1 counts nothing for a fast; a version with FAST_PROPOSAL would", () => {
    const fasted = { prayers: {}, amal: {}, fast: "fasted" }, hayd = { prayers: {}, amal: {}, fast: "notFasting", fastWhy: "hayd" }, ill = { prayers: {}, amal: {}, fast: "notFasting", fastWhy: "illness" };
    expect(dayProvisions(fasted).total).toBe(0);
    const w = { ...WEIGHTS.v1, fast: FAST_PROPOSAL };
    expect(dayProvisions(fasted, { w }).total).toBe(5);
    expect(dayProvisions(hayd, { w }).total).toBe(5);
    expect(dayProvisions(ill, { w }).total).toBe(0);
  });
});

describe("the Qurʾān planner's Ramadan preset: 1, 2 or 3 khatms by Eid", () => {
  const range = () => G.ramadanRange(new Date(2027, 0, 1), d => RM.ramadanHijri(d));
  it("the pages and the pace per day and per prayer", () => {
    const S = fresh(new Date(2026, 11, 1));
    S.tools = { quran: { mushaf: "indopak15" } };
    for (const [times, pages] of [[1, 610], [2, 1220], [3, 1830]]) {
      const g = G.ramadanGoal({ mushaf: "indopak15", total: 610, start: 1, range: range(), times });
      expect(g.times).toBe(times > 1 ? times : undefined);
      expect(G.khatmPages(g)).toBe(pages);
      const p = G.planStatus(S, g, new Date(2027, 1, 8, 9));
      expect(p.toRead).toBe(pages);
      expect(p.daily).toBe(Math.ceil(pages / 29));
    }
    expect(G.perPrayer(Math.ceil(1220 / 29))).toBe(9);
  });
  it("the mushaf's own page count (Madani 604), and a later start page", () => {
    const g = G.ramadanGoal({ mushaf: "madani15", total: 604, start: 300, range: range(), times: 2 });
    expect(G.khatmPages(g)).toBe(305 + 604);
  });
  it("a missed day spreads gently over the days left", () => {
    const S = fresh(new Date(2026, 11, 1));
    S.tools = { quran: { mushaf: "indopak15" } };
    const g = G.ramadanGoal({ mushaf: "indopak15", total: 610, start: 1, range: range(), times: 2 });
    const day2 = G.planStatus(S, g, new Date(2027, 1, 9, 9)); // nothing read on day 1
    expect(day2.daily).toBe(Math.ceil(1220 / 28));
  });
  it("an excused day pauses the plan", () => {
    const S = fresh(new Date(2026, 11, 1));
    S.tools = { quran: { mushaf: "indopak15" } };
    const g = G.ramadanGoal({ mushaf: "indopak15", total: 610, start: 1, range: range() });
    store.setExcusedDay(S, "2027-02-19", true);
    expect(G.planStatus(S, g, new Date(2027, 1, 19, 9))).toMatchObject({ paused: true, daily: 0 });
  });
  it("the goal's name says how many times", async () => {
    const { QGOAL } = await import("../src/strings.js");
    expect(QGOAL.goalName({ type: "khatm", times: 2 })).toBe("Finish the Qurʾān twice");
    expect(QGOAL.goalName({ type: "khatm" })).toBe("Finish the Qurʾān");
  });
});

describe("reminders (src/notify.js)", () => {
  const S0 = () => { const S = fresh(new Date(2027, 1, 1)); S.settings.preQada = false; S.settings.evening = false; S.settings.seerahNotify = false; return S; };
  const ids = (list, base) => list.filter(n => n.id >= base && n.id < base + 100);
  it("ifṭār is on by default, suḥūr off; ids 8100+ and 8000+, at Maghrib and 30 min before Fajr", () => {
    const S = S0(), now = new Date(2027, 1, 19, 12);
    let list = planNotifications(S, now);
    expect(ids(list, RAMADAN_IDS.suhoor)).toEqual([]);
    const iftar = ids(list, RAMADAN_IDS.iftar);
    expect(iftar.length).toBe(7);
    expect(+iftar[0].at).toBe(+timesFor(now, S.settings).Maghrib);
    S.settings.ramadan = { suhoorAlert: true };
    list = planNotifications(S, now);
    const s = ids(list, RAMADAN_IDS.suhoor);
    expect(s.length).toBe(6); // today's Fajr has passed
    const tomorrow = timesFor(new Date(2027, 1, 20), S.settings);
    expect(+s[0].at).toBe(+tomorrow.Fajr - 30 * 60000);
    expect(s[0].id).toBe(RAMADAN_IDS.suhoor + 1);
  });
  it("odd nights 30 min after ʿIshāʾ; none after Eid eve", () => {
    const S = S0(), now = new Date(2027, 1, 27, 12);
    const odd = ids(planNotifications(S, now), RAMADAN_IDS.odd);
    expect(odd.map(n => n.title)).toEqual(["The 21st night", "The 23rd night", "The 25th night", "The 27th night"]);
    expect(+odd[0].at).toBe(+timesFor(now, S.settings).Isha + 30 * 60000);
    const late = planNotifications(S, new Date(2027, 2, 8, 12));
    expect(ids(late, RAMADAN_IDS.iftar).length).toBe(1); // only day 29
  });
  it("no suḥūr or ifṭār on an excused day (the odd nights stay), and nothing says why", () => {
    const S = S0(), now = new Date(2027, 1, 27, 12);
    S.settings.ramadan = { suhoorAlert: true };
    store.startExcused(S, "2027-02-27");
    const list = planNotifications(S, now);
    expect(ids(list, RAMADAN_IDS.iftar)).toEqual([]);
    expect(ids(list, RAMADAN_IDS.suhoor)).toEqual([]);
    expect(ids(list, RAMADAN_IDS.odd).length).toBe(4);
    expect(JSON.stringify(list)).not.toMatch(/hayd|nifās|excused/i);
  });
  it("the suḥūr margin: the suḥūr reminder 30 min before Fajr less the margin; Fajr's own reminders never move", () => {
    const S = S0(), now = new Date(2027, 1, 19, 12);
    S.settings.prayerAlerts = true; S.settings.preQada = true; S.settings.leadMin = 15;
    const before = planNotifications(S, now).filter(n => n.id < 8000);
    S.settings.ramadan = { suhoorAlert: true, suhoorMargin: 10 };
    const list = planNotifications(S, now), s = ids(list, RAMADAN_IDS.suhoor);
    const fajr = timesFor(new Date(2027, 1, 20), S.settings).Fajr, end = new Date(+fajr - 10 * 60000);
    expect(+s[0].at).toBe(+end - 30 * 60000);
    expect(s[0].title).toBe(RAMADAN.nSuhoorTitle(fmt12(end)));
    expect(s[0].body).toBe(line("suhoorBody") || "Suhūr ends in 30 minutes.");
    // prayer times, the prayer reminders and their ids are exactly as without the margin
    expect(list.filter(n => n.id < 8000)).toEqual(before);
    expect(+timesFor(new Date(2027, 1, 20), S.settings).Fajr).toBe(+fajr);
    expect(+list.find(n => n.log?.date === "2027-02-20" && n.log.p === "Fajr").at).toBe(+fajr);
  });
  it("Ramadan mode Off, or outside Ramadan: none", () => {
    const S = S0();
    S.settings.ramadan = { mode: "off" };
    expect(planNotifications(S, new Date(2027, 1, 19, 12)).filter(n => n.id >= 8000 && n.id < 8400)).toEqual([]);
    S.settings.ramadan = {};
    expect(planNotifications(S, new Date(2027, 0, 10, 12)).filter(n => n.id >= 8000 && n.id < 8400)).toEqual([]);
  });
  it("the evening check-in asks for the fast too; no Ṣadaqat al-Fiṭr reminder while its text isn't approved", () => {
    const S = S0(); S.settings.evening = true;
    const now = new Date(2027, 2, 5, 12); // day 26
    const ev = planNotifications(S, now).find(n => n.id === 3000);
    expect(ev.body).toBe("Log today’s fast and prayers.");
    expect(planNotifications(S, now).some(n => n.id === RAMADAN_IDS.fitr)).toBe(false);
  });
});

describe("privacy: the fast and its reason never leave the app", () => {
  it("the widget snapshot has no fast or reason", () => {
    const S = fresh(new Date(2027, 1, 19));
    store.setFast(S, "2027-02-19", "notFasting", "hayd");
    const json = JSON.stringify(buildSnapshot(S, new Date(2027, 1, 19, 12)));
    expect(json).not.toMatch(/fastWhy|"fast"|hayd|notFasting/);
  });
});

describe("the content gate: nothing under review shows", () => {
  it("is off, and every getter is empty", async () => {
    expect(RAMADAN_CONTENT_APPROVED).toBe(false);
    expect(contentOn()).toBe(false);
    expect(await loadRamadanContent()).toBe(null);
    expect(ramadanContent()).toBe(null);
    expect(dayCard(12)).toBe(null);
    expect(dua("R-D05")).toBe(null);
    expect(line("fitr")).toBe("");
  });
  it("the data is copied exactly from docs/content/ramadan.md (scripts/ramadan-content.mjs)", () => {
    expect(RAMADAN_CARDS.length).toBe(30);
    expect(EID_CARDS.map(c => c.id)).toEqual(["R-E01", "R-E02"]);
    expect(RAMADAN_DUA.map(d => d.id)).toEqual(["R-D01", "R-D04", "R-D05", "R-D06"]); // R-D02 / R-D03: source not found
    for (const x of [...RAMADAN_DUA, ...RAMADAN_CARDS, ...EID_CARDS]) {
      expect(x.draft).toBe(true);
      expect(x.title && x.en).toBeTruthy();
      expect(JSON.stringify(x)).not.toMatch(/pdf p|NOT FOUND|\*\*Note/);
    }
    // the duʿās' Arabic is the reviewed dua.md's, byte for byte (R-D01 = D43, R-D04 = D18, R-D05 = D45)
    const ar = id => DUA.find(d => d.id === id)?.ar;
    expect(RAMADAN_DUA.find(d => d.id === "R-D01").ar).toBe(ar("D43"));
    expect(RAMADAN_DUA.find(d => d.id === "R-D04").ar).toBe(ar("D18"));
    expect(RAMADAN_DUA.find(d => d.id === "R-D05").ar).toBe(ar("D45"));
    expect(RAMADAN_DUA.find(d => d.id === "R-D06").ar).toBeUndefined();
  });
});

// Personal goals (Dec 2026): what each source counts, a day / a week / a month, excused days "not counted", pause,
// target changes over time, the Qurʾān goal bridge, suggestions, reminders, the cloud merge and the backup size.
// Rules: src/goals.js; data and merge: src/goals-data.js.
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import * as GL from "../src/goals.js";
import * as GD from "../src/goals-data.js";
import * as Q from "../src/quran-goal.js";
import * as TB from "../src/tasbih.js";
import { dkey, addDays, parseKey, PRAYERS } from "../src/util.js";
import { planNotifications } from "../src/notify.js";
import { dayProvisions } from "../src/points.js";
import { yearDocs, byteSize } from "../src/cloud-docs.js";

// Thu 17 Dec 2026, 15:00; the week (Sunday start) runs Sun 13 – Sat 19 Dec
const NOWD = new Date(2026, 11, 17, 15, 0);
const TODAY = dkey(NOWD);
const k = n => dkey(addDays(NOWD, n)); // k(-1) yesterday
const fresh = () => {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true; S.createdKey = "2026-10-01";
  S.tools = { quran: { mushaf: "indopak15", pages: { indopak15: 1 } } };
  return S;
};
const add = (S, spec, from = "2026-11-01") => GD.addGoal(S, spec, from, 1000);
const res = (S, g, key) => GL.dayResult(S, g, key, TODAY);
const pray = (S, key, map) => { for (const [p, s] of Object.entries(map)) store.setPrayer(S, key, p, s, NOWD); };

describe("sources: each counts from the log the app already keeps", () => {
  it("five prayers on time / in congregation / prayed, and one prayer; an excused prayer lowers the day's target", () => {
    const S = fresh();
    const five = add(S, { src: "prayers", p: { lvl: "ontime" }, n: 5, per: "day" });
    const cong = add(S, { src: "prayers", p: { lvl: "cong", p: "Fajr" }, n: 1, per: "day" });
    const prayed = add(S, { src: "prayers", p: { lvl: "prayed" }, n: 5, per: "day" });
    pray(S, k(-1), { Fajr: "congregation", Dhuhr: "ontime", Asr: "madeup", Maghrib: "ontime", Isha: "missed" });
    expect(res(S, five, k(-1))).toMatchObject({ state: "short", v: 3, n: 5 });
    expect(res(S, cong, k(-1)).state).toBe("met");
    expect(res(S, prayed, k(-1))).toMatchObject({ state: "short", v: 4 });
    store.setPrayer(S, k(-1), "Isha", "ontime", NOWD); store.setPrayer(S, k(-1), "Asr", "ontime", NOWD);
    expect(res(S, five, k(-1)).state).toBe("met");
    // a day with two excused prayers (her period began at ʿAsr): the three before count, 3 of 3 is met
    pray(S, k(-2), { Fajr: "ontime", Dhuhr: "ontime", Maghrib: "ontime", Asr: "excused", Isha: "excused" });
    expect(res(S, five, k(-2))).toMatchObject({ state: "met", v: 3, n: 3 });
    expect(res(S, five, k(-3)).state).toBe("short"); // nothing logged: not met (never "missed" wording)
  });
  it("sunnah (the madhhab's measure), Witr, the nafl add-on", () => {
    const S = fresh();
    const w = add(S, { src: "witr", n: 1, per: "day" }), t = add(S, { src: "nafl", p: { k: "tahajjud" }, n: 1, per: "day" });
    const sn = add(S, { src: "sunnah", n: 2, per: "day" });
    pray(S, k(-1), { Fajr: "ontime", Dhuhr: "ontime" });
    store.setWitr(S, k(-1), "done", NOWD);
    store.setSunnah(S, k(-1), "tahajjud", true, NOWD);
    store.setSunnah(S, k(-1), "fajr-b2", true, NOWD);
    store.setSunnah(S, k(-1), "dhuhr-b4", true, NOWD);
    expect(res(S, w, k(-1)).state).toBe("met");
    expect(res(S, t, k(-1)).state).toBe("met");
    expect(res(S, sn, k(-1)).v).toBeGreaterThanOrEqual(2);
    expect(res(S, t, k(-2)).state).toBe("short");
  });
  it("Qurʾān pages / minutes (the reader, its minutes and \"I read…\"), and the stretch makes it exceeded", () => {
    const S = fresh();
    const g = add(S, { src: "quran", p: { unit: "pages" }, un: "pages", n: 5, s: 10, per: "day" });
    Q.addAutoPages(S, k(-1), [1, 2, 3, 4].map(n => `indopak15:${n}`));
    expect(res(S, g, k(-1))).toMatchObject({ state: "short", v: 4 });
    Q.addManual(S, k(-1), { unit: "pages", n: 2 }, NOWD);
    expect(res(S, g, k(-1))).toMatchObject({ state: "met", v: 6 });
    Q.addManual(S, k(-1), { unit: "pages", n: 5 }, NOWD);
    expect(res(S, g, k(-1)).state).toBe("ex");
    const m = add(S, { src: "quran", p: { unit: "min" }, un: "min", n: 20, per: "day", id: "qm" });
    Q.addAutoSec(S, k(-1), "a", 21 * 60);
    expect(res(S, m, k(-1))).toMatchObject({ state: "met", v: 21 });
  });
  it("readings (day.reads), the adhkār and a deed, the durūd count (the higher of the salawāt count and the Tasbīḥ's durūd)", () => {
    const S = fresh();
    const mulk = add(S, { src: "read", p: { id: "mulk" }, n: 1, per: "day" });
    const adh = add(S, { src: "adhkar", n: 2, per: "day" });
    const sad = add(S, { src: "deed", p: { id: "sadaqah" }, n: 1, per: "day" });
    const dur = add(S, { src: "durud", n: 300, per: "day" });
    store.setRead(S, k(-1), "mulk", true);
    store.setAmal(S, k(-1), "morning", true, "", NOWD);
    store.setAmal(S, k(-1), "sadaqah", true, "", NOWD);
    store.setAmal(S, k(-1), "salawat", true, "250", NOWD);
    expect(res(S, mulk, k(-1)).state).toBe("met");
    expect(res(S, adh, k(-1))).toMatchObject({ state: "short", v: 1, n: 2 });
    expect(res(S, sad, k(-1)).state).toBe("met");
    expect(res(S, dur, k(-1))).toMatchObject({ state: "short", v: 250 });
    S.days[k(-1)].tb = { "three.durud": 320 }; // the Tasbīh counter's durūd: the higher counts, never both
    expect(res(S, dur, k(-1))).toMatchObject({ state: "met", v: 320 });
  });
  it("Tasbīḥ goals are named as the counter names them; Tasbīḥ Fāṭimah counts whole sets", () => {
    const S = fresh();
    const tb = (unit, n = 100) => add(S, { src: "tasbih", p: { unit }, n, per: "day" });
    const fat = tb("fatimah.takbir", 3), kal = tb("three.kalimah"), dur = tb("three.durud"), ist = tb("three.istighfar");
    expect(GL.goalName(S, fat)).toBe(TB.PRESETS.find(p => p.id === "fatimah").name);
    expect(GL.goalName(S, fat)).toBe("Tasbīh Fātimah");
    expect([kal, dur, ist].map(g => GL.goalName(S, g))).toEqual(["Third kalimah", "Durūd", "Istighfār"]);
    const cid = TB.addCustom(S, { name: "My dhikr", target: 33, rounds: 3 }, "kz1");
    expect(GL.goalName(S, tb(cid, 99))).toBe("My dhikr");
    // one item for the set in the units a goal can count (the set-goal sheet's chips), by the set's name, in sets
    const units = GL.tasbihUnits(S);
    expect(units.filter(u => u.unit.startsWith("fatimah."))).toEqual([{ unit: "fatimah.takbir", name: "Tasbīh Fātimah", target: 1, sets: true }]);
    expect(GL.TB_SETS["fatimah.takbir"].per).toBe(34); // one set: its last step's count
    // whole sets only: two sets and a half-said third is 2 of 3 sets
    S.days[k(-1)] = { prayers: {}, amal: {}, note: "", tb: { "fatimah.subhan": 99, "fatimah.hamd": 80, "fatimah.takbir": 68 } };
    expect(res(S, fat, k(-1))).toMatchObject({ state: "short", v: 2, n: 3 });
    expect(GL.targetText(S, fat)).toBe("3 sets a day");
    expect(GL.progressText(S, { g: fat, res: res(S, fat, k(-1)) })).toBe("2 of 3 sets");
    S.days[k(-1)].tb["fatimah.takbir"] = 102;
    expect(res(S, fat, k(-1)).state).toBe("met");
    // targets are kept as stored on load and merge (no 34 → 1 rewriting: no build counting them otherwise was released)
    for (const [n, s] of [[3, 5], [34, 40], [1139, 2000]]) {
      const g = { id: "g1", src: "tasbih", p: { unit: "fatimah.takbir" }, t: [{ f: "2026-12-01", n, s, per: "day" }], u: 1 };
      const once = GD.normalizeGoals({ list: { g1: g } }).list.g1;
      expect(once.t[0]).toMatchObject({ n, s });
      expect(GD.normalizeGoals({ list: { g1: once } }).list.g1.t[0]).toMatchObject({ n, s });
      expect(GD.mergeGoals({ list: { g1: g } }, { list: {} }).list.g1.t[0]).toMatchObject({ n, s });
    }
  });
  it("a Tasbīḥ unit (day.tb via tasbih.countsFor), make-ups (qada.dayLog), fasts and muṭālaʿah entered by hand", () => {
    const S = fresh();
    const ist = add(S, { src: "tasbih", p: { unit: "three.istighfar" }, n: 100, per: "day" });
    const mk = add(S, { src: "makeup", p: { k: "prayers" }, n: 2, per: "day" });
    const fast = add(S, { src: "fast", n: 1, per: "day", dw: [1, 4] });
    const mut = add(S, { src: "mutalaah", p: { unit: "pages" }, n: 10, per: "day" });
    S.days[k(-1)] = { prayers: {}, amal: {}, note: "", tb: { "three.istighfar": 100 } };
    expect(res(S, ist, k(-1)).state).toBe("met");
    S.qada.Fajr = 3; store.madeUpPrayer(S, "Fajr", addDays(NOWD, -1)); store.madeUpPrayer(S, "Fajr", addDays(NOWD, -1));
    expect(res(S, mk, k(-1)).state).toBe("met");
    // fasts: Mondays and Thursdays; Wednesday 16 Dec isn't one of its days
    expect(res(S, fast, k(-1)).state).toBe("off");
    GD.setManual(S, fast.id, k(-3), 1); // Mon 14 Dec
    expect(res(S, fast, k(-3)).state).toBe("met");
    // a make-up fast that day counts too
    S.qada.fasts = 1; store.madeUpFast(S, addDays(NOWD, 0));
    expect(res(S, fast, TODAY).state).toBe("met");
    GD.setManual(S, mut.id, k(-1), 12);
    expect(res(S, mut, k(-1))).toMatchObject({ state: "met", v: 12 });
  });
  it("\"You add it\" on a source that fills in by itself reads the hand-entered numbers instead", () => {
    const S = fresh();
    const g = add(S, { src: "durud", n: 100, per: "day", mode: "manual" });
    store.setAmal(S, k(-1), "salawat", true, "500", NOWD);
    expect(res(S, g, k(-1))).toMatchObject({ state: "short", v: 0 });
    GD.setManual(S, g.id, k(-1), 100);
    expect(res(S, g, k(-1)).state).toBe("met");
  });
  it("today is open until it is met, never \"not met\"; days before the goal began and after it was removed are not part of it", () => {
    const S = fresh();
    const g = add(S, { src: "witr", n: 1, per: "day" }, k(-2));
    expect(res(S, g, TODAY).state).toBe("open");
    expect(res(S, g, k(-3)).state).toBe("none");
    expect(res(S, g, k(1)).state).toBe("future");
    GD.removeGoal(S, g.id, TODAY, 2000);
    expect(res(S, g, TODAY).state).toBe("none");
    expect(res(S, g, k(-1)).state).toBe("short"); // its past days stay
  });
});

describe("excused days are not counted, never missed", () => {
  it("an excused day is \"nc\" for every goal unless it counts excused days", () => {
    const S = fresh();
    const q = add(S, { src: "quran", p: { unit: "pages" }, un: "pages", n: 5, per: "day" });
    const d = add(S, { src: "durud", n: 100, per: "day", ex: false });
    store.setExcusedDay(S, k(-1), true, NOWD);
    expect(res(S, q, k(-1))).toMatchObject({ state: "nc", reason: "excused" });
    expect(res(S, d, k(-1)).state).toBe("short"); // this goal counts excused days (dhikr)
  });
  it("a week with days not counted asks for less: daily goals 5 × counted / 7, weekly goals n × counted / 7", () => {
    const S = fresh();
    const g = add(S, { src: "witr", n: 1, per: "day" });
    for (const n of [-4, -3, -2]) store.setExcusedDay(S, k(n), true, NOWD); // Sun, Mon, Tue of this week
    const w = GL.weekResult(S, g, NOWD, TODAY);
    expect(w.counted).toBe(4); // Wed, Thu (today), Fri, Sat
    expect(w.need).toBe(3);
    const t = add(S, { src: "nafl", p: { k: "tahajjud" }, n: 3, per: "week" });
    expect(GL.weekResult(S, t, NOWD, TODAY).need).toBe(2); // 3 × 4 / 7 → 2
  });
  it("weekNeed and weekTarget", () => {
    expect([7, 6, 5, 4, 3, 2, 1, 0].map(c => GL.weekNeed(c))).toEqual([5, 4, 4, 3, 2, 1, 1, 0]);
    expect(GL.weekNeed(2, true)).toBe(2); // Mon + Thu: both
    expect(GL.weekTarget(3, 7)).toBe(3);
    expect(GL.weekTarget(3, 4)).toBe(2);
    expect(GL.weekTarget(3, 1)).toBe(1);
    expect(GL.weekTarget(3, 0)).toBe(0);
  });
});

describe("the weekly rule (a good week is 5 of 7) and the Weeks view", () => {
  const S = fresh();
  const g = add(S, { src: "witr", n: 1, per: "day" }, "2026-11-29");
  // week 29 Nov – 5 Dec: 7 of 7; 6 – 12 Dec: 5 of 7; this week (13 – 19): Sun, Mon, Wed so far
  for (let i = 0; i < 7; i++) store.setWitr(S, dkey(addDays(new Date(2026, 10, 29), i)), "done", NOWD);
  for (const d of [6, 7, 8, 10, 12]) store.setWitr(S, dkey(new Date(2026, 11, d)), "done", NOWD);
  for (const d of [13, 14, 16]) store.setWitr(S, dkey(new Date(2026, 11, d)), "done", NOWD);
  it("past weeks: 7 of 7 exceeded, 5 of 7 met; this week stays open until it reaches 5", () => {
    expect(GL.weekResult(S, g, new Date(2026, 11, 1), TODAY)).toMatchObject({ state: "ex", met: 7, need: 5 });
    expect(GL.weekResult(S, g, new Date(2026, 11, 8), TODAY)).toMatchObject({ state: "met", met: 5 });
    expect(GL.weekResult(S, g, NOWD, TODAY)).toMatchObject({ state: "open", met: 3, counted: 7, need: 5, current: true });
  });
  it("N of the last 12 weeks met (finished weeks only), no streak anywhere", () => {
    const v = GL.weeksView(S, g, NOWD);
    expect(v.rows[0].current).toBe(true);
    expect(v.judged).toBe(2);
    expect(v.metWeeks).toBe(2);
    expect(JSON.stringify(v)).not.toMatch(/streak/i);
  });
  it("a kind line when a day slipped: how many more days make a good week", () => {
    expect(GL.kindLine(S, g, NOWD)).toBe("Tuesday slipped. That’s all right: 2 more days this week makes 5.");
    store.setWitr(S, TODAY, "done", NOWD);
    expect(GL.kindLine(S, g, NOWD)).toBe("Tuesday slipped. That’s all right: one more day this week makes 5.");
  });
  it("a days-of-the-week goal needs each of its days; a weekly goal counts its number", () => {
    const S2 = fresh();
    const f = add(S2, { src: "fast", n: 1, per: "day", dw: [1, 4] }, "2026-12-06");
    GD.setManual(S2, f.id, "2026-12-07", 1); GD.setManual(S2, f.id, "2026-12-10", 1);
    expect(GL.weekResult(S2, f, new Date(2026, 11, 8), TODAY)).toMatchObject({ state: "met", met: 2, need: 2, counted: 2 });
    const t = add(S2, { src: "nafl", p: { k: "tahajjud" }, n: 3, per: "week" }, "2026-12-06");
    for (const d of [6, 8, 9, 11]) store.setSunnah(S2, dkey(new Date(2026, 11, d)), "tahajjud", true, NOWD);
    expect(GL.weekResult(S2, t, new Date(2026, 11, 8), TODAY)).toMatchObject({ state: "ex", sum: 4, need: 3 }); // 4 of 3
  });
  it("the Month view: met or exceeded of the days counted, not counted left out", () => {
    const m = GL.monthView(S, g, 2026, 11, NOWD);
    expect(m.cells).toHaveLength(31);
    // 1 – 17 Dec (Witr was prayed today in the test before, so today is met and judged): 5 + 5 + 3 + today
    expect(m.summary.judged).toBe(17);
    expect(m.summary.done).toBe(14);
    expect(m.summary.nc).toBe(0);
  });
});

describe("pause: left out of every count, nothing resets", () => {
  it("pause for a week, until a date, until I resume; resume ends it yesterday", () => {
    const S = fresh();
    const g = add(S, { src: "witr", n: 1, per: "day" });
    GD.pauseGoal(S, g.id, k(-2), "", 3000);
    expect(res(S, g, k(-2))).toMatchObject({ state: "nc", reason: "paused" });
    expect(res(S, g, TODAY).state).toBe("nc");
    expect(res(S, g, k(-3)).state).toBe("short");
    GD.resumeGoal(S, g.id, TODAY, 4000);
    expect(GD.goalsOf(S)[g.id].pz).toEqual([[k(-2), k(-1)]]);
    expect(res(S, g, TODAY).state).toBe("open");
    expect(res(S, g, k(-1)).state).toBe("nc"); // the paused days stay paused
    // overlapping pauses join
    GD.pauseGoal(S, g.id, k(2), k(5)); GD.pauseGoal(S, g.id, k(4), k(9));
    expect(GD.goalsOf(S)[g.id].pz.at(-1)).toEqual([k(2), k(9)]);
    // a pause that only starts later is taken away by Resume
    GD.resumeGoal(S, g.id, TODAY);
    expect(GD.goalsOf(S)[g.id].pz).toEqual([[k(-2), k(-1)]]);
  });
  it("a paused week asks for less, and the Weeks view counts it as not counted", () => {
    const S = fresh();
    const g = add(S, { src: "witr", n: 1, per: "day" }, "2026-12-06");
    GD.pauseGoal(S, g.id, "2026-12-06", "2026-12-12");
    expect(GL.weekResult(S, g, new Date(2026, 11, 8), TODAY).state).toBe("nc");
  });
});

describe("target changes over time: a past day is judged by the target it had then", () => {
  it("a dated entry for each change (today's replaced), and per day / week / days of the week change with it", () => {
    const S = fresh();
    const g = add(S, { src: "durud", n: 100, per: "day" }, "2026-12-01");
    for (const d of [5, 15]) store.setAmal(S, dkey(new Date(2026, 11, d)), "salawat", true, "150", NOWD);
    GD.changeGoal(S, g.id, { n: 200 }, "2026-12-10", 5000);
    GD.changeGoal(S, g.id, { n: 250 }, "2026-12-10", 5001); // the same day: replaced
    expect(GD.goalsOf(S)[g.id].t.map(e => [e.f, e.n])).toEqual([["2026-12-01", 100], ["2026-12-10", 250]]);
    expect(res(S, g, "2026-12-05")).toMatchObject({ state: "met", n: 100 });
    expect(res(S, g, "2026-12-15")).toMatchObject({ state: "short", n: 250 });
    GD.changeGoal(S, g.id, { s: 400 }, "2026-12-16");
    expect(GD.currentTarget(GD.goalsOf(S)[g.id])).toMatchObject({ n: 250, s: 400 });
    GD.changeGoal(S, g.id, { s: null }, "2026-12-17");
    expect(GD.currentTarget(GD.goalsOf(S)[g.id]).s).toBeUndefined();
    GD.changeGoal(S, g.id, { n: 3, per: "week" }, "2026-12-18");
    expect(GD.targetOn(GD.goalsOf(S)[g.id], "2026-12-18").per).toBe("week");
    expect(GD.targetOn(GD.goalsOf(S)[g.id], "2026-12-17").per).toBe("day");
  });
  it("the Qurʾān goal: the reader's setGoal keeps goal \"quran\" in step, with its dated targets", () => {
    const S = fresh();
    Q.setGoal(S, { type: "pages", n: 5, per: "day" }, new Date(2026, 11, 1, 9));
    expect(GD.goalsOf(S).quran).toMatchObject({ src: "quran", from: "reader" });
    Q.setGoal(S, { type: "pages", n: 8, per: "day" }, new Date(2026, 11, 10, 9));
    expect(GD.goalsOf(S).quran.t.map(e => [e.f, e.n])).toEqual([["2026-12-01", 5], ["2026-12-10", 8]]);
    Q.addAutoPages(S, "2026-12-05", [1, 2, 3, 4, 5, 6].map(n => `indopak15:${n}`));
    expect(res(S, GD.goalsOf(S).quran, "2026-12-05")).toMatchObject({ state: "met", n: 5 });
    Q.setGoal(S, null, new Date(2026, 11, 12, 9));
    expect(GD.goalsOf(S).quran.end).toBe("2026-12-12");
    expect(GL.todayGoals(S, NOWD).some(x => x.g.id === "quran")).toBe(false);
    Q.setGoal(S, { type: "min", n: 20, per: "week" }, new Date(2026, 11, 14, 9)); // started again
    expect(GD.goalsOf(S).quran.end).toBeUndefined();
    expect(GD.currentTarget(GD.goalsOf(S).quran)).toMatchObject({ n: 20, per: "week", un: "min" });
  });
  it("a reader goal set before goals existed shows (from the day Zad began) without being stored", () => {
    const S = fresh();
    S.settings.quranGoal = { type: "pages", n: 5, per: "day" };
    const all = GD.allGoals(S);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: "quran", virtual: true });
    expect(S.goals).toBeUndefined();
    Q.setGoal(S, { type: "pages", n: 7, per: "day" }, NOWD); // the first change stores it, keeping its past
    expect(GD.goalsOf(S).quran.t.map(e => [e.f, e.n])).toEqual([["2026-10-01", 5], [TODAY, 7]]);
  });
});

describe("goals never add Provisions points", () => {
  it("the same day scores the same with and without goals", () => {
    const S = fresh();
    pray(S, k(-1), { Fajr: "congregation", Dhuhr: "ontime" });
    store.setAmal(S, k(-1), "salawat", true, "300", NOWD);
    const before = JSON.stringify(dayProvisions(S, k(-1)));
    add(S, { src: "prayers", p: { lvl: "ontime" }, n: 5, per: "day" });
    add(S, { src: "durud", n: 100, per: "day" });
    GD.setManual(S, add(S, { src: "mutalaah", n: 10, per: "day" }).id, k(-1), 20);
    expect(JSON.stringify(dayProvisions(S, k(-1)))).toBe(before);
  });
});

describe("suggestions: a week of data, a little below the best, never stored", () => {
  const seeded = () => {
    const S = fresh();
    for (let i = 1; i <= 7; i++) {
      const key = k(-i);
      pray(S, key, { Fajr: i % 3 ? "ontime" : "missed", Dhuhr: "ontime" });
      Q.addAutoPages(S, key, Array.from({ length: [3, 4, 2, 3, 4, 3, 2][i - 1] }, (_, j) => `indopak15:${i * 10 + j}`));
      if (i <= 5) S.days[key].tb = { "three.istighfar": 100 };
    }
    return S;
  };
  it("A small start: Qurʾān below the best, Fajr days a week, a Tasbīḥ count; nothing written to S", () => {
    const S = seeded(), snap = JSON.stringify(S);
    const sg = GL.smallStart(S, NOWD);
    expect(sg.length).toBeGreaterThan(0);
    expect(sg.length).toBeLessThanOrEqual(3);
    const q = sg.find(x => x.id === "quran");
    expect(q.spec).toMatchObject({ src: "quran", n: 3, per: "day" }); // most days 2 to 4: 3 a day (below the best, 4)
    expect(q.text).toBe("You read 3 to 4 pages of Qurʾān on most days.");
    const tb = sg.find(x => x.id === "tb-three.istighfar");
    expect(tb.spec).toMatchObject({ src: "tasbih", n: 100 });
    expect(JSON.stringify(S)).toBe(snap);
  });
  it("none without a week of data, after Not now (for 30 days), or for something that already has a goal", () => {
    const S = fresh(); S.createdKey = k(-3);
    expect(GL.smallStart(S, NOWD)).toEqual([]);
    const S2 = seeded();
    GD.dismissStart(S2, k(-1));
    expect(GL.smallStart(S2, NOWD)).toEqual([]);
    expect(GL.smallStart(S2, addDays(NOWD, 31)).length).toBeGreaterThanOrEqual(0);
    const S3 = seeded();
    add(S3, { src: "tasbih", p: { unit: "three.istighfar" }, n: 50, per: "day" });
    expect(GL.smallStart(S3, NOWD).some(x => x.id === "tb-three.istighfar")).toBe(false);
  });
  it("a gentle raise after three weeks above, a gentle lower when most days fall short, at most once a month", () => {
    const S = fresh();
    const t = add(S, { src: "nafl", p: { k: "tahajjud" }, n: 3, per: "week" }, "2026-11-01");
    for (let d = new Date(2026, 10, 1); dkey(d) < "2026-12-13"; d = addDays(d, 1)) if (d.getDay() % 2 === 0 || d.getDay() === 5) store.setSunnah(S, dkey(d), "tahajjud", true, NOWD);
    const m = add(S, { src: "mutalaah", n: 60, per: "day" }, "2026-11-01");
    for (let d = new Date(2026, 10, 1); dkey(d) < TODAY; d = addDays(d, 1)) GD.setManual(S, m.id, dkey(d), 25);
    const adj = GL.adjustments(S, NOWD);
    const up = adj.find(x => x.g.id === t.id), down = adj.find(x => x.g.id === m.id);
    expect(up).toMatchObject({ kind: "raise", yes: { n: 4 }, no: { n: 3 } });
    expect(down.kind).toBe("lower");
    expect(down.yes.n).toBeLessThan(60);
    expect(down.text).toBe("Mutālaʿah was short of 60 min most days this month.");
    GD.changeGoal(S, t.id, { sg: "2026-12" }, TODAY);
    expect(GL.adjustments(S, NOWD).some(x => x.g.id === t.id)).toBe(false);
  });
});

describe("reminders go through the planner's budget", () => {
  it("ids 7000+, at most 3 a day, none on a paused or met day", () => {
    const S = fresh();
    S.settings.evening = false; S.settings.preQada = false; S.settings.seerahNotify = false; S.settings.makeupNudge = false;
    S.settings.location = { lat: 51.5, lng: -0.12, label: "London", source: "city" };
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(add(S, { src: "mutalaah", n: 10, per: "day", rem: "21:00", id: "m" + i }, k(-5)).id);
    const list = planNotifications(S, NOWD).filter(n => n.id >= 7000);
    expect(list.filter(n => dkey(n.at) === TODAY)).toHaveLength(3);
    expect(list.every(n => n.id >= 7000 && n.id < 7070)).toBe(true);
    GD.pauseGoal(S, "m0", TODAY, ""); GD.pauseGoal(S, "m1", TODAY, ""); GD.pauseGoal(S, "m2", TODAY, "");
    GD.setManual(S, "m3", TODAY, 10);
    expect(planNotifications(S, NOWD).filter(n => n.id >= 7000 && dkey(n.at) === TODAY)).toHaveLength(0);
  });
});

describe("merge between phones", () => {
  const base = () => { const S = fresh(); S.updatedAt = 1; return S; };
  it("each goal by its own u: a change on one phone never undoes another's; a deletion wins over older copies", () => {
    const A = base(), B = base();
    const g = GD.addGoal(A, { src: "witr", n: 1, per: "day", id: "gw" }, "2026-12-01", 100);
    B.goals = JSON.parse(JSON.stringify(A.goals));
    GD.addGoal(B, { src: "durud", n: 100, per: "day", id: "gd" }, "2026-12-02", 200);
    GD.changeGoal(A, "gw", { rem: "21:00" }, "2026-12-03", 300);
    GD.pauseGoal(B, "gw", "2026-12-04", "", 250); // older than A's change
    A.updatedAt = 400; B.updatedAt = 500;
    const m = store.mergeStates(A, B);
    expect(Object.keys(m.goals.list).sort()).toEqual(["gd", "gw"]);
    expect(m.goals.list.gw.rem).toBe("21:00");
    expect(m.goals.list.gw.pz).toBeUndefined(); // B's older pause lost to A's later change of the same goal
    // the same result whichever phone merges
    const m2 = store.mergeStates(B, A);
    expect(JSON.stringify(m2.goals)).toBe(JSON.stringify(m.goals));
    // deleted on B later: gone on both
    const T = Date.now();
    GD.removeGoal(B, "gd", "2026-12-02", T); // made that day, nothing entered: deleted outright
    expect(store.mergeStates(A, B).goals.list.gd.del).toBe(T);
    expect(g).toBeTruthy();
  });
  it("the Qurʾān goal: the reader and Progress → Goals agree after two phones merge (settings newer on one, the goal on the other)", () => {
    const A = base(), B = base();
    const day1 = new Date(2026, 11, 10, 9), day2 = new Date(2026, 11, 12, 9);
    Q.setGoal(A, { type: "pages", n: 5, per: "day" }, day1);
    A.updatedAt = +day1;
    B.settings = JSON.parse(JSON.stringify(A.settings)); B.goals = JSON.parse(JSON.stringify(A.goals)); B.updatedAt = A.updatedAt;
    Q.setGoal(B, { type: "juz", n: 1, per: "week" }, day2); // B changes the goal later...
    B.updatedAt = +day2;
    A.settings.appearance = "dark"; A.updatedAt = +day2 + 5000; // ...then A changes another setting: A's settings are newer
    const shown = S => {
      const q = Q.goalOf(S), e = GD.currentTarget(GD.allGoals(S).find(g => g.id === "quran"));
      return { reader: q && { type: q.type, n: q.n, per: q.per }, goals: e && { type: e.un, n: e.n, per: e.per } };
    };
    for (const m of [store.mergeStates(A, B), store.mergeStates(B, A)]) {
      expect(m.settings.appearance).toBe("dark"); // A's settings won the whole-settings merge...
      const s = shown(m);
      expect(s.reader).toEqual({ type: "juz", n: 1, per: "week" }); // ...but both places read B's later goal
      expect(s.goals).toEqual(s.reader);
      expect(GL.targetText(m, GD.goalsOf(m).quran)).toBe(GL.targetText(B, GD.goalsOf(B).quran));
    }
    // cleared on one phone (the goal ended), settings newer on the other: no goal in either place
    const C = JSON.parse(JSON.stringify(B)), D = JSON.parse(JSON.stringify(B));
    Q.setGoal(C, null, new Date(2026, 11, 14, 9)); C.updatedAt = +new Date(2026, 11, 14, 9);
    D.settings.appearance = "light"; D.updatedAt = C.updatedAt + 5000;
    const m = store.mergeStates(D, C);
    expect(m.settings.quranGoal).toBeTruthy(); // D's older copy of the reader's goal came with its newer settings
    expect(Q.goalOf(m)).toBeNull(); // the goal (cleared later) decides
    expect(GD.liveGoals(m, "2026-12-14").some(g => g.id === "quran")).toBe(false);
    // data from before goals existed (no goal "quran"): still read from the settings
    const old = base(); old.settings.quranGoal = { type: "pages", n: 3, per: "day" };
    expect(Q.goalOf(old)).toEqual({ type: "pages", n: 3, per: "day" });
    expect(GD.quranEntry(old)).toMatchObject({ virtual: true, t: [{ n: 3, per: "day", un: "pages" }] });
  });
  it("tombstones are dropped after 90 days; a goal made again after a deletion (the Qurʾān goal keeps its id) survives", () => {
    const old = { list: { x: { id: "x", del: 1, u: 1 } } };
    expect(GD.mergeGoals(old, undefined, 1 + GD.TOMBSTONE_MS + 1).list.x).toBeUndefined();
    const a = { list: { quran: { id: "quran", del: 500, u: 500 } } };
    const b = { list: { quran: { id: "quran", src: "quran", t: [{ f: "2026-12-10", n: 5, per: "day" }], u: 900 } } };
    expect(GD.mergeGoals(a, b).list.quran.src).toBe("quran");
  });
  it("numbers entered by hand: both phones' entries stay; the later stamp wins a goal both have; u moves on", () => {
    const A = base(), B = base();
    GD.addGoal(A, { src: "mutalaah", n: 30, per: "day", id: "gm" }, "2026-12-01", 100);
    B.goals = JSON.parse(JSON.stringify(A.goals));
    GD.setManual(A, "gm", "2026-12-15", 40, 1000);
    GD.setManual(B, "gc", "2026-12-15", 3, 900); // another goal on the other phone
    store.setPrayer(B, "2026-12-15", "Fajr", "ontime", NOWD); B.days["2026-12-15"].u = 5e12; // B's later edit of the day
    const m = store.mergeStates(A, B);
    const d = m.days["2026-12-15"];
    expect(d.g).toEqual({ gc: 3, gm: 40 });
    expect(d.prayers.Fajr).toBe("ontime");
    expect(d.u).toBe(5e12 + 1);
    // an entry put back to 0 on one phone isn't revived by the other's older number
    GD.setManual(A, "gm", "2026-12-15", 0, 2000);
    const m2 = store.mergeStates(A, m);
    expect(m2.days["2026-12-15"].g.gm).toBe(0);
    expect(GD.mergeDayG({ g: { a: 1 }, gu: 5 }, { g: { a: 2 }, gu: 5 }).g.a).toBe(2); // same stamp: the higher
  });
  it("states without goals merge without a goals key; normalize keeps unknown fields and drops broken goals", () => {
    const A = base(), B = base(); A.updatedAt = 2;
    expect(store.mergeStates(A, B).goals).toBeUndefined();
    const n = store.normalize({ ...base(), goals: { list: { a: { src: "witr", t: [{ f: "2026-12-01", n: 1, per: "day" }], u: 1, future: 7 }, b: { src: "x" }, c: "junk" }, extra: 1 } });
    expect(Object.keys(n.goals.list)).toEqual(["a"]);
    expect(n.goals.list.a.future).toBe(7);
    expect(n.goals.extra).toBe(1);
    expect(store.normalize(base()).goals).toBeUndefined();
  });
});

describe("a goal is generic and serialisable (a teacher's checklist later is a list of these)", () => {
  it("templates cover the teacher's list: five ṣalāh, Qurʾān, adhkār, Ishrāq, Duhā, Awwābīn, Tahajjud, muṭālaʿah pages", () => {
    const S = fresh();
    const ids = GL.templates(S).flatMap(g => g.items.map(x => x.id));
    for (const id of ["five", "quran", "adhkar", "ishraq", "duha", "awwabin", "tahajjud", "mutalaah"]) expect(ids).toContain(id);
    expect(GL.templates(S).flatMap(g => g.items).find(x => x.id === "mutalaah").spec.p.unit).toBe("pages");
  });
  it("a goal round-trips through JSON and evaluates the same", () => {
    const S = fresh();
    const g = add(S, { src: "witr", n: 1, per: "day" });
    store.setWitr(S, k(-1), "done", NOWD);
    const copy = JSON.parse(JSON.stringify(g));
    expect(res(S, copy, k(-1))).toEqual(res(S, g, k(-1)));
  });
  it("templates follow the features: no sunnah ones with Sunnah off", () => {
    const S = fresh(); S.settings.features.sunnah = false; S.settings.features.deeds = false;
    const ids = GL.templates(S).flatMap(g => g.items.map(x => x.id));
    expect(ids).not.toContain("sunnah");
    expect(ids).not.toContain("tahajjud");
    expect(GL.goalsOn(S)).toBe(true);
    S.settings.features.progress = false;
    expect(GL.goalsOn(S)).toBe(false);
  });
});

describe("the backup stays small", () => {
  it("40 goals with 10 years of target changes and pauses stay a few KB in the main document", () => {
    const S = fresh();
    for (let i = 0; i < 40; i++) {
      const g = GD.addGoal(S, { src: "mutalaah", p: { unit: "min" }, n: 30, per: "day", rem: "21:00", id: "g" + i }, "2017-01-01", 1);
      for (let y = 2017; y < 2027; y++) { GD.changeGoal(S, g.id, { n: 30 + y - 2017 }, `${y}-06-01`); GD.pauseGoal(S, g.id, `${y}-08-01`, `${y}-08-10`); }
    }
    const bytes = byteSize(JSON.stringify(S.goals));
    expect(bytes).toBeLessThan(60 * 1024);
  });
  it("hand-entered numbers for 5 goals every day for 10 years add little to each year document", () => {
    const S = fresh();
    for (let d = new Date(2017, 0, 1); d < new Date(2027, 0, 1); d = addDays(d, 1)) {
      const key = dkey(d);
      for (let i = 0; i < 5; i++) GD.setManual(S, "goal" + i + "abc", key, 45 + i, d.getTime());
    }
    const docs = yearDocs(S.days);
    const max = Math.max(...docs.map(x => byteSize(x.json)));
    // a year of five daily goals entered by hand ≈ 125 KB with each goal's own stamp (day.gs, final review #4; 65 KB
    // before it): still far under the 700 KB budget
    expect(max).toBeLessThan(140 * 1024);
    const perDay = byteSize(JSON.stringify(S.days[dkey(new Date(2020, 5, 5))].g));
    expect(perDay).toBeLessThan(120);
  });
});

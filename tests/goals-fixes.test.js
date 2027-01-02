// Goals review fixes (1 Jan 2027): a finished "Finish the Qurʾān" plan stops being judged; a goal removed and set again
// doesn't count the gap as "not met"; the forty durūd goal counts only the forty read; Tasbīḥ / durūd templates follow
// the tools that count them. Plus the Year view and the Good deeds pill counting daily goals (today.deedsLine).
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import * as GL from "../src/goals.js";
import * as GD from "../src/goals-data.js";
import * as Q from "../src/quran-goal.js";
import { deedsLine, deedGroups } from "../src/today.js";
import { dkey, addDays } from "../src/util.js";

const NOWD = new Date(2026, 11, 17, 15, 0); // Thu 17 Dec 2026
const TODAY = dkey(NOWD);
const fresh = () => {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true; S.createdKey = "2026-10-01";
  S.tools = { quran: { mushaf: "indopak15", pages: { indopak15: 1 } } };
  return S;
};
const pages = (S, key, from, n) => Q.addAutoPages(S, key, Array.from({ length: n }, (_, i) => `indopak15:${from + i}`));

describe("a finished Finish-the-Qurʾān plan", () => {
  it("days after the last page aren't judged (none, finished); the finishing day asks only for what was left", () => {
    const S = fresh();
    // from page 600 of 610: 11 pages over 10 days (2 a day at first)
    Q.setGoal(S, Q.khatmGoal({ mushaf: "indopak15", start: 600, days: 10 }, new Date(2026, 11, 10, 9)), new Date(2026, 11, 10, 9));
    const g = GD.goalsOf(S).quran;
    expect(GD.currentTarget(g).pl).toEqual({ sk: "2026-12-10", tr: 11 });
    pages(S, "2026-12-10", 600, 8);
    pages(S, "2026-12-11", 608, 3); // the last 3 pages: met, though the first pace was 2 (3 ≥ min(2, 3))
    expect(GL.dayResult(S, g, "2026-12-11", TODAY).state).toBe("met");
    for (const k of ["2026-12-12", "2026-12-15", TODAY]) expect(GL.dayResult(S, g, k, TODAY)).toMatchObject({ state: "none", reason: "finished" });
    const it = GL.todayGoals(S, NOWD).find(x => x.g.id === "quran");
    expect(GL.progressText(S, it)).toBe("Finished");
    expect(GL.deedsGoals(S, NOWD).items.some(x => x.g.id === "quran")).toBe(false);
  });
  it("a plan's last day with only a page left is met with that page", () => {
    const S = fresh();
    Q.setGoal(S, Q.khatmGoal({ mushaf: "indopak15", start: 591, days: 4 }, new Date(2026, 11, 13, 9)), new Date(2026, 11, 13, 9)); // 20 pages, 5 a day
    const g = GD.goalsOf(S).quran;
    pages(S, "2026-12-13", 591, 19);
    pages(S, "2026-12-14", 610, 1);
    expect(GL.dayResult(S, g, "2026-12-14", TODAY)).toMatchObject({ state: "met", n: 1 });
    expect(GL.dayResult(S, g, "2026-12-15", TODAY).state).toBe("none");
  });
  it("an unfinished plan is still judged", () => {
    const S = fresh();
    Q.setGoal(S, Q.khatmGoal({ mushaf: "indopak15", days: 30 }, new Date(2026, 11, 10, 9)), new Date(2026, 11, 10, 9));
    const g = GD.goalsOf(S).quran;
    expect(GL.dayResult(S, g, "2026-12-12", TODAY).state).toBe("short");
  });
});

describe("removed, then set again", () => {
  it("the Qurʾān goal cleared and set again: the gap isn't running (none), the days before keep their target", () => {
    const S = fresh();
    Q.setGoal(S, { type: "pages", n: 5, per: "day" }, new Date(2026, 11, 1, 9));
    pages(S, "2026-12-05", 1, 6);
    Q.setGoal(S, null, new Date(2026, 11, 8, 9));
    Q.setGoal(S, { type: "pages", n: 3, per: "day" }, new Date(2026, 11, 14, 9));
    const g = GD.goalsOf(S).quran;
    expect(g.off).toEqual([["2026-12-08", "2026-12-13"]]);
    expect(GL.dayResult(S, g, "2026-12-05", TODAY).state).toBe("met");
    expect(GL.dayResult(S, g, "2026-12-06", TODAY).state).toBe("short");
    for (const k of ["2026-12-08", "2026-12-10", "2026-12-13"]) expect(GL.dayResult(S, g, k, TODAY).state).toBe("none");
    expect(GL.dayResult(S, g, "2026-12-14", TODAY)).toMatchObject({ state: "short", n: 3 });
    // the gap survives a reload (normalize) and its month counts none of it
    const N = GD.normalizeGoals(JSON.parse(JSON.stringify(S.goals)));
    expect(N.list.quran.off).toEqual([["2026-12-08", "2026-12-13"]]);
    const mv = GL.monthView(S, g, 2026, 11, NOWD);
    expect(mv.cells.filter(c => c.key >= "2026-12-08" && c.key <= "2026-12-13").every(c => c.res.state === "none")).toBe(true);
  });
  it("any goal started again by its id keeps earlier gaps and adds the new one", () => {
    const S = fresh();
    GD.addGoal(S, { id: "gx", src: "witr", n: 1, per: "day" }, "2026-11-01", 1);
    GD.removeGoal(S, "gx", "2026-11-10", 2);
    GD.addGoal(S, { id: "gx", src: "witr", n: 1, per: "day" }, "2026-11-20", 3);
    GD.removeGoal(S, "gx", "2026-12-01", 4);
    GD.addGoal(S, { id: "gx", src: "witr", n: 1, per: "day" }, "2026-12-05", 5);
    expect(GD.goalsOf(S).gx.off).toEqual([["2026-11-10", "2026-11-19"], ["2026-12-01", "2026-12-04"]]);
    expect(GD.offOn(GD.goalsOf(S).gx, "2026-11-15")).toBe(true);
    expect(GD.offOn(GD.goalsOf(S).gx, "2026-11-20")).toBe(false);
  });
});

describe("the forty durūd goal", () => {
  it("counts the forty read (the reader's done mark), not a plain Durūd / Salawāt tick", () => {
    const S = fresh();
    const g = GD.addGoal(S, { src: "read", p: { id: "durud" }, n: 1, per: "day" }, "2026-12-01", 1);
    const key = "2026-12-11";
    store.setRead(S, key, "durud", true); // a Durūd / Salawāt tick writes day.reads.durud too
    S.tools.durud = { "2026-12-04": { read: [1, 2], done: 0 } };
    expect(GL.dayResult(S, g, key, TODAY).state).toBe("short");
    S.tools.durud[key] = { read: Array.from({ length: 40 }, (_, i) => i + 1), done: 1765440000000 };
    expect(GL.dayResult(S, g, key, TODAY).state).toBe("met");
  });
  it("a day older than the reader keeps falls back to the day log with the count of 40", () => {
    const S = fresh();
    const g = GD.addGoal(S, { src: "read", p: { id: "durud" }, n: 1, per: "day" }, "2026-10-01", 1);
    S.tools.durud = { "2026-12-11": { read: [], done: 0 } };
    store.setRead(S, "2026-10-09", "durud", true);
    expect(GL.fortyRead(S, "2026-10-09")).toBe(false);
    store.setAmal(S, "2026-10-09", "salawat", true, "40", NOWD);
    expect(GL.fortyRead(S, "2026-10-09")).toBe(true);
    expect(GL.dayResult(S, g, "2026-10-09", TODAY).state).toBe("met");
  });
});

describe("templates follow the tools that count them", () => {
  const ids = S => GL.templates(S).flatMap(x => x.items.map(i => i.id));
  it("Tasbīḥ needs the Adhkār tool; the durūd count needs something that counts durūd", () => {
    const S = fresh();
    expect(ids(S)).toEqual(expect.arrayContaining(["tasbih", "durud"]));
    S.settings.hiddenTools = ["adhkar"];
    expect(ids(S)).not.toContain("tasbih");
    expect(ids(S)).toContain("durud"); // the forty durūd reader and Good deeds still count durūd
    S.settings.hiddenTools = ["adhkar", "durud"];
    S.settings.features = { ...(S.settings.features || {}), deeds: false };
    expect(GL.durudCountOn(S)).toBe(false);
    expect(ids(S)).not.toContain("durud");
    // nor suggested from the counter's counts
    S.settings.features.deeds = true; S.settings.hiddenTools = ["adhkar"];
    for (let i = 1; i <= 7; i++) { const k = dkey(addDays(NOWD, -i)); S.days[k] = { prayers: {}, amal: {}, note: "", first: 1, tb: { "three.istighfar": 120 } }; }
    expect(GL.smallStart(S, NOWD).some(x => x.spec.src === "tasbih")).toBe(false);
    S.settings.hiddenTools = [];
    expect(GL.smallStart(S, NOWD).some(x => x.spec.src === "tasbih")).toBe(true);
  });
});

describe("the Year view", () => {
  it("12 months, day states, excused days not counted, the summary as the Month view counts", () => {
    const S = fresh();
    const g = GD.addGoal(S, { src: "witr", n: 1, per: "day" }, "2026-12-01", 1);
    store.setWitr(S, "2026-12-02", "done", NOWD);
    store.setWitr(S, "2026-12-03", "done", NOWD);
    S.days["2026-12-04"] = { ...(S.days["2026-12-04"] || { prayers: {}, amal: {}, note: "" }), excused: true };
    const yv = GL.yearView(S, g, 2026, NOWD);
    expect(yv.months).toHaveLength(12);
    const dec = yv.months[11];
    expect(dec.cells).toHaveLength(31);
    const st = k => dec.cells.find(c => c.key === k).state;
    expect(st("2026-12-02")).toBe("met");
    expect(st("2026-12-04")).toBe("nc");
    expect(st("2026-12-05")).toBe("short");
    expect(st(TODAY)).toBe("open");
    expect(st("2026-12-20")).toBe("future");
    expect(yv.months[10].cells.every(c => c.state === "none")).toBe(true);
    const mv = GL.monthView(S, g, 2026, 11, NOWD);
    expect(dec).toMatchObject({ judged: mv.summary.judged, done: mv.summary.done });
    expect(yv.summary).toMatchObject({ judged: 15, done: 2, exceeded: 0 }); // 1–16 Dec less the excused day
  });
  it("a weekly goal counts its weeks", () => {
    const S = fresh();
    const g = GD.addGoal(S, { src: "witr", n: 2, per: "week" }, "2026-11-29", 1);
    store.setWitr(S, "2026-11-30", "done", NOWD); store.setWitr(S, "2026-12-01", "done", NOWD);
    const yv = GL.yearView(S, g, 2026, NOWD);
    expect(yv.summary).toMatchObject({ weeks: 2, metWeeks: 1 }); // 29 Nov – 5 Dec met; 6 – 12 Dec not
  });
});

describe("the Good deeds pill counts daily goals due today, each deed once", () => {
  const on = S => { S.settings.features = { ...(S.settings.features || {}), progress: true, deeds: true }; return S; };
  it("n of m: daily deeds plus daily goals due today; weekly, paused and off-day goals left out", () => {
    const S = on(fresh());
    const base = deedsLine(S, TODAY, NOWD);
    GD.addGoal(S, { src: "witr", n: 1, per: "day" }, "2026-12-01", 1);
    GD.addGoal(S, { src: "prayers", p: { lvl: "ontime" }, n: 5, per: "day" }, "2026-12-01", 1);
    GD.addGoal(S, { src: "nafl", p: { k: "tahajjud" }, n: 3, per: "week" }, "2026-12-01", 1); // weekly
    GD.addGoal(S, { src: "fast", n: 1, per: "day", dw: [1, 4 === NOWD.getDay() ? 1 : 4] }, "2026-12-01", 1); // Mondays (not today: Thursday)
    const p = GD.addGoal(S, { src: "mutalaah", p: { unit: "pages" }, n: 5, per: "day" }, "2026-12-01", 1);
    GD.pauseGoal(S, p.id, TODAY, "");
    let dl = deedsLine(S, TODAY, NOWD);
    expect(dl.goals).toEqual({ done: 0, of: 2 });
    expect(dl.of).toBe(base.of + 2);
    store.setWitr(S, TODAY, "done", NOWD);
    dl = deedsLine(S, TODAY, NOWD);
    expect(dl).toMatchObject({ done: base.done + 1, of: base.of + 2, goals: { done: 1, of: 2 } });
  });
  it("a goal for a deed already counted as a daily deed isn't counted again", () => {
    const S = on(fresh());
    const g = deedGroups(S, TODAY, NOWD);
    const deed = (S.amalList || []).find(a => g.ids.has(a.id) || g.ids.has(store.DEED_ITEM_ID[a.id] || a.id));
    expect(deed).toBeTruthy();
    GD.addGoal(S, { src: "deed", p: { id: deed.id }, n: 1, per: "day" }, "2026-12-01", 1);
    expect(deedsLine(S, TODAY, NOWD).goals.of).toBe(0);
    // not a daily deed any more: the goal counts
    S.settings.dailyDeeds = [];
    expect(deedsLine(S, TODAY, NOWD)).toMatchObject({ of: 1, goals: { of: 1 }, empty: false });
  });
  it("goals off (Progress off): the pill counts daily deeds only", () => {
    const S = on(fresh());
    GD.addGoal(S, { src: "witr", n: 1, per: "day" }, "2026-12-01", 1);
    S.settings.features.progress = false;
    expect(deedsLine(S, TODAY, NOWD).goals.of).toBe(0);
  });
});

describe("goalDeedIds", () => {
  it("maps goals to the Good deeds sheet items they share", () => {
    expect(GL.goalDeedIds({ src: "deed", p: { id: "salawat" } })).toEqual(["durud"]);
    expect(GL.goalDeedIds({ src: "adhkar", p: {} })).toEqual(["morning", "evening"]);
    expect(GL.goalDeedIds({ src: "read", p: { id: "mulk" } })).toEqual(["mulk"]);
    expect(GL.goalDeedIds({ src: "nafl", p: { k: "ishraq" } })).toEqual(["ishraq"]);
    expect(GL.goalDeedIds({ src: "prayers", p: {} })).toEqual([]);
    expect(addDays).toBeTypeOf("function");
  });
});

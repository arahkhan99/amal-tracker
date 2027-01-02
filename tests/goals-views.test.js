// Personal goals on screen: Progress → Goals (the list, A small start, a goal's Weeks and Month), the day sheet, the
// templates and the set-goal sheet, the API other features call (A.openSetGoal), the Good deeds sheet's Goals group,
// and the Qurʾān reader card's "Make this a daily goal".
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";

const S = store.defaultState(new Date(2026, 9, 1));
S.profile.onboarded = true;
S.createdKey = "2026-10-01";
S.tools = { quran: { mushaf: "indopak15", pages: { indopak15: 1 } } };
const NOWD = new Date(2026, 11, 17, 15, 0); // Thursday
const KEY = "2026-12-17";
const sheets = [], toasts = [], fields = {};
const A = {};
let commits = 0;
vi.mock("../src/app.js", () => ({
  S, UI: { view: "progress" }, A, $: () => null, $$: () => [], NOW: () => NOWD, todayKey: () => "2026-12-17",
  onRender() {}, onCommit() {}, commit() { commits++; }, render() {}, go() {}, toast: (m, o) => toasts.push([m, o]), touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet: h => sheets.push(h), closeSheet() {},
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p }));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };
document.getElementById = id => fields[id] || null;
document.querySelectorAll = () => [];

const V = await import("../src/views/goals.js");
const GD = await import("../src/goals-data.js");
const GL = await import("../src/goals.js");
const { _chapters: R } = await import("../src/views/read.js");
const { GOALS: G } = await import("../src/strings.js");
const last = () => sheets[sheets.length - 1];

beforeEach(() => { S.goals = undefined; S.days = {}; delete S.settings.quranGoal; sheets.length = 0; toasts.length = 0; for (const k of Object.keys(fields)) delete fields[k]; });

describe("Progress → Goals", () => {
  it("no goals and no week of logs: a short intro with Choose a goal, and the privacy line once", () => {
    const h = V.goalsChapter();
    expect(h).toContain(G.introTitle);
    expect(h).toContain('onclick="A.glNew()"');
    expect(h.split(G.privacy).length - 1).toBe(1);
  });
  it("A small start from the last 7 days: Accept makes the goal (from: suggest), Not now hides it", () => {
    for (let i = 1; i <= 8; i++) {
      const d = new Date(2026, 11, 17 - i), k = `2026-12-${String(17 - i).padStart(2, "0")}`;
      store.setPrayer(S, k, "Fajr", i % 4 ? "ontime" : "missed", d);
      S.days[k].tb = { "three.istighfar": 100 };
    }
    const h = V.goalsChapter();
    expect(h).toContain(G.smallStart);
    expect(h).toContain("A.glAccept(0)");
    A.glAccept(0);
    expect(GD.allGoals(S)).toHaveLength(1);
    expect(GD.allGoals(S)[0].from).toBe("suggest");
    S.goals = undefined;
    A.glNotNow();
    expect(V.goalsChapter()).not.toContain(G.smallStart);
  });
  it("the list: daily goals with this week's marks, weekly goals with their share, where each was set", () => {
    GD.addGoal(S, { src: "prayers", p: { lvl: "cong", p: "Fajr" }, n: 1, per: "day", id: "gf" }, "2026-12-01");
    GD.addGoal(S, { src: "tasbih", p: { unit: "three.istighfar" }, n: 100, per: "day", from: "tasbih", id: "gt" }, "2026-12-01");
    GD.addGoal(S, { src: "nafl", p: { k: "tahajjud" }, n: 3, per: "week", id: "gn" }, "2026-12-01");
    store.setPrayer(S, KEY, "Fajr", "congregation", NOWD);
    const h = V.goalsChapter();
    expect(h).toContain(G.daily);
    expect(h).toContain(G.weekly);
    expect(h).toContain("A.glOpen('gf')");
    expect(h).toContain("set in Tasbīḥ");
    expect(h).toContain("Congregation · Done");
    expect(h).toContain('class="gm"'); // the marks (shape-first SVG)
    expect(h).not.toMatch(/streak/i);
  });
  it("a goal's page: Weeks first for a daily goal (N of the last weeks), Month one tap away, a day sheet with every goal", () => {
    GD.addGoal(S, { src: "witr", n: 1, per: "day", id: "gw" }, "2026-11-22");
    for (const d of [22, 23, 24, 25, 26, 29, 30]) store.setWitr(S, `2026-11-${d}`, "done", NOWD);
    A.glOpen("gw");
    let h = V.goalsChapter();
    expect(h).toContain("A.glBack()");
    expect(h).toContain(G.view.weeks);
    expect(h).toContain("of the last");
    A.glView("month");
    h = V.goalsChapter();
    expect(h).toContain("December 2026");
    expect(h).toContain("A.glDay('2026-12-01')");
    A.glDay("2026-11-23");
    expect(last()).toContain("Monday 23 November");
    expect(last()).toContain(G.daySub(1, 1, 0));
    A.glBack();
    expect(V.goalsChapter()).toContain("A.glOpen('gw')");
  });
});

describe("making a goal", () => {
  it("the templates, then one set-goal sheet; Add goal saves it with today's date", () => {
    A.glNew();
    expect(last()).toContain(G.groups.prayer);
    expect(last()).toContain("A.glTpl('mutalaah')");
    A.glTpl("mutalaah");
    expect(last()).toContain(G.addGoal);
    expect(last()).toContain(G.desc.mutalaah);
    fields.glN = { value: "15" };
    A.glSave();
    const g = GD.allGoals(S)[0];
    expect(g).toMatchObject({ src: "mutalaah", from: "progress" });
    expect(g.t[0]).toMatchObject({ f: KEY, n: 15, per: "day" });
    expect(toasts.at(-1)[0]).toBe(G.added("Muṭālaʿah"));
  });
  it("the extras: days of the week, You add it, excused days not counted, a reminder; editing adds a dated target", () => {
    S.settings.excusedDays = true;
    A.glNew(); A.glTpl("fast");
    expect(last()).toContain(G.pattern.days);
    expect(last()).toContain(G.excusedLabel);
    A.glSet({ ex: false, rem: "21:00" });
    fields.glRem = { value: "21:00" };
    A.glSave();
    const g = GD.allGoals(S)[0];
    expect(g).toMatchObject({ src: "fast", ex: false, rem: "21:00" });
    expect(g.t[0].dw).toEqual([1, 4]);
    // the same thing again opens its own sheet to change it
    A.glTpl("fast");
    expect(last()).toContain(G.saveGoal);
    expect(last()).toContain(G.removeGoal);
    expect(last()).toContain(G.pauseRow);
  });
  it("API: A.openSetGoal({ source: \"tasbih\", unit, target }) opens it filled in; saving records where it was set", () => {
    A.openSetGoal({ source: "tasbih", unit: "three.istighfar", target: 100 });
    expect(last()).toContain("Istighfār");
    fields.glN = { value: "100" };
    A.glSave();
    const g = GD.allGoals(S)[0];
    expect(g).toMatchObject({ src: "tasbih", p: { unit: "three.istighfar" }, from: "tasbih" });
    expect(V.goalFor(S, "tasbih", { unit: "three.istighfar" }).id).toBe(g.id);
    expect(V.goalLineFor(S, g)).toBe("0 of 100");
  });
  it("Tasbīḥ Fāṭimah from the set-done screen: named as the set, counted in whole sets (its last step's 34 is one set)", () => {
    A.openSetGoal({ source: "tasbih", unit: "fatimah.takbir", target: 34, from: "tasbih" });
    expect(last()).toContain("<h3>Tasbīḥ Fāṭimah</h3>");
    expect(last()).not.toContain("Allāhu akbar"); // neither the title nor a chip names its last step
    expect(last()).toContain('id="glN"');
    expect(last()).toMatch(/value="1"/);
    fields.glN = { value: "1" };
    A.glSave();
    const g = GD.allGoals(S)[0];
    expect(g).toMatchObject({ src: "tasbih", p: { unit: "fatimah.takbir" }, from: "tasbih" });
    expect(g.t[0].n).toBe(1);
    expect(toasts.at(-1)[0]).toBe(G.added("Tasbīḥ Fāṭimah"));
    expect(V.goalLineFor(S, g)).toBe("0 of 1 set");
    S.days[KEY] = { prayers: {}, amal: {}, note: "", tb: { "fatimah.subhan": 33, "fatimah.hamd": 33, "fatimah.takbir": 34 } };
    expect(V.goalLineFor(S, g)).toBe("1 of 1 set");
    expect(V.goalsChapter()).toContain("Tasbīḥ Fāṭimah");
    expect(V.goalsChapter()).not.toContain("Allāhu akbar");
  });
  it("the Qurʾān goal goes through the reader's setGoal (one goal), with a stretch", () => {
    A.openSetGoal({ source: "quran", target: 5 });
    A.glSet({ sOn: true, s: 10 });
    fields.glN = { value: "5" }; fields.glS = { value: "10" };
    A.glSave();
    expect(S.settings.quranGoal).toEqual({ type: "pages", n: 5, per: "day" });
    expect(GD.goalsOf(S).quran.t.at(-1)).toMatchObject({ n: 5, s: 10, un: "pages" });
    expect(GD.goalsOf(S).quran.from).toBe("reader");
  });
  it("pause for a week, resume, and remove (its past days stay; Undo puts it back)", () => {
    GD.addGoal(S, { src: "witr", n: 1, per: "day", id: "gw" }, "2026-12-01");
    A.glPause("gw");
    expect(last()).toContain(G.pauseWeek);
    expect(last()).toContain(G.pauseFoot);
    A.glPauseGo();
    expect(GD.goalsOf(S).gw.pz).toEqual([[KEY, "2026-12-23"]]); // a week: today and the 6 days after (7 days, not 8)
    A.glResume("gw");
    expect(GD.goalsOf(S).gw.pz).toBeUndefined();
    A.glRemove("gw");
    expect(GD.goalsOf(S).gw.end).toBe(KEY);
    expect(toasts.at(-1)[0]).toBe(G.removed);
    toasts.at(-1)[1].undo();
    expect(GD.goalsOf(S).gw.end).toBeUndefined();
  });
});

describe("Today's Good deeds sheet and the readers", () => {
  it("the Goals group: amounts, + 15 min for minutes added by hand, a tick for a fast, This week for weekly goals", () => {
    GD.addGoal(S, { src: "mutalaah", p: { unit: "min" }, n: 60, per: "day", id: "gm" }, "2026-12-01");
    GD.addGoal(S, { src: "fast", n: 1, per: "day", id: "gx" }, "2026-12-01");
    GD.addGoal(S, { src: "nafl", p: { k: "tahajjud" }, n: 3, per: "week", id: "gn" }, "2026-12-01");
    const h = V.goalsDeedsGroup(KEY);
    expect(h).toContain(G.inDeeds);
    expect(h).toContain("A.glAdd('gm',15,'2026-12-17')");
    expect(h).toContain("A.glTick('gx','2026-12-17')");
    expect(h).toContain(G.thisWeek);
    A.glAdd("gm", 15, KEY);
    expect(GD.manualOn(S, "gm", KEY)).toBe(15);
    toasts.at(-1)[1].undo();
    expect(GD.manualOn(S, "gm", KEY)).toBe(0);
    expect(V.goalsDeedsGroup("2026-12-16")).toBe(""); // only today
    S.settings.features.progress = false;
    expect(V.goalsDeedsGroup(KEY)).toBe(""); // goals live in Progress: off with it
    S.settings.features.progress = true;
  });
  it("Read → Qurʾān: \"Make this a daily goal\" opens the goal sheet for the reader's goal", () => {
    const h = R.quran(NOWD);
    expect(h).toContain(G.makeDaily);
    A.qgGoal();
    expect(last()).toContain(G.tpl.quran[0]);
    expect(last()).toContain(G.finishQuran);
  });
});

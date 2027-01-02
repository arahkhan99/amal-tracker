// The Goals home-screen widget (src/goals-widget.js): snapshot.goals, the model the native ports follow, privacy
// ("Show times only", the tasbīḥ "Hide the dhikr name"), the day turning at midnight, and the zad://goals links.
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import * as GD from "../src/goals-data.js";
import { buildGoalsSnapshot, goalsWidgetModel, GOALS_DAYS } from "../src/goals-widget.js";
import { buildSnapshot, snapshotInputSig, parseDeepLink, deepLink } from "../src/widgets.js";
import { dkey, addDays } from "../src/util.js";

const NOWD = new Date(2026, 11, 17, 15, 0); // Thu 17 Dec 2026
const TODAY = dkey(NOWD);
const fresh = () => {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true; S.createdKey = "2026-10-01";
  S.tools = { quran: { mushaf: "indopak15", pages: { indopak15: 1 } } };
  return S;
};
const withGoals = () => {
  const S = fresh();
  GD.addGoal(S, { id: "gf", src: "prayers", p: { lvl: "ontime", p: "Fajr" }, n: 1, per: "day" }, "2026-12-01", 1);
  GD.addGoal(S, { id: "gi", src: "tasbih", p: { unit: "three.istighfar" }, n: 100, per: "day" }, "2026-12-01", 2);
  GD.addGoal(S, { id: "gw", src: "witr", n: 1, per: "day" }, "2026-12-01", 3);
  GD.addGoal(S, { id: "gt", src: "nafl", p: { k: "tahajjud" }, n: 3, per: "week" }, "2026-12-01", 4);
  store.setPrayer(S, TODAY, "Fajr", "ontime", NOWD);
  S.days[TODAY].tb = { "three.istighfar": 40 };
  return S;
};

describe("snapshot.goals", () => {
  it("today and the next days, each goal with its name, amount, state and ring", () => {
    const S = withGoals(), gs = buildGoalsSnapshot(S, NOWD);
    expect(gs).toMatchObject({ v: 1, hidden: false, any: true });
    expect(gs.days.map(d => d.date)).toEqual([0, 1, 2].slice(0, GOALS_DAYS).map(i => dkey(addDays(NOWD, i))));
    const today = gs.days[0];
    expect(today).toMatchObject({ done: 1, of: 4 });
    const by = Object.fromEntries(today.items.map(x => [x.id, x]));
    expect(by.gf).toMatchObject({ name: "Fajr on time", amt: "", state: "met", frac: 1 });
    expect(by.gi).toMatchObject({ name: "Istighfār", amt: "40/100", state: "open", frac: 0.4 });
    expect(by.gw).toMatchObject({ name: "Witr", amt: "", state: "open", frac: 0 });
    expect(by.gt).toMatchObject({ amt: "0/3", state: "open" });
    expect(today.items.map(x => x.id).pop()).toBe("gt"); // weekly goals after the daily ones
    // tomorrow: nothing logged yet
    expect(gs.days[1]).toMatchObject({ done: 0, of: 4 });
  });
  it("Show times only: no goal names or progress stored for the widget; the tasbīḥ hidden name", () => {
    const S = withGoals();
    S.settings.showTimesOnly = true;
    expect(buildGoalsSnapshot(S, NOWD)).toMatchObject({ hidden: true, days: [] });
    expect(goalsWidgetModel({ goals: buildGoalsSnapshot(S, NOWD) }, +NOWD)).toMatchObject({ message: "Open Zad to see your goals", items: [] });
    S.settings.showTimesOnly = false;
    S.settings.tasbih = { ...(S.settings.tasbih || {}), hideName: true };
    const it = buildGoalsSnapshot(S, NOWD).days[0].items.find(x => x.id === "gi");
    expect(it.name).toBe("Tasbīh");
  });
  it("paused, excused and not-its-day goals are left out; goals off: null", () => {
    const S = withGoals();
    GD.pauseGoal(S, "gw", TODAY, "");
    GD.addGoal(S, { id: "gm", src: "fast", n: 1, per: "day", dw: [1] }, "2026-12-01", 5); // Mondays
    expect(buildGoalsSnapshot(S, NOWD).days[0].items.map(x => x.id)).toEqual(["gf", "gi", "gt"]);
    S.settings.features = { ...(S.settings.features || {}), progress: false };
    expect(buildGoalsSnapshot(S, NOWD)).toBeNull();
  });
  it("is part of the widget snapshot, and the input signature sees a goal change", () => {
    const S = withGoals();
    expect(buildSnapshot(S, NOWD).goals.days[0].of).toBe(4);
    const a = snapshotInputSig(S, NOWD);
    GD.changeGoal(S, "gi", { n: 50 }, TODAY, 9);
    expect(snapshotInputSig(S, NOWD)).not.toBe(a);
    // a weekly goal's earlier day this week
    const b = snapshotInputSig(S, NOWD);
    store.setSunnah(S, "2026-12-14", "tahajjud", true, NOWD);
    expect(snapshotInputSig(S, NOWD)).not.toBe(b);
  });
});

describe("goalsWidgetModel (the reference for GoalsModel.java / GoalsWidget.swift)", () => {
  it("today's day: the head, the first six, more, the small widget's ring", () => {
    const S = withGoals();
    for (let i = 0; i < 5; i++) GD.addGoal(S, { id: `c${i}`, src: "custom", name: `Own ${i}`, n: 1, per: "day", mode: "manual" }, "2026-12-01", 10 + i);
    const m = goalsWidgetModel(buildSnapshot(S, NOWD), +NOWD);
    expect(m).toMatchObject({ message: null, done: 1, of: 9, more: 3, head: "1 of 9 done", count: "1/9" });
    expect(m.items).toHaveLength(6);
    expect(m.frac).toBeCloseTo(1 / 9);
  });
  it("turns at midnight to the next day's list, and says Open Zad past the snapshot", () => {
    const snap = buildSnapshot(withGoals(), NOWD);
    const tomorrow = new Date(2026, 11, 18, 0, 5);
    expect(goalsWidgetModel(snap, +tomorrow)).toMatchObject({ done: 0, of: 4 });
    expect(goalsWidgetModel(snap, +new Date(2026, 11, 21, 9))).toBeNull();
    expect(goalsWidgetModel({}, +NOWD)).toBeNull();
  });
  it("no goals yet, and none due today", () => {
    const S = fresh();
    expect(goalsWidgetModel(buildSnapshot(S, NOWD), +NOWD)).toMatchObject({ message: "No goals yet" });
    GD.addGoal(S, { id: "gm", src: "fast", n: 1, per: "day", dw: [1] }, "2026-12-01", 5);
    expect(goalsWidgetModel(buildSnapshot(S, NOWD), +NOWD)).toMatchObject({ message: "Nothing due today" });
  });
});

describe("zad://goals", () => {
  it("opens Progress → Goals, or one goal", () => {
    expect(deepLink.goals()).toBe("zad://goals");
    expect(parseDeepLink(deepLink.goals())).toEqual({ kind: "goals", id: "" });
    expect(parseDeepLink(deepLink.goals("gk3x9a1"))).toEqual({ kind: "goals", id: "gk3x9a1" });
    expect(parseDeepLink("zad://goals?id=<script>")).toEqual({ kind: "goals", id: "" });
  });
});

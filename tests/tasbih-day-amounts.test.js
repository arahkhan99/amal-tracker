// Each day keeps the tasbīḥ amounts it was said at (day.tba, 1 Jan 2027): a later change of an amount or of a custom
// target re-counts today only, never a past day (owner: "if it changes something, then let's not change it").
// The model (src/tasbih.js), Provisions (setsDone, points.js, provisions.scoringSig) and the cloud merge (mergeTb).
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import * as tb from "../src/tasbih.js";
import * as pv from "../src/provisions.js";
import { provisions } from "../src/points.js";

const D1 = "2026-11-18", D2 = "2026-11-19";
const at = (key, h = 15) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d, h, 0); };
const PLACE = { location: { lat: 41.88, lng: -87.63 }, method: "NorthAmerica", madhhab: "hanafi", asr: "hanafi" };
function fresh() {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true;
  S.createdKey = "2026-11-01";
  Object.assign(S.settings, PLACE);
  return S;
}
const taps = (S, id, n, key, t0 = 1e12) => { for (let i = 0; i < n; i++) tb.tap(S, id, { key, now: t0 + i }); };

describe("the amounts a day keeps (day.tba)", () => {
  it("a count stores only what differs from the defaults; customs always ({} = all presets at their defaults)", () => {
    const S = fresh();
    taps(S, "fatimah", 5, D1);
    expect(S.days[D1].tba).toEqual({});
    tb.setAmount(S, "three.durud", 300);
    const c = tb.addCustom(S, { name: "Mine", target: 7, rounds: 3 }, "m1");
    const f = tb.addCustom(S, { name: "Free", target: null }, "f1");
    taps(S, "three", 1, D2); tb.setLast(S, "three", 1);
    tb.tap(S, "three", { key: D2, prefer: 1 });
    taps(S, c, 2, D2); taps(S, f, 2, D2);
    expect(S.days[D2].tba).toEqual({ "c-f1": 0, "c-m1": [7, 3], "three.durud": 300 });
  });
  it("raising an amount re-counts today, never the day before", () => {
    const S = fresh();
    taps(S, "three", 200, D1); // third kalimah 100, Durūd 100 on D1
    taps(S, "three", 200, D2);
    const now = at(D2);
    expect(tb.setsDone(S, D1, now).sort()).toEqual(["three.durud", "three.kalimah"]);
    tb.setAmount(S, "three.durud", 300, { key: D2, now: 2e12 });
    expect(tb.setsDone(S, D1, now).sort()).toEqual(["three.durud", "three.kalimah"]); // past: as it was said
    expect(tb.setsDone(S, D2, now)).toEqual(["three.kalimah"]); // today: at 300 now
    expect(S.days[D2].tba).toEqual({ "three.durud": 300 });
    expect(S.days[D2].tbu).toBe(2e12); // the stamp carries it to the other phone
    expect(S.days[D1].tba).toEqual({});
    // the next day D2 is past too, and keeps 300
    expect(tb.setsDone(S, D2, at("2026-11-20"))).toEqual(["three.kalimah"]);
    tb.setAmount(S, "three.durud", null, { key: "2026-11-20" });
    expect(tb.setsDone(S, D2, at("2026-11-20"))).toEqual(["three.kalimah"]);
  });
  it("lowering one works the same way (and there is no minimum: 1 counts once said once)", () => {
    const S = fresh();
    taps(S, "tahlil", 40, D1);
    taps(S, "tahlil", 1, D2);
    tb.setAmount(S, "tahlil", 1, { key: D2 });
    expect(tb.setsDone(S, D2, at(D2))).toEqual(["tahlil"]);
    expect(tb.setsDone(S, D1, at(D2))).toEqual([]); // 40 of 100 on that day
  });
  it("a custom tasbīḥ's changed target or rounds: past days keep theirs", () => {
    const S = fresh();
    const id = tb.addCustom(S, { name: "Mine", target: 33 }, "z1");
    taps(S, id, 33, D1); taps(S, id, 33, D2);
    tb.updateCustom(S, id, { target: 100 }, { key: D2 });
    expect(tb.setsDone(S, D1, at(D2))).toEqual(["c-z1"]);
    expect(tb.setsDone(S, D2, at(D2))).toEqual([]);
    expect(tb.defOn(S, id, D1, at(D2)).steps[0]).toMatchObject({ target: 33, rounds: 1 });
    expect(tb.positionOf(tb.defOn(S, id, D1, at(D2)), tb.countsFor(S, D1)).sets).toBe(1);
    tb.updateCustom(S, id, { target: 11, rounds: 3 }, { key: D2 });
    expect(S.days[D2].tba).toEqual({ "c-z1": [11, 3] });
    expect(tb.setsDone(S, D2, at(D2))).toEqual(["c-z1"]);
    // deleted later: its days still count at their own target
    tb.deleteCustom(S, id);
    expect(tb.setsDone(S, D1, at("2026-11-25"))).toEqual(["c-z1"]);
  });
  it("a day from before tba goes by the settings until an amount changes; then it keeps the ones it had", () => {
    const S = fresh();
    taps(S, "three", 200, D1);
    delete S.days[D1].tba; // an older version's day
    expect(tb.setsDone(S, D1, at(D2)).sort()).toEqual(["three.durud", "three.kalimah"]);
    tb.setAmount(S, "three.durud", 300, { key: D2 });
    expect(S.days[D1].tba).toEqual({}); // kept at the amounts it was counted at (the defaults)
    expect(tb.setsDone(S, D1, at(D2)).sort()).toEqual(["three.durud", "three.kalimah"]);
  });
  it("before Fajr the tasbīḥ day is still yesterday: it goes by the settings, as today", () => {
    const S = fresh();
    taps(S, "three", 200, D1);
    tb.setAmount(S, "three.durud", 300); // no key: D1's tba stays {}
    expect(tb.isPastDay(S, D1, at(D2, 3))).toBe(false); // 3 am on D2 is still D1's night
    expect(tb.setsDone(S, D1, at(D2, 3))).toEqual(["three.kalimah"]);
    expect(tb.isPastDay(S, D1, at(D2, 12))).toBe(true);
    expect(tb.setsDone(S, D1, at(D2, 12)).sort()).toEqual(["three.durud", "three.kalimah"]);
  });
  it("malformed stored amounts are dropped", () => {
    expect(tb.tbaOf({ tba: { a: 300, b: -1, c: "9", d: [5, 2], e: [5, 1], f: [5, 0], g: 0, h: 100001 } })).toEqual({ a: 300, d: [5, 2], e: 5, g: 0 });
    expect(tb.tbaOf({})).toBeNull();
    expect(tb.tbaOf({ tba: [1] })).toBeNull();
  });
});

describe("Provisions: a changed amount never moves a past day, and is no level-up", () => {
  it("provisions() keeps past days' totals; the scoring signature changes", () => {
    const S = fresh();
    taps(S, "three", 200, D1);
    const before = provisions(S, { today: D2 }).byDay[D1];
    const sig = pv.scoringSig(S);
    tb.setAmount(S, "three.durud", 300, { key: D2 });
    tb.setAmount(S, "three.kalimah", 500, { key: D2 });
    expect(provisions(S, { today: D2 }).byDay[D1]).toBe(before);
    expect(pv.scoringSig(S)).not.toBe(sig);
  });
  it("checkLevelUp records a re-count from an amount change silently", () => {
    const S = fresh();
    pv.turnOn(S, D2);
    S.settings.provisions.best = 1;
    const p = S.settings.provisions;
    p.sig = pv.scoringSig(S);
    tb.setAmount(S, "tahlil", 1, { key: D2 });
    taps(S, "tahlil", 1, D2);
    expect(pv.checkLevelUp(S, D2)).toBe(0);
    expect(p.sig).toBe(pv.scoringSig(S));
  });
});

describe("merge of the stored amounts", () => {
  const day = (tbv, tbu, tba) => ({ prayers: {}, amal: {}, note: "", tb: tbv, tbu, u: tbu, ...(tba ? { tba } : {}) });
  it("the later tbu's copy, whole; equal stamps: joined, the higher per unit; symmetric", () => {
    const a = day({ "three.durud": 100 }, 200, { "three.durud": 300 }), b = day({ "three.durud": 100, tahlil: 5 }, 100, { tahlil: 1000 });
    expect(tb.mergeTb(a, b).tba).toEqual({ "three.durud": 300 });
    expect(tb.mergeTb(b, a)).toEqual(tb.mergeTb(a, b));
    const c = day({ x: 1 }, 5, { "three.durud": 300, "c-a": [7, 3] }), d = day({ x: 1 }, 5, { "three.durud": 70, tahlil: 50, "c-a": 22 });
    expect(tb.mergeTb(c, d).tba).toEqual({ "c-a": 22, tahlil: 50, "three.durud": 300 });
    expect(tb.mergeTb(d, c)).toEqual(tb.mergeTb(c, d));
  });
  it("a copy without tba (an older version) beside one with: the later tbu's; none at all: left out", () => {
    const a = day({ x: 1 }, 200), b = day({ x: 1 }, 100, { "three.durud": 300 });
    expect(tb.mergeTb(a, b).tba).toBeUndefined();
    expect(tb.mergeTb(day({ x: 1 }, 50), b).tba).toEqual({ "three.durud": 300 });
    expect(tb.mergeTb(day({ x: 1 }, 100), b).tba).toEqual({ "three.durud": 300 }); // equal: joined with nothing
    expect(Object.keys(tb.mergeTb(day({ x: 1 }, 1), day({ x: 2 }, 2)))).toEqual(["tb", "tbu"]);
  });
  it("store.mergeStates carries tba with the counts, and the same copies don't bounce", () => {
    const L = fresh(), R = fresh();
    L.updatedAt = R.updatedAt = 1000;
    L.days[D1] = day({ "three.durud": 100 }, 5000, {});
    R.days[D1] = day({ "three.durud": 100 }, 9000, { "three.durud": 300 });
    R.days[D1].u = 100; // the whole day is L's by u; tba still comes from R's later tbu
    const m = store.mergeStates(L, R);
    expect(m.days[D1].tba).toEqual({ "three.durud": 300 });
    expect(m.days[D1].tbu).toBe(9000);
    const again = store.mergeStates(m, JSON.parse(JSON.stringify(m)));
    expect(again.days[D1]).toEqual(m.days[D1]);
  });
});

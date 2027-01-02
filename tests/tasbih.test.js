// The tasbīḥ counter's model (src/tasbih.js, 31 Dec 2026): counting, steps and rounds, Undo, the day a count
// belongs to, which finished sets count as good deeds (Provisions, points.js), the merge between two phones
// (store.mergeStates → tasbih.mergeTb), what a widget gets (snapshot), and the size it adds to the cloud documents.
import { describe, it, expect, vi } from "vitest";
import * as store from "../src/store.js";
import * as tb from "../src/tasbih.js";
import { dayProvisions, provisions, dayBreakdown } from "../src/points.js";
import { timesFor } from "../src/times.js";
import { dkey } from "../src/util.js";
import { yearDocs, byteSize } from "../src/cloud-docs.js";
import { heavyState, docSizes } from "./helpers/heavy-state.js";

const KEY = "2026-11-19";
// tests run in America/Chicago (vite.config.js), so the place is Chicago too
const PLACE = { location: { lat: 41.88, lng: -87.63 }, method: "NorthAmerica", madhhab: "hanafi", asr: "hanafi" };
function fresh(extra = {}) {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true;
  Object.assign(S.settings, PLACE, extra);
  return S;
}
const taps = (S, id, n, opts = {}) => { let r; for (let i = 0; i < n; i++) r = tb.tap(S, id, { key: KEY, now: 1e12 + i, ...opts }); return r; };

describe("counting", () => {
  it("adds to the step under way and moves on in order: 33 · 33 · 34", () => {
    const S = fresh();
    expect(taps(S, "fatimah", 1).event).toBe("tick");
    expect(tb.countsFor(S, KEY)).toEqual({ "fatimah.subhan": 1 });
    const r = taps(S, "fatimah", 32);
    expect(r.event).toBe("step");
    expect(r.after.step).toBe(1);
    expect(r.after.n).toBe(0);
    taps(S, "fatimah", 33);
    let p = tb.positionOf(tb.defOf(S, "fatimah"), tb.countsFor(S, KEY));
    expect(p).toMatchObject({ step: 2, n: 0, total: 34, sets: 0, stepsDone: 2 });
    expect(taps(S, "fatimah", 33).event).toBe("tick");
    expect(taps(S, "fatimah", 1).event).toBe("set");
    p = tb.positionOf(tb.defOf(S, "fatimah"), tb.countsFor(S, KEY));
    expect(p).toMatchObject({ sets: 1, step: 0, n: 0 });
    expect(tb.countsFor(S, KEY)).toEqual({ "fatimah.subhan": 33, "fatimah.hamd": 33, "fatimah.takbir": 34 });
  });

  it("counts add up over the day: a second set takes each unit on from its first", () => {
    const S = fresh();
    taps(S, "fatimah", 100);
    taps(S, "fatimah", 21);
    expect(tb.countsFor(S, KEY)["fatimah.subhan"]).toBe(54);
    expect(tb.positionOf(tb.defOf(S, "fatimah"), tb.countsFor(S, KEY))).toMatchObject({ sets: 1, step: 0, n: 21, inRound: 21 });
  });

  it("stamps tb's own clock, the unit's own stamp and the day's u, and writes nothing else", () => {
    const S = fresh();
    tb.tap(S, "tahlil", { key: KEY, now: 1767000000000 });
    const d = S.days[KEY];
    expect(d.tbu).toBe(1767000000000);
    expect(d.u).toBe(1767000000000);
    expect(d.first).toBeUndefined(); // not a log of the day (store.markLogged)
    expect(d.tbs).toEqual({ tahlil: [1767000000000, 1] }); // the unit's own stamp, with the count it stamped (merge)
    expect(Object.keys(d).sort()).toEqual(["amal", "note", "prayers", "tb", "tba", "tbs", "tbu", "u"]);
  });

  it("custom: rounds end on every target, the set at target × rounds; a free count never ends", () => {
    const S = fresh();
    const id = tb.addCustom(S, { name: "Istighfār after ʿIshāʾ", target: 33, rounds: 3 }, "k1");
    expect(id).toBe("c-k1");
    expect(taps(S, id, 33).event).toBe("round");
    let p = tb.positionOf(tb.defOf(S, id), tb.countsFor(S, KEY));
    expect(p).toMatchObject({ round: 1, rounds: 3, inRound: 0, n: 33, total: 99 });
    expect(taps(S, id, 33).event).toBe("round");
    expect(taps(S, id, 33).event).toBe("set");
    const free = tb.addCustom(S, { name: "Free", target: null, rounds: 5 }, "k2");
    expect(tb.defOf(S, free)).toMatchObject({ free: true, steps: [{ target: null, rounds: 1 }] });
    expect(taps(S, free, 250).event).toBe("tick");
    expect(tb.positionOf(tb.defOf(S, free), tb.countsFor(S, KEY))).toMatchObject({ n: 250, total: null, sets: 0 });
  });

  it("the three tasbīḥāt: a step chosen by hand is counted until it is finished, then the first one still open", () => {
    const S = fresh();
    const r = taps(S, "three", 100, { prefer: 1 });
    expect(r.unit).toBe("three.durud");
    expect(r.event).toBe("step");
    expect(r.after.step).toBe(0); // back to the third kalimah
    expect(tb.positionOf(tb.defOf(S, "three"), tb.countsFor(S, KEY), 1).step).toBe(0); // durūd is done: prefer is ignored
    expect(tb.positionOf(tb.defOf(S, "three"), tb.countsFor(S, KEY)).stepsDone).toBe(1);
  });

  it("unknown tasbīḥ: nothing happens", () => {
    const S = fresh();
    expect(tb.tap(S, "nope", { key: KEY })).toBeNull();
    expect(tb.undo(S, "nope", { key: KEY })).toBeNull();
    expect(S.days[KEY]).toBeUndefined();
  });
});

describe("undo", () => {
  it("takes one off the step under way", () => {
    const S = fresh();
    taps(S, "fatimah", 22);
    expect(tb.undo(S, "fatimah", { key: KEY })).toEqual({ unit: "fatimah.subhan", from: 22, to: 21 });
  });
  it("just after a step ended, takes it off that step (back into it)", () => {
    const S = fresh();
    taps(S, "fatimah", 33);
    expect(tb.undo(S, "fatimah", { key: KEY }).unit).toBe("fatimah.subhan");
    expect(tb.positionOf(tb.defOf(S, "fatimah"), tb.countsFor(S, KEY))).toMatchObject({ step: 0, n: 32 });
  });
  it("after a set, back into its last step; the set no longer counts", () => {
    const S = fresh();
    taps(S, "fatimah", 100);
    expect(tb.setsDone(S, KEY)).toEqual(["fatimah"]);
    expect(tb.undo(S, "fatimah", { key: KEY }).unit).toBe("fatimah.takbir");
    expect(tb.setsDone(S, KEY)).toEqual([]);
  });
  it("the unit last tapped, when the caller knows it (the three tasbīḥāt in any order)", () => {
    const S = fresh();
    taps(S, "three", 5, { prefer: 2 });
    expect(tb.undo(S, "three", { key: KEY, unit: "three.istighfar" })).toEqual({ unit: "three.istighfar", from: 5, to: 4 });
  });
  it("never below 0; a unit undone to 0 stays as 0 (so a merge can't bring it back); nothing to undo: null", () => {
    const S = fresh();
    taps(S, "tahlil", 1);
    tb.undo(S, "tahlil", { key: KEY });
    expect(S.days[KEY].tb).toEqual({ tahlil: 0 });
    expect(tb.undo(S, "tahlil", { key: KEY })).toBeNull();
    expect(tb.addCount(S, "tahlil", -1, KEY)).toBe(0);
    const T = fresh();
    expect(tb.undo(T, "fatimah", { key: KEY })).toBeNull();
    expect(T.days[KEY]).toBeUndefined(); // no empty day record
  });
});

describe("the day a count belongs to", () => {
  it("before Fajr it is the day before; from Fajr the calendar day", () => {
    const fajr = new Date(2026, 10, 19, 5, 47);
    expect(tb.dayKeyAt(new Date(2026, 10, 19, 1, 30), fajr)).toBe("2026-11-18");
    expect(tb.dayKeyAt(new Date(2026, 10, 19, 5, 47), fajr)).toBe("2026-11-19");
    expect(tb.dayKeyAt(new Date(2026, 10, 19, 23, 59), fajr)).toBe("2026-11-19");
    expect(tb.dayKeyAt(new Date(2026, 10, 19, 0, 5), null)).toBe("2026-11-19");
  });
  it("uses the place's prayer times", () => {
    const S = fresh();
    const fajr = timesFor(new Date(2026, 10, 19, 12), S.settings).Fajr;
    expect(tb.dayKey(S, new Date(fajr.getTime() - 60e3))).toBe("2026-11-18");
    expect(tb.dayKey(S, new Date(fajr.getTime() + 60e3))).toBe("2026-11-19");
    // a tap with no key goes to that day
    tb.tap(S, "tahlil", { now: new Date(2026, 10, 19, 0, 40).getTime() });
    expect(tb.countsFor(S, "2026-11-18")).toEqual({ tahlil: 1 });
  });
  it("a counter in use at midnight keeps its place", () => {
    const S = fresh();
    tb.tap(S, "fatimah", { now: new Date(2026, 10, 18, 23, 59).getTime() });
    tb.tap(S, "fatimah", { now: new Date(2026, 10, 19, 0, 1).getTime() });
    expect(tb.countsFor(S, "2026-11-18")).toEqual({ "fatimah.subhan": 2 });
  });
});

describe("which finished sets count (Provisions)", () => {
  it("Tasbīḥ Fāṭimah only when all three are done; partial counts don't count", () => {
    const S = fresh();
    taps(S, "fatimah", 99);
    expect(tb.setsDone(S, KEY)).toEqual([]);
    taps(S, "fatimah", 1);
    expect(tb.setsDone(S, KEY)).toEqual(["fatimah"]);
  });
  it("each of the three tasbīḥāt at 100 is one; Lā ilāha illallāh at 100 is one", () => {
    const S = fresh();
    taps(S, "three", 100, { prefer: 1 });
    taps(S, "tahlil", 99);
    expect(tb.setsDone(S, KEY)).toEqual(["three.durud"]);
    taps(S, "tahlil", 1);
    taps(S, "three", 200);
    expect(tb.setsDone(S, KEY).sort()).toEqual(["tahlil", "three.durud", "three.istighfar", "three.kalimah"]);
  });
  it("the same set twice a day counts once", () => {
    const S = fresh();
    taps(S, "fatimah", 200);
    expect(tb.setsDone(S, KEY)).toEqual(["fatimah"]);
  });
  it("custom: at target × rounds; a free count never; a deleted one still counts on its days", () => {
    const S = fresh();
    const a = tb.addCustom(S, { name: "A", target: 100, rounds: 3 }, "a1");
    const f = tb.addCustom(S, { name: "Free", target: null }, "f1");
    taps(S, a, 299); taps(S, f, 5000);
    expect(tb.setsDone(S, KEY)).toEqual([]);
    taps(S, a, 1);
    expect(tb.setsDone(S, KEY)).toEqual(["c-a1"]);
    tb.deleteCustom(S, a);
    expect(tb.customDefs(S).map(d => d.id)).toEqual(["c-f1"]);
    expect(tb.setsDone(S, KEY)).toEqual(["c-a1"]);
    expect(tb.doneName(S, "c-a1")).toBe("A");
  });

  it("each finished set is one good deed, inside the daily cap of 10, on excused days too", () => {
    const S = fresh();
    S.createdKey = "2026-11-01";
    S.days[KEY] = { prayers: {}, amal: {}, note: "", excused: true };
    taps(S, "fatimah", 100); taps(S, "tahlil", 100);
    const day = S.days[KEY];
    const r = dayProvisions(day, { tasbih: tb.setsDone(S, KEY) });
    const deeds = r.parts.find(p => p.id === "deeds");
    expect(deeds).toMatchObject({ count: 2, n: 2, tasbih: ["fatimah", "tahlil"] });
    // the cap: 9 good deeds ticked + 2 sets = 11 → 10
    for (let i = 0; i < 9; i++) day.amal[`d${i}`] = { done: true };
    expect(dayProvisions(day, { tasbih: tb.setsDone(S, KEY) }).parts.find(p => p.id === "deeds")).toMatchObject({ count: 11, n: 10 });
    // provisions() and the day breakdown take them from the history
    const total = provisions(S, { today: KEY }).byDay[KEY];
    expect(total).toBe(dayProvisions(day, { tasbih: tb.setsDone(S, KEY) }).total);
    expect(dayBreakdown(S, KEY, { today: KEY }).parts.find(p => p.id === "deeds").tasbih).toEqual(["fatimah", "tahlil"]);
  });
  it("durūd is one good deed a day: the tasbīḥ step adds nothing beside the Durūd / Salawāt deed or a durūd reading", () => {
    const S = fresh();
    taps(S, "three", 200); // third kalimah 100, Durūd 100
    const day = S.days[KEY], sets = tb.setsDone(S, KEY, new Date(2026, 10, 19, 15));
    expect(sets.sort()).toEqual(["three.durud", "three.kalimah"]);
    expect(dayProvisions(day, { tasbih: sets }).parts.find(p => p.id === "deeds")).toMatchObject({ count: 2, tasbih: ["three.durud", "three.kalimah"] });
    day.amal.salawat = { done: true, detail: "100" };
    expect(dayProvisions(day, { tasbih: sets }).parts.find(p => p.id === "deeds")).toMatchObject({ count: 2, tasbih: ["three.kalimah"] });
    delete day.amal.salawat;
    expect(dayProvisions(day, { tasbih: sets, reads: ["durud"] }).parts.find(p => p.id === "deeds")).toMatchObject({ count: 2, reads: ["durud"], tasbih: ["three.kalimah"] });
  });
  it("a day with only tasbīḥ counts; partial counts give nothing", () => {
    const S = fresh();
    S.createdKey = "2026-11-01";
    taps(S, "fatimah", 50);
    expect(provisions(S, { today: KEY }).byDay[KEY]).toBe(0);
    taps(S, "fatimah", 50);
    expect(provisions(S, { today: KEY }).byDay[KEY]).toBe(1);
  });
});

describe("merge between two phones", () => {
  const day = (tbv, tbu, u = tbu, extra = {}) => ({ prayers: {}, amal: {}, note: "", tb: tbv, tbu, u, ...extra });

  it("mergeTb: the later tb wins for units both have; a unit only one copy has is kept; equal stamps: the higher", () => {
    const a = day({ "fatimah.subhan": 21, tahlil: 40 }, 200), b = day({ "fatimah.subhan": 33, "three.durud": 10 }, 100);
    expect(tb.mergeTb(a, b)).toEqual({ tb: { "fatimah.subhan": 21, tahlil: 40, "three.durud": 10 }, tbu: 200 });
    expect(tb.mergeTb(b, a)).toEqual(tb.mergeTb(a, b)); // symmetric
    expect(tb.mergeTb(day({ x: 3 }, 5), day({ x: 7 }, 5)).tb).toEqual({ x: 7 });
    expect(tb.mergeTb(day(undefined, 0), { prayers: {} })).toBeNull();
    expect(tb.mergeTb({ prayers: {} }, day({ tahlil: 9 }, 9))).toEqual({ tb: { tahlil: 9 }, tbu: 9 });
  });

  function phones() {
    const L = fresh(), R = fresh();
    L.updatedAt = 1000; R.updatedAt = 1000;
    return { L, R };
  }
  it("the other phone's later edit of the day (a prayer) doesn't drop the counts", () => {
    const { L, R } = phones();
    L.days[KEY] = day({ tahlil: 40 }, 5000);
    R.days[KEY] = { prayers: { Fajr: "ontime" }, amal: {}, note: "", u: 9000 }; // newer, no tb
    const m = store.mergeStates(L, R);
    expect(m.days[KEY].prayers.Fajr).toBe("ontime");
    expect(m.days[KEY].tb).toEqual({ tahlil: 40 });
    expect(m.days[KEY].u).toBe(9001); // one step on, like day.reads
    // the other phone merging the same two copies gets the same day
    expect(store.mergeStates(R, L).days[KEY]).toEqual(m.days[KEY]);
  });
  it("a stale tb carried by a later day edit doesn't win over newer counting", () => {
    const { L, R } = phones();
    L.days[KEY] = day({ "fatimah.subhan": 33 }, 5000);
    R.days[KEY] = day({ "fatimah.subhan": 10 }, 1000, 9000, { prayers: { Fajr: "ontime" } }); // the old count, edited later
    const m = store.mergeStates(L, R);
    expect(m.days[KEY].tb).toEqual({ "fatimah.subhan": 33 });
    expect(m.days[KEY].prayers.Fajr).toBe("ontime");
  });
  it("Undo is not undone by the cloud's older count (not max per unit)", () => {
    const { L, R } = phones();
    const S = L;
    tb.tap(S, "tahlil", { key: KEY, now: 1000 }); tb.tap(S, "tahlil", { key: KEY, now: 1001 });
    R.days[KEY] = JSON.parse(JSON.stringify(S.days[KEY])); // synced: the cloud has 2
    tb.undo(S, "tahlil", { key: KEY, now: 2000 }); // back to 1, then to 0
    tb.undo(S, "tahlil", { key: KEY, now: 2001 });
    const m = store.mergeStates(S, R);
    expect(m.days[KEY].tb).toEqual({ tahlil: 0 });
  });
  it("counting different tasbīḥāt on two phones offline: both kept", () => {
    const { L, R } = phones();
    L.days[KEY] = day({ "fatimah.subhan": 33, "fatimah.hamd": 33, "fatimah.takbir": 34 }, 5000);
    R.days[KEY] = day({ tahlil: 100 }, 6000);
    const m = store.mergeStates(L, R);
    expect(tb.setsDone(m, KEY).sort()).toEqual(["fatimah", "tahlil"]);
  });
  it("same copies: nothing changes (no bouncing)", () => {
    const { L, R } = phones();
    L.days[KEY] = day({ tahlil: 3 }, 5000);
    R.days[KEY] = JSON.parse(JSON.stringify(L.days[KEY]));
    expect(store.mergeStates(L, R).days[KEY]).toEqual(L.days[KEY]);
  });
});

describe("settings, places and what a widget shows", () => {
  it("defaults, and anything malformed dropped", () => {
    expect(tb.settingsOf({})).toEqual({ custom: [], amounts: {}, style: "dots", night: false, vibrate: "every", sound: false, keepAwake: true, hideName: false, notify: false, volume: true, remind: null, last: null });
    const st = tb.settingsOf({ settings: { tasbih: { style: "pearl", vibrate: "loud", custom: [{ id: "BAD!" }, { id: "ok1", name: " x ", target: 7, rounds: 9 }, { id: "ok1", name: "dupe" }], last: { id: "fatimah", step: -1 } } } });
    expect(st.style).toBe("dots");
    expect(st.vibrate).toBe("every");
    expect(st.custom).toEqual([{ id: "ok1", name: "x", target: 7, rounds: 9 }]); // any whole number is a target now
    expect(st.last).toEqual({ id: "fatimah", step: null });
  });
  it("the place: the counter last used, else Tasbīḥ Fāṭimah; a deleted custom falls back", () => {
    const S = fresh();
    expect(tb.lastOf(S)).toMatchObject({ id: "fatimah", none: true });
    const id = tb.addCustom(S, { name: "Mine", target: 100 }, "m1");
    tb.setLast(S, id);
    expect(tb.lastOf(S)).toEqual({ id: "c-m1", step: null });
    tb.deleteCustom(S, id);
    expect(tb.lastOf(S).id).toBe("fatimah");
  });
  it("snapshot: name, dhikr, this round's count and target; hideName says only “Tasbīḥ”", () => {
    const S = fresh();
    tb.setLast(S, "fatimah");
    taps(S, "fatimah", 54);
    const s = tb.snapshot(S, new Date(2026, 10, 19, 15), { key: KEY });
    expect(s).toMatchObject({ id: "fatimah", name: "Tasbīh Fātimah", dhikr: "Alhamdulillāh", step: 1, steps: 3, count: 21, target: 33, hidden: false });
    tb.setSettings(S, { hideName: true });
    expect(tb.snapshot(S, new Date(2026, 10, 19, 15), { key: KEY })).toMatchObject({ name: "Tasbīh", dhikr: null, count: 21, target: 33, hidden: true });
  });
  it("custom list: full at 30, names and Arabic trimmed and capped, edits re-count (pure)", () => {
    const S = fresh();
    for (let i = 0; i < tb.MAX_CUSTOM; i++) expect(tb.addCustom(S, { name: `n${i}`, target: 33 }, `x${i}`)).toBeTruthy();
    expect(tb.addCustom(S, { name: "one more", target: 33 }, "y")).toBeNull();
    const T = fresh();
    const id = tb.addCustom(T, { name: "a".repeat(100), ar: "  b  ", target: 33 }, "z1");
    expect(tb.defOf(T, id).name).toHaveLength(tb.NAME_MAX);
    expect(tb.defOf(T, id).ar).toBe("b");
    taps(T, id, 33);
    expect(tb.setsDone(T, KEY)).toEqual(["c-z1"]);
    tb.updateCustom(T, id, { target: 100 });
    expect(tb.setsDone(T, KEY, new Date(2026, 10, 19, 15))).toEqual([]); // that day is today: re-counted
    expect(tb.setsDone(T, KEY, new Date(2026, 10, 21, 15))).toEqual(["c-z1"]); // a past day keeps the 33 it was said at
  });
  it("shape and names", () => {
    expect(tb.shape(tb.defOf({}, "fatimah"))).toBe("33 · 33 · 34");
    expect(tb.shape(tb.defOf({}, "three"))).toBe("100 · 100 · 100");
    expect(tb.shape(tb.customDef({ id: "q", name: "Q", target: 1000, rounds: 3 }))).toBe("1,000 × 3");
    expect(tb.doneName({}, "three.kalimah")).toBe("Third kalimah");
    expect(tb.PRESET_UNITS).toEqual(["fatimah.subhan", "fatimah.hamd", "fatimah.takbir", "three.kalimah", "three.durud", "three.istighfar", "tahlil"]);
  });
});

describe("cloud document size", () => {
  vi.setConfig({ testTimeout: 60000 });
  it("tasbīḥ every day for 10 years keeps every year document well under budget; the settings stay small", () => {
    const S = heavyState({ years: 10, noteLen: 2000, toolHistory: "pruned" });
    const before = Math.max(...yearDocs(S.days).map(d => byteSize(d.json)));
    // the heaviest day: every preset finished twice, three custom tasbīḥāt, an undo tombstone
    const tbDay = { "fatimah.subhan": 66, "fatimah.hamd": 66, "fatimah.takbir": 68, "three.kalimah": 200, "three.durud": 200, "three.istighfar": 200, tahlil: 200, "c-abc123def": 1000, "c-xyz987uvw": 330, "c-k3f9q2": 0 };
    for (const d of Object.values(S.days)) { d.tb = { ...tbDay }; d.tbu = 1767225600000; }
    const after = Math.max(...yearDocs(S.days).map(d => byteSize(d.json)));
    const perDay = (after - before) / 366;
    console.log(`[tasbih doc-size] year doc max ${(before / 1000).toFixed(1)} KB → ${(after / 1000).toFixed(1)} KB (+${perDay.toFixed(0)} B/day)`);
    expect(perDay).toBeLessThan(300);
    expect(after).toBeLessThan(700 * 1000);
    // 30 custom tasbīḥāt with long names and Arabic in the main document
    const main0 = docSizes(S).mainBytes;
    for (let i = 0; i < tb.MAX_CUSTOM; i++) tb.addCustom(S, { name: "n".repeat(60), ar: String.fromCharCode(0x639).repeat(400), target: 1000, rounds: 99 }, `id${i}`);
    expect(docSizes(S).mainBytes - main0).toBeLessThan(40 * 1000);
  });
});

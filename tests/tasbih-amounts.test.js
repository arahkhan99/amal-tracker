// How many times (31 Dec 2026): the three tasbīḥāt and Lā ilāha illallāh said a chosen number of times
// (settings.tasbih.amounts), step by step; Tasbīḥ Fāṭimah fixed at 33 · 33 · 34; a custom tasbīḥ at any whole number.
// The model (src/tasbih.js), Provisions (setsDone), the widget snapshot (src/tasbih-widget.js), goals (src/goals.js),
// the cloud merge (store.mergeStates) and the views (the counter's settings, the amount sheet, the list, the custom sheet).
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import * as tb from "../src/tasbih.js";
import { dkey } from "../src/util.js";

const KEY = "2026-11-19";
const NOWD = new Date(2026, 10, 19, 15, 0);
// tests run in America/Chicago (vite.config.js), so the place is Chicago too
const PLACE = { location: { lat: 41.88, lng: -87.63 }, method: "NorthAmerica", madhhab: "hanafi", asr: "hanafi" };
function fresh() {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true;
  Object.assign(S.settings, PLACE);
  return S;
}
const taps = (S, id, n, opts = {}) => { let r; for (let i = 0; i < n; i++) r = tb.tap(S, id, { key: KEY, now: 1e12 + i, ...opts }); return r; };

// the views need app.js; the sheet's HTML is kept to look at
const sheet = { html: "" }, toasts = [];
const AS = store.defaultState(new Date(2026, 9, 1));
vi.mock("../src/app.js", () => ({
  S: AS, UI: { view: "tools" }, A: {}, $: () => ({ classList: { contains: () => false } }), $$: () => [], NOW: () => NOWD, todayKey: () => dkey(NOWD),
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, touched() {}, revision: () => 1, avatarBtn: () => "",
  toast: m => toasts.push(m), openSheet: h => { sheet.html = h; }, closeSheet() { sheet.html = ""; },
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p, requestNotifications: async () => true }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} }, visibilityState: "visible" };

describe("the amounts in settings", () => {
  it("cleaned: whole numbers 1–100,000, only the units that can change, only when not the default", () => {
    const st = tb.settingsOf({ settings: { tasbih: { amounts: {
      "three.durud": 300, "three.istighfar": 70.5, "three.kalimah": 100, tahlil: 100000,
      "fatimah.subhan": 100, "fatimah.takbir": 40, "c-abc": 50, junk: 3,
    } } } });
    expect(st.amounts).toEqual({ "three.durud": 300, tahlil: 100000 });
    for (const bad of [0, -5, 100001, "300", null, NaN, Infinity, 1.5, true]) {
      expect(tb.settingsOf({ settings: { tasbih: { amounts: { "three.durud": bad } } } }).amounts).toEqual({});
    }
    expect(tb.settingsOf({ settings: { tasbih: { amounts: [300] } } }).amounts).toEqual({});
    expect(tb.settingsOf({ settings: { tasbih: { amounts: { "three.durud": 1 } } } }).amounts).toEqual({ "three.durud": 1 });
    expect(tb.AMOUNT_UNITS).toEqual(["three.kalimah", "three.durud", "three.istighfar", "tahlil"]);
  });
  it("setAmount stores only what differs from the default; null or the default resets; Tasbīḥ Fāṭimah can't change", () => {
    const S = fresh();
    expect(tb.setAmount(S, "three.durud", 300)).toBe(300);
    expect(tb.setAmount(S, "tahlil", 1000)).toBe(1000);
    expect(S.settings.tasbih.amounts).toEqual({ "three.durud": 300, tahlil: 1000 });
    expect(tb.setAmount(S, "three.durud", 100)).toBe(100);
    expect(S.settings.tasbih.amounts).toEqual({ tahlil: 1000 });
    expect(tb.setAmount(S, "tahlil", null)).toBe(100);
    expect(S.settings.tasbih.amounts).toEqual({});
    expect(tb.setAmount(S, "three.istighfar", 0)).toBe(100); // not a number it keeps: the default
    expect(tb.setAmount(S, "fatimah.subhan", 100)).toBeNull();
    expect(tb.amountOf(S, "fatimah.subhan")).toBe(33);
    expect(tb.amountOf(S, "fatimah.takbir")).toBe(34);
  });
  it("other settings changes keep the amounts; a field this version doesn't know is kept too", () => {
    const S = fresh();
    tb.setAmount(S, "three.durud", 300);
    S.settings.tasbih.later = { x: 1 }; // as a newer version would add
    tb.setSettings(S, { night: true });
    tb.setLast(S, "three", 1);
    expect(tb.settingsOf(S).amounts).toEqual({ "three.durud": 300 });
    expect(S.settings.tasbih.later).toEqual({ x: 1 });
    expect(tb.settingsOf(S)).not.toHaveProperty("later");
  });
});

describe("the presets at the chosen amounts", () => {
  it("defOf / allDefs / presetDefs follow; PRESETS stays the defaults; Tasbīḥ Fāṭimah stays 33 · 33 · 34", () => {
    const S = fresh();
    tb.setAmount(S, "three.durud", 300);
    tb.setAmount(S, "tahlil", 1000);
    S.settings.tasbih.amounts["fatimah.hamd"] = 99; // stored by hand: ignored
    const three = tb.defOf(S, "three");
    expect(three.steps.map(s => s.target)).toEqual([100, 300, 100]);
    expect(tb.shape(three)).toBe("100 · 300 · 100");
    expect(tb.shape(tb.defOf(S, "tahlil"))).toBe("1,000");
    expect(tb.shape(tb.defOf(S, "fatimah"))).toBe("33 · 33 · 34");
    expect(tb.allDefs(S).map(d => tb.shape(d))).toEqual(["33 · 33 · 34", "100 · 300 · 100", "1,000"]);
    expect(tb.PRESETS[1].steps[1].target).toBe(100);
    expect(tb.PRESETS[2].steps[0].target).toBe(100);
    expect(tb.defOf({}, "three").steps[1].target).toBe(100);
    expect(tb.defOf(S, "fatimah")).toBe(tb.PRESETS[0]); // unchanged presets are handed out as they are
  });
  it("the counter: Durūd at 300 runs to 300, rounds and steps at the new number", () => {
    const S = fresh();
    tb.setAmount(S, "three.durud", 300);
    taps(S, "three", 100); // the third kalimah, 100
    let r = taps(S, "three", 120);
    expect(r.after).toMatchObject({ step: 1, n: 120, total: 300, target: 300, inRound: 120, sets: 0, stepsDone: 1 });
    r = taps(S, "three", 179);
    expect(r.event).toBe("tick");
    expect(taps(S, "three", 1).event).toBe("step");
    expect(tb.countsFor(S, KEY)).toEqual({ "three.kalimah": 100, "three.durud": 300 });
    expect(tb.snapshot(S, NOWD, { key: KEY })).toMatchObject({ id: "fatimah" }); // the place is still the default
    tb.setLast(S, "three");
    expect(tb.snapshot(S, NOWD, { key: KEY })).toMatchObject({ id: "three", dhikr: "Istighfār", target: 100, count: 0 });
  });
  it("a change mid-day keeps the counts: the place is worked out again from them", () => {
    const S = fresh();
    taps(S, "three", 100);
    taps(S, "three", 80); // Durūd 80 of 100
    const def = () => tb.defOf(S, "three"), pos = () => tb.positionOf(def(), tb.countsFor(S, KEY));
    expect(pos()).toMatchObject({ step: 1, n: 80, total: 100 });
    tb.setAmount(S, "three.durud", 300);
    expect(tb.countsFor(S, KEY)).toEqual({ "three.kalimah": 100, "three.durud": 80 });
    expect(pos()).toMatchObject({ step: 1, n: 80, total: 300, stepsDone: 1 });
    tb.setAmount(S, "three.durud", 50); // lower than said: Durūd is done, Istighfār is next
    expect(pos()).toMatchObject({ step: 2, n: 0, total: 100, stepsDone: 2 });
    expect(tb.setsDone(S, KEY, NOWD).sort()).toEqual(["three.durud", "three.kalimah"]);
    tb.setAmount(S, "three.durud", null);
    expect(pos()).toMatchObject({ step: 1, n: 80, total: 100 });
  });
});

describe("Provisions: a finished step at its chosen number is one good deed", () => {
  it("Durūd at 300 counts at 300, not at 100; Istighfār at 70 at 70; Lā ilāha illallāh at 1,000", () => {
    const S = fresh();
    tb.setAmount(S, "three.durud", 300);
    tb.setAmount(S, "three.istighfar", 70);
    tb.setAmount(S, "tahlil", 1000);
    tb.addCount(S, "three.durud", 100, KEY, 1);
    tb.addCount(S, "three.istighfar", 70, KEY, 2);
    tb.addCount(S, "tahlil", 999, KEY, 3);
    expect(tb.setsDone(S, KEY, NOWD)).toEqual(["three.istighfar"]);
    tb.addCount(S, "three.durud", 200, KEY, 4);
    tb.addCount(S, "tahlil", 1, KEY, 5);
    expect(tb.setsDone(S, KEY, NOWD).sort()).toEqual(["tahlil", "three.durud", "three.istighfar"]);
    tb.addCount(S, "three.durud", 300, KEY, 6); // twice in a day: still once
    expect(tb.setsDone(S, KEY, NOWD).filter(x => x === "three.durud")).toHaveLength(1);
  });
  it("Tasbīḥ Fāṭimah still counts at 33 · 33 · 34, whatever is stored", () => {
    const S = fresh();
    S.settings.tasbih = { amounts: { "fatimah.subhan": 100, "fatimah.hamd": 100, "fatimah.takbir": 100 } };
    taps(S, "fatimah", 100);
    expect(tb.setsDone(S, KEY, NOWD)).toEqual(["fatimah"]);
  });
});

describe("custom tasbīḥāt: any whole number", () => {
  it("a typed target is kept; the old quick picks stay valid; anything else is a free count", () => {
    const S = fresh();
    const id = tb.addCustom(S, { name: "Mine", target: 70, rounds: 3 }, "m1");
    expect(tb.defOf(S, id).steps[0]).toMatchObject({ target: 70, rounds: 3 });
    expect(tb.shape(tb.defOf(S, id))).toBe("70 × 3");
    taps(S, id, 209);
    expect(tb.setsDone(S, KEY, NOWD)).toEqual([]);
    taps(S, id, 1);
    expect(tb.setsDone(S, KEY, NOWD)).toEqual(["c-m1"]);
    for (const t of [33, 100, 500, 1000]) expect(tb.settingsOf({ settings: { tasbih: { custom: [{ id: "a", name: "A", target: t }] } } }).custom[0].target).toBe(t);
    for (const t of [0, -1, 100001, 7.5, "70", null]) expect(tb.settingsOf({ settings: { tasbih: { custom: [{ id: "a", name: "A", target: t, rounds: 4 }] } } }).custom[0]).toMatchObject({ target: null, rounds: 1 });
    expect(tb.settingsOf({ settings: { tasbih: { custom: [{ id: "a", name: "A", target: 100000 }] } } }).custom[0].target).toBe(100000);
    tb.updateCustom(S, id, { target: 7 });
    expect(tb.defOf(S, id).steps[0].target).toBe(7);
  });
});

describe("outside the app, goals and the other phone", () => {
  it("the widget snapshot carries the chosen amounts (the natives take targets from it)", async () => {
    const { buildTasbihSnapshot, tasbihWidgetModel, tbRing } = await import("../src/tasbih-widget.js");
    const S = fresh();
    tb.setAmount(S, "three.durud", 300);
    tb.setLast(S, "three", 1);
    tb.addCount(S, "three.durud", 120, KEY, 1);
    const snap = buildTasbihSnapshot(S, NOWD);
    expect(snap.defs.find(d => d.id === "three").steps.map(s => s.target)).toEqual([100, 300, 100]);
    expect(snap.defs.find(d => d.id === "fatimah").steps.map(s => s.target)).toEqual([33, 33, 34]);
    const m = tasbihWidgetModel(snap, [], +NOWD);
    expect(m).toMatchObject({ count: 120, target: 300 });
    expect(m.ring).toEqual(tbRing(tb.defOf(S, "three"), tb.positionOf(tb.defOf(S, "three"), tb.countsFor(S, KEY), 1)));
    expect(m.ring).toMatchObject({ n: 100, on: 40 });
  });
  it("the natives read each step's target from the snapshot (no preset target typed in them)", async () => {
    const fs = await import("node:fs");
    const files = ["android/app/src/main/java/com/zad/app/widget/TasbihModel.java", "ios/App/ZadWidget/TasbihModel.swift"];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      expect(src).toMatch(/target/);
      expect(src).not.toMatch(/three\.durud|three\.istighfar|three\.kalimah|"tahlil"/);
    }
  });
  it("goals: the units a goal can count carry the chosen amounts; Tasbīḥ Fāṭimah stays in sets of 34", async () => {
    const GL = await import("../src/goals.js");
    const S = fresh();
    tb.setAmount(S, "three.durud", 300);
    const units = GL.tasbihUnits(S);
    expect(units.find(u => u.unit === "three.durud").target).toBe(300);
    expect(units.find(u => u.unit === "three.istighfar").target).toBe(100);
    expect(GL.TB_SETS["fatimah.takbir"].per).toBe(34);
  });
  it("sync: settings come whole from the side saved last, amounts with them; a side without the field drops none", () => {
    const L = fresh(), R = fresh();
    tb.setAmount(L, "three.durud", 300);
    L.updatedAt = 2000; R.updatedAt = 1000;
    expect(tb.settingsOf(store.mergeStates(L, R)).amounts).toEqual({ "three.durud": 300 });
    expect(tb.settingsOf(store.mergeStates(R, L)).amounts).toEqual({ "three.durud": 300 });
    // the cleaned settings round-trip through JSON (the cloud document)
    const back = JSON.parse(JSON.stringify(L));
    expect(tb.defOf(back, "three").steps[1].target).toBe(300);
  });
});

describe("the views", () => {
  let V, A, T;
  beforeEach(async () => {
    const fresh0 = store.defaultState(new Date(2026, 9, 1));
    for (const k of Object.keys(AS)) delete AS[k];
    Object.assign(AS, fresh0, { profile: { ...fresh0.profile, onboarded: true } });
    AS.settings.location = { lat: 41.88, lng: -87.63 };
    ({ A } = await import("../src/app.js"));
    V = await import("../src/views/tools/tasbih.js");
    ({ T } = await import("../src/views/tools/core.js"));
    sheet.html = ""; toasts.length = 0;
  });
  const key = () => tb.dayKey(AS, NOWD);
  it("the counter's settings start with How many times: the three tasbīḥāt and Lā ilāha illallāh, not Tasbīḥ Fāṭimah", () => {
    tb.setAmount(AS, "three.durud", 300);
    A.tbSettings();
    const h = sheet.html;
    expect(h).toContain("How many times");
    for (const u of tb.AMOUNT_UNITS) expect(h).toContain(`A.tbAmount('${u}')`);
    expect(h).not.toContain("A.tbAmount('fatimah");
    expect(h).toContain("Durūd, 300 times");
    expect(h).toContain("Default 100");
    expect(h).not.toContain("is always 33"); // the line went (owner, 1 Jan 2027)
    expect(h.indexOf("How many times")).toBeLessThan(h.indexOf("Bead style"));
  });
  it("the settings: Count with volume buttons (on by default, switchable) and the Daily reminder row", () => {
    A.tbSettings();
    let h = sheet.html;
    expect(h).toMatch(/<b>Count with volume buttons<\/b><small>While the counter is open, even locked<\/small><\/span><button type="button" class="switch on" role="switch" aria-checked="true"/);
    expect(h).toContain(`onclick="A.tbSet('volume')"`);
    expect(h).toContain('aria-label="Daily reminder, Off"');
    tb.setSettings(AS, { remind: "21:30" });
    A.tbSettings();
    expect(sheet.html).toContain('aria-label="Daily reminder, 9:30 PM"');
    A.tbRemind();
    h = sheet.html;
    expect(h).toContain('type="time"');
    expect(h).toContain('value="21:30"');
    expect(h).toContain("A.tbRemOff()");
    tb.setSettings(AS, { remind: null });
    A.tbRemind();
    expect(sheet.html).toContain('value="21:00"');
    expect(sheet.html).toContain(">Turn on<");
    expect(sheet.html).not.toContain("A.tbRemOff()");
  });
  it("the custom tasbīḥ sheet has no \"Coming later\" reminder row", () => {
    A.tbCustom();
    expect(sheet.html).not.toContain("Coming later");
  });
  it("the amount sheet: quick picks, a number field, Default 100; Reset only when changed; save and reset", () => {
    A.tbAmount("three.durud");
    let h = sheet.html;
    expect(h).toContain("<h3>Durūd</h3>");
    for (const t of ["33", "100", "300", "500", "1,000"]) expect(h).toContain(`>${t}</button>`);
    expect(h).toMatch(/aria-checked="true" class="on" onclick="A.tbAmtPick\(100\)"/);
    expect(h).toContain('id="tb-amt"');
    expect(h).toMatch(/Default 100. Today(&#39;|')s count is kept./);
    expect(h).not.toContain("Reset to 100");
    A.tbAmtPick(300);
    expect(sheet.html).toMatch(/aria-checked="true" class="on" onclick="A.tbAmtPick\(300\)"/);
    A.tbAmtSave();
    expect(tb.amountOf(AS, "three.durud")).toBe(300);
    expect(toasts.at(-1)).toBe("Durūd: 300 times");
    expect(sheet.html).toContain("Counter"); // back on the counter's settings
    A.tbAmount("three.durud");
    expect(sheet.html).toContain("Reset to 100");
    A.tbAmtType("70"); // typed: the draft follows (the field is read on Save when there is one)
    A.tbAmtSave();
    expect(tb.amountOf(AS, "three.durud")).toBe(70);
    A.tbAmount("three.durud");
    expect(sheet.html).toContain('value="70"');
    A.tbAmtReset();
    expect(tb.amountOf(AS, "three.durud")).toBe(100);
    expect(AS.settings.tasbih.amounts).toEqual({});
    A.tbAmount("fatimah.subhan"); // no sheet for Tasbīḥ Fāṭimah
    expect(sheet.html).toContain("Counter");
  });
  it("the list shows the changed shape; the counter shows Durūd 120 of 300", () => {
    tb.setAmount(AS, "three.durud", 300);
    const list = V.tasbihListView();
    expect(list).toContain("100 · 300 · 100 · 0 of 3");
    tb.setAmount(AS, "three.durud", null);
    expect(V.tasbihListView()).toContain("100 each · 0 of 3");
    tb.setAmount(AS, "three.durud", 300);
    tb.setAmount(AS, "tahlil", 1000);
    expect(V.tasbihListView()).toContain("<small>1,000</small>");
    tb.addCount(AS, "three.kalimah", 100, key(), 1);
    tb.addCount(AS, "three.durud", 120, key(), 2);
    tb.setLast(AS, "three");
    T.screen = "tasbih";
    const c = V.tasbihView();
    expect(c).toContain("of 300");
    expect(c).toContain(">120</b>");
    expect(c).toContain("Count. Durūd, 120 of 300");
    T.screen = "adhkar";
  });
  it("the custom sheet: a typed target, the rounds follow, a bad number is refused", () => {
    A.tbCustom();
    expect(sheet.html).toContain('id="tb-tgt"');
    A.tbDraftText("name", "After ʿIshāʾ");
    A.tbDraftNum("70");
    A.tbSaveCustom();
    const c = tb.settingsOf(AS).custom[0];
    expect(c).toMatchObject({ name: "After ʿIshāʾ", target: 70, rounds: 1 });
    A.tbCustom(`c-${c.id}`);
    expect(sheet.html).toContain('value="70"');
    expect(sheet.html).not.toMatch(/class="on" onclick="A.tbDraft\('target'/);
    A.tbDraft("rounds", 1);
    expect(sheet.html).toContain("70 × 2 = 140 in all");
    expect(sheet.html).toContain('value="70"');
    A.tbDraftNum("0");
    A.tbSaveCustom();
    expect(toasts.at(-1)).toBe("Type a whole number from 1 to 100,000");
  });
});

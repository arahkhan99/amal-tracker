// The tasbīḥ counter's views (src/views/tools/tasbih.js) as HTML: they follow Settings → Features (nothing shows
// with the Adhkār tool hidden or Tools off), the list and its "n sets done", the counter's texts (Arabic by reference;
// the name, large, where none is supplied yet) and Night.
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { dkey } from "../src/util.js";

const NOW = new Date(2026, 10, 19, 15, 0);
const S = store.defaultState(new Date(2026, 9, 1));
vi.mock("../src/app.js", () => ({
  S, UI: { view: "tools" }, A: {}, $: () => ({ classList: { contains: () => false } }), $$: () => [], NOW: () => NOW, todayKey: () => dkey(NOW),
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, touched() {}, revision: () => 1, avatarBtn: () => "",
  toast() {}, openSheet() {}, closeSheet() {},
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} }, visibilityState: "visible" };

const { A } = await import("../src/app.js");
const V = await import("../src/views/tools/tasbih.js");
const { adhkarView } = await import("../src/views/tools/adhkar.js");
const { T } = await import("../src/views/tools/core.js");
const tb = await import("../src/tasbih.js");
const { TASBIH_TEXT } = await import("../src/tools/data/tasbih.js");
const GD = await import("../src/goals-data.js");
const KEY = () => tb.dayKey(S, NOW);

beforeEach(() => {
  const fresh = store.defaultState(new Date(2026, 9, 1));
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, fresh, { profile: { ...fresh.profile, onboarded: true } });
  S.settings.location = { lat: 41.88, lng: -87.63 };
});

describe("feature visibility", () => {
  it("the carry-on card shows with the Adhkār tool, and not with it hidden or Tools off", () => {
    expect(V.tasbihCard()).toContain("Tasbīh Fātimah");
    S.settings.hiddenTools = ["adhkar"];
    expect(V.tasbihCard()).toBe("");
    S.settings.hiddenTools = [];
    S.settings.features.tools = false;
    expect(V.tasbihCard()).toBe("");
  });
  it("A.tbOpen does nothing with the Adhkār tool hidden", () => {
    A.go = vi.fn();
    S.settings.hiddenTools = ["adhkar"];
    T.screen = "hub";
    A.tbOpen("fatimah");
    expect(A.go).not.toHaveBeenCalled();
    expect(T.screen).toBe("hub");
    S.settings.hiddenTools = [];
    A.tbOpen("tahlil");
    expect(T.screen).toBe("tasbih");
    expect(tb.lastOf(S).id).toBe("tahlil");
  });
});

describe("the list (Adhkār → Tasbīḥ)", () => {
  it("Morning · Evening · Tasbīḥ chips, the presets, your own and + Custom tasbīḥ; today's sets", () => {
    T.set = "tasbih";
    tb.addCustom(S, { name: "Istighfār after ʿIshāʾ", target: 1000, goal: true }, "i1");
    for (let i = 0; i < 100; i++) tb.tap(S, "fatimah", { key: KEY() });
    for (let i = 0; i < 320; i++) tb.tap(S, "c-i1", { key: KEY() });
    const h = adhkarView();
    for (const s of ["Morning", "Evening", "Tasbīh", "Tasbīh Fātimah", "The three tasbīhāt", "Lā ilāha illallāh", "Custom tasbīh", "Today · 1 set done", "33 · 33 · 34 · done", "320 of 1,000", "Completed sets count in today"]) expect(h).toContain(s);
    // with a daily goal on its unit (the personal goals, src/goals-data.js), the row says so
    expect(h).not.toContain("Daily goal");
    GD.addGoal(S, { src: "tasbih", p: { unit: "c-i1" }, n: 1000 }, KEY());
    expect(adhkarView()).toContain("Daily goal · 320 of 1,000");
    T.set = null;
  });
  it("the carry-on card is at the top of the list only while a count is under way", () => {
    T.set = "tasbih";
    expect(adhkarView()).not.toContain("tb-card");
    tb.setLast(S, "fatimah");
    tb.tap(S, "fatimah", { key: KEY() });
    expect(adhkarView()).toContain("tb-card");
    T.set = null;
  });
});

describe("the pad and the app's edge swipe", () => {
  it("a touch starting within 24 px of the app's left edge is the back swipe's, not a count; a mouse always counts", () => {
    expect(V.edgeTouch(0)).toBe(true);
    expect(V.edgeTouch(24)).toBe(true);
    expect(V.edgeTouch(25)).toBe(false);
    expect(V.edgeTouch(130, 110)).toBe(true); // the app offset on a wide screen
    expect(V.edgeTouch(100, 110)).toBe(false); // outside the app
    expect(V.edgeTouch(10, 0, "mouse")).toBe(false);
    expect(V.edgeTouch(10, 0, "pen")).toBe(true);
  });
});

describe("the counter", () => {
  it("shows the dhikr's Arabic from the data, with its transliteration and meaning", () => {
    tb.setLast(S, "fatimah");
    const h = V.tasbihView();
    expect(h).toContain(TASBIH_TEXT["fatimah.subhan"].ar);
    expect(h).toContain(TASBIH_TEXT["fatimah.subhan"].translation);
    expect(h).toContain('data-tb="pad"');
    expect(h).toContain("of 33");
  });
  it("with no Arabic, the name large instead (no empty box); Lā ilāha illallāh and the third kalimah have theirs", () => {
    const id = tb.addCustom(S, { name: "Mine", target: 33 }, "noar1");
    tb.setLast(S, id);
    const h = V.tasbihView();
    expect(h).toContain('<p class="tb-big">Mine</p>');
    expect(h).not.toMatch(/class="tb-ar/);
    tb.deleteCustom(S, id);
    tb.setLast(S, "tahlil");
    expect(V.tasbihView()).toContain('<p class="tb-tr">La ilaha illallahu</p>');
    tb.setLast(S, "three");
    const k = V.tasbihView();
    expect(k).toMatch(/class="tb-ar long"/);
    expect(k).not.toContain('class="tb-tr"'); // no transliteration given for the third kalimah
  });
  it("a 100 step draws 100 beads; Night is the dim view with no ring", () => {
    tb.setLast(S, "tahlil");
    expect((V.tasbihView().match(/<circle class="(on|off)/g) || []).length).toBe(100);
    tb.setSettings(S, { night: true });
    const h = V.tasbihView();
    expect(h).toContain("tb-cnt night");
    expect(h).toContain("tb-nn");
    expect(h).not.toContain("tb-rsvg");
  });
  it("the wood misbaḥa has its imām bead and tassel; simple dots have none", () => {
    const wood = V.ringSvg({ n: 33, on: 21, style: "wood" }), dots = V.ringSvg({ n: 33, on: 21 });
    expect(wood).toContain('class="tk"');
    expect((wood.match(/class="ts"/g) || []).length).toBe(8);
    expect(dots).not.toContain("tk");
    expect((dots.match(/class="on/g) || []).length).toBe(21);
  });
});

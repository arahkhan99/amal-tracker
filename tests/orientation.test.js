// A phone holds the app upright except in the Qurʾān reader, which turns with the phone for a larger page
// ("Turn sideways for larger text", on by default; src/orientation.js, wired in views/tools/quran.js).
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";

const native = { on: true };
const calls = [];
vi.mock("../src/platform.js", () => ({ isNative: () => native.on, pageUrl: p => p }));
vi.mock("@capacitor/screen-orientation", () => ({ ScreenOrientation: {
  lock: async o => { calls.push(["lock", o.orientation]); },
  unlock: async () => { calls.push(["unlock"]); },
} }));
vi.mock("@capacitor/status-bar", () => ({ StatusBar: { show: async () => {}, hide: async () => {} } }));
const S = store.defaultState(new Date(2026, 11, 1));
S.profile.onboarded = true;
const sheets = [];
const A = {};
vi.mock("../src/app.js", () => ({
  S, UI: { view: "tools" }, A, $: () => null, $$: () => [], NOW: () => new Date(2027, 0, 6, 10), todayKey: () => "2027-01-06",
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, toast() {}, touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet: h => sheets.push(h), closeSheet() {},
}));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "android", isNativePlatform: () => true } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };
globalThis.screen = { width: 390, height: 844 };

const O = await import("../src/orientation.js");
const Qv = await import("../src/views/tools/quran.js"); // loaded up front (slow to import under load)
const settle = () => new Promise(r => setTimeout(r, 0));

describe("orientationFor (pure)", () => {
  it("a phone: the reader may turn (unless switched off); everywhere else upright", () => {
    expect(O.orientationFor({ native: true, phone: true, reader: true, turn: true })).toBe("any");
    expect(O.orientationFor({ native: true, phone: true, reader: true })).toBe("any"); // on by default
    expect(O.orientationFor({ native: true, phone: true, reader: true, turn: false })).toBe("portrait");
    expect(O.orientationFor({ native: true, phone: true, reader: false, turn: true })).toBe("portrait");
  });
  it("tablets and the web are left alone", () => {
    expect(O.orientationFor({ native: true, phone: false, reader: false })).toBe(null);
    expect(O.orientationFor({ native: false, phone: true, reader: true })).toBe(null);
  });
  it("a phone is a screen whose shortest side is under 600", () => {
    globalThis.screen = { width: 844, height: 390 }; expect(O.isPhone()).toBe(true);
    globalThis.screen = { width: 820, height: 1180 }; expect(O.isPhone()).toBe(false);
    globalThis.screen = { width: 390, height: 844 };
  });
});

describe("the plugin calls", () => {
  beforeEach(() => { calls.length = 0; O._resetOrientation(); native.on = true; globalThis.screen = { width: 390, height: 844 }; });
  it("locks and unlocks only when the wanted state changes", async () => {
    O.syncOrientation(false); O.syncOrientation(false); await settle();
    expect(calls).toEqual([["lock", "portrait"]]);
    O.syncOrientation(true, true); O.syncOrientation(true, true); await settle();
    expect(calls).toEqual([["lock", "portrait"], ["unlock"]]);
    O.syncOrientation(true, false); await settle();
    expect(calls.at(-1)).toEqual(["lock", "portrait"]);
  });
  it("nothing on a tablet or on the web", async () => {
    globalThis.screen = { width: 1024, height: 1366 };
    O.syncOrientation(false); O.syncOrientation(true); await settle();
    native.on = false; globalThis.screen = { width: 390, height: 844 };
    O.syncOrientation(false); O.syncOrientation(true); await settle();
    expect(calls).toEqual([]);
  });
});

describe("the reader's wiring (views/tools/quran.js)", () => {
  beforeEach(() => { calls.length = 0; O._resetOrientation(); native.on = true; sheets.length = 0; });
  it("leaving the reader holds the phone upright again", async () => {
    await settle(); calls.length = 0; O._resetOrientation();
    O.syncOrientation(true, true); await settle(); // as quranAfter does while the reader is open
    Qv.quranLeave(); await settle();
    expect(calls).toEqual([["unlock"], ["lock", "portrait"]]);
  });
  it("the Look sheet on a phone: Turn sideways for larger text, on by default; switching it off locks at once", async () => {
    const { TT } = await import("../src/views/tools/strings-tools.js");
    const core = await import("../src/views/tools/core.js");
    S.tools = { quran: { mushaf: "indopak15", pages: {}, bookmarks: [] } };
    core.T.screen = "quran";
    O.syncOrientation(true, true); await settle(); calls.length = 0;
    A.tlQLook();
    expect(sheets.at(-1)).toContain(TT.turnTitle);
    expect(sheets.at(-1)).toContain('role="switch" aria-checked="true"');
    A.tlQTurn(); await settle();
    expect(S.tools.quran.turn).toBe(false);
    expect(calls).toEqual([["lock", "portrait"]]);
    expect(sheets.at(-1)).toContain('aria-checked="false"');
    A.tlQTurn(); await settle();
    expect(S.tools.quran.turn).toBe(true);
    expect(calls.at(-1)).toEqual(["unlock"]);
    core.T.screen = "hub";
  });
  it("no switch on the web or a tablet", async () => {
    native.on = false; A.tlQLook();
    const { TT } = await import("../src/views/tools/strings-tools.js");
    expect(sheets.at(-1)).not.toContain(TT.turnTitle);
    native.on = true; globalThis.screen = { width: 1024, height: 1366 }; A.tlQLook();
    expect(sheets.at(-1)).not.toContain(TT.turnTitle);
    globalThis.screen = { width: 390, height: 844 };
  });
});

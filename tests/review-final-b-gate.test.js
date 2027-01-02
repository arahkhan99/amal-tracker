// Final merge review (1 Jan 2027), findings 11 and 12: nothing starts behind the age screen (views/age-gate.js: the
// update notes, the tour; Tab never pulls focus into a sheet under it), and the volume buttons don't count behind the
// app lock (#lock) or the age screen.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import * as store from "../src/store.js";
import { dkey } from "../src/util.js";

const DAY = new Date(2026, 10, 19, 15, 0);
const S = store.defaultState(new Date(2026, 9, 1));
const UI = { view: "home" };
const sheets = [];
function stub(extra = {}) {
  const o = {
    style: {}, dataset: {}, hidden: true, innerHTML: "", offsetHeight: 220, offsetLeft: 18, offsetWidth: 354, textContent: "",
    classList: { add() {}, remove() {}, contains: () => false },
    setAttribute() {}, focus() {}, appendChild() {}, insertAdjacentHTML() {}, scrollIntoView() {}, contains: () => false,
    addEventListener() {}, remove() {}, querySelector: () => stub(), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 20, top: 300, width: 350, height: 60, right: 370, bottom: 360 }),
    ...extra,
  };
  return o;
}
const els = {}, made = [];
const phone = stub({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844, right: 390, bottom: 844 }), appendChild: e => made.push(e) });
const $ = sel => (sel === "#phone" ? phone : (els[sel] ||= stub()));
vi.mock("../src/app.js", () => ({
  S, UI, A: {}, $: sel => $(sel), $$: () => [], NOW: () => DAY, todayKey: () => dkey(DAY),
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, tick() {}, syncNav() {}, applyTheme() {}, resolvedTheme: () => "light",
  toast() {}, touched() {}, revision: () => 1, avatarBtn: (x = "") => x, persist() {},
  glossBtn: () => "", openSheet: h => sheets.push(h), closeSheet() {},
}));
vi.mock("../src/platform.js", () => ({
  isNative: () => false, pageUrl: p => p, currentPosition: async () => ({ lat: 41.88, lng: -87.63 }), cityName: async () => "Chicago",
  notificationsGranted: async () => false, requestNotifications: async () => true, authenticate: async () => {},
}));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null }, signIn: async () => {}, signOut: async () => {}, agreeConsent: async () => {} }));
vi.mock("../src/crash.js", () => ({ setCrashReporting() {}, crashSupported: () => false }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
const byId = {};
globalThis.addEventListener ||= () => {};
globalThis.document = {
  activeElement: null, addEventListener() {}, getElementById: id => byId[id] ?? null, documentElement: { dataset: {} },
  createElement: () => stub(), contains: () => false, visibilityState: "visible",
  querySelector: sel => $(sel), querySelectorAll: () => [],
};

const { A } = await import("../src/app.js");
const G = await import("../src/guide.js");
const tour = await import("../src/views/tour.js");
const ob = await import("../src/views/onboarding.js");
const TBV = await import("../src/views/tools/tasbih.js");
const { T } = await import("../src/views/tools/core.js");

beforeEach(() => {
  const fresh = store.defaultState(new Date(2026, 9, 1));
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, fresh);
  S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  S.settings.help = { tour: "done", tips: {} };
  for (const k of Object.keys(els)) delete els[k];
  for (const k of Object.keys(byId)) delete byId[k];
  els["#lock"] = stub({ hidden: true });
  UI.view = "home"; sheets.length = 0; made.length = 0;
  A.tourEnd?.();
});
const gateUp = () => { els["#agegate"] = stub({ hidden: false }); byId.agegate = els["#agegate"]; };

describe("nothing starts behind the age screen (finding 11)", () => {
  it("the update notes wait while it stands", () => {
    S.profile.whatsNew = "redesign-2026-11"; S.profile.notesSeen = "0"; // the update notes are due
    gateUp();
    ob.showNotesIfDue();
    expect(sheets).toHaveLength(0);
    els["#agegate"].hidden = true; // lifted
    ob.showNotesIfDue();
    expect(sheets).toHaveLength(1);
  });
  it("the tour waits while it stands", () => {
    G.queueTour(S);
    gateUp();
    tour._tour.start();
    expect(A.tourActive()).toBe(false);
    els["#agegate"].hidden = true;
    tour._tour.start();
    expect(A.tourActive()).toBe(true);
  });
  it("main.js: Tab and Escape leave a sheet under the screen alone (the keys stay on the screen)", () => {
    const src = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
    const handler = src.slice(src.indexOf('document.addEventListener("keydown"'));
    const gate = handler.indexOf("ageGateUp()"), tab = handler.indexOf('e.key === "Tab" && sheetOn');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(tab);
  });
});

describe("the volume buttons behind the app lock (finding 12)", () => {
  beforeEach(() => {
    T.screen = "tasbih";
    byId["tb-cnt"] = stub();
    byId.scrim = stub();
    byId.lock = stub({ hidden: true });
  });
  it("count with the counter in front", () => expect(TBV.volumeCounts()).toBe(true));
  it("not while the app lock is showing", () => { byId.lock.hidden = false; expect(TBV.volumeCounts()).toBe(false); });
  it("not behind the age screen, a sheet, or elsewhere than the counter", () => {
    gateUp();
    expect(TBV.volumeCounts()).toBe(false);
    byId.agegate.hidden = true;
    byId.scrim = stub({ classList: { contains: c => c === "on" } });
    expect(TBV.volumeCounts()).toBe(false);
    byId.scrim = stub();
    T.screen = "hub";
    expect(TBV.volumeCounts()).toBe(false);
  });
});

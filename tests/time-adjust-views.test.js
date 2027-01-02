// Adjust times in Settings → Prayer times (owner, 2 Jan 2027): the row, the sheet's − / + steppers with the adjusted
// time beside each, Reset all, and "adjusted" beside the calculation method.
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { dkey, fmt12 } from "../src/util.js";

const mem = () => { const m = new Map(); return { get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear() }; };
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();

const S = store.defaultState(new Date(2027, 0, 1));
const A = {}, UI = { view: "settings" };
const root = { innerHTML: "" }, screen = { scrollTop: 0 };
const clock = { now: new Date(2027, 0, 10, 15) };
const env = { sheet: "", commits: 0 };
vi.mock("../src/app.js", () => ({
  S, UI, A, $: sel => (sel === "#v-settings" ? root : sel === "#screen" ? screen : null), $$: () => [], NOW: () => clock.now, todayKey: () => dkey(clock.now),
  onRender() {}, onCommit() {}, commit() { env.commits++; }, render() {}, go() {}, toast() {}, touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet(h) { env.sheet = h; }, closeSheet() {}, systemIsDark: () => false, replaceState() {},
}));
vi.mock("../src/platform.js", async importOriginal => ({
  ...(await importOriginal()),
  isNative: () => true, pageUrl: p => p, currentPosition() {}, cityName() {}, searchCity() {}, saveFile() {}, pickFile() {},
  biometryAvailable: async () => true, authenticate: async () => true, notificationsGranted: async () => true, requestNotifications: async () => true,
}));
vi.mock("../src/cloud.js", () => ({
  cloud: { available: true, user: null, lastSync: 0 }, signIn() {}, signOut: async () => {}, sync: async () => {}, deleteAccount() {}, keepAccount() {},
  hijriEditors: {}, refreshHijriCommittee: async () => false, saveCommitteeMonth() {}, agreeConsent() {},
}));
vi.mock("../src/notify.js", () => ({
  reschedule() {}, askForExactAlarms: async () => true, exactAlarmStatus: async () => true, SNOOZE_MINS: [5, 10, 15, 20, 30], snoozeMinOf: st => st?.snoozeMin || 10,
}));
vi.mock("../src/widget-bridge.js", () => ({ refreshWidgets: async () => {}, addTile: async () => null }));
vi.mock("../src/crash.js", () => ({ setCrashReporting: async () => {}, crashSupported: () => false }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "android", isNativePlatform: () => true } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };

await import("../src/views/settings.js");
const { timesFor } = await import("../src/times.js");
const { setHijriSource } = await import("../src/hijri.js");
const flush = () => new Promise(r => setTimeout(r, 0));
const page = async p => { UI.view = "settings"; A.settingsPage(p); await flush(); A.settingsPage(p); return root.innerHTML; };

beforeEach(() => {
  const fresh = store.defaultState(new Date(2027, 0, 1));
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, fresh);
  S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  setHijriSource(() => ({ method: "umalqura" }));
  Object.assign(env, { sheet: "", commits: 0 });
});

describe("Settings → Prayer times → Adjust times", () => {
  it("the row: None, then how many are adjusted; \"Times adjusted\" under the method and the main Prayer times row", async () => {
    let html = await page("times");
    expect(html).toContain('id="adjustRow"');
    expect(html).toContain("Adjust times");
    expect(html).toContain("None");
    expect(html).not.toContain("Times adjusted");
    expect(await page("main")).not.toContain("Times adjusted");
    S.settings.timeAdjust = { Fajr: 2, Maghrib: 3 };
    html = await page("times");
    expect(html).toContain("2 adjusted");
    expect(html).toMatch(/Calculation method<\/b><small>Times adjusted<\/small>/);
    expect(await page("main")).toMatch(/id="timesRow"[^]*?<small>Times adjusted<\/small>/);
  });
  it("the sheet: six times with steppers, the adjusted time live, Reset all", () => {
    A.adjustSheet();
    for (const n of ["Fajr", "Sunrise", "Zuhr", "ʿAsr", "Maghrib", "ʿIshāʾ"]) expect(env.sheet).toContain(`<b>${n}</b>`);
    expect(env.sheet).toContain("Match your local masjid’s timetable.");
    expect(env.sheet).toMatch(/Reset all/);
    expect(env.sheet).toMatch(/onclick="A.resetAdjust\(\)" disabled/);
    const base = timesFor(clock.now, S.settings).Fajr;
    A.stepAdjust("Fajr", 1); A.stepAdjust("Fajr", 1);
    expect(S.settings.timeAdjust).toEqual({ Fajr: 2 });
    expect(env.commits).toBe(2);
    expect(env.sheet).toContain(fmt12(new Date(+base + 2 * 60000)));
    expect(env.sheet).toContain("+2 min");
    expect(env.sheet).not.toMatch(/onclick="A.resetAdjust\(\)" disabled/);
    A.stepAdjust("Maghrib", -1);
    expect(env.sheet).toContain("−1 min");
    expect(S.settings.timeAdjust).toEqual({ Fajr: 2, Maghrib: -1 });
    A.stepAdjust("Fajr", -1); A.stepAdjust("Fajr", -1); // back to 0: the key goes
    expect(S.settings.timeAdjust).toEqual({ Maghrib: -1 });
    A.resetAdjust();
    expect("timeAdjust" in S.settings).toBe(false);
  });
  it("stops at ±30 (the button greys out) and ignores anything but the six times", () => {
    S.settings.timeAdjust = { Isha: 30 };
    A.stepAdjust("Isha", 1);
    expect(S.settings.timeAdjust).toEqual({ Isha: 30 });
    expect(env.sheet).toMatch(/A.stepAdjust\('Isha',1\)" aria-label="[^"]*" disabled/);
    A.stepAdjust("Witr", 1);
    A.stepAdjust("constructor", 1);
    expect(S.settings.timeAdjust).toEqual({ Isha: 30 });
  });
});

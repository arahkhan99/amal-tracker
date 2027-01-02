// Final merge review (1 Jan 2027), finding 10: turning on a Ramadan reminder asks for notification permission like the
// other reminder switches, and Settings → Reminders' "Notifications are off" row also counts the Ramadan, goal and
// tasbīh reminders.
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { dkey } from "../src/util.js";

const mem = () => { const m = new Map(); return { get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear() }; };
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();

const S = store.defaultState(new Date(2026, 10, 1));
const A = {}, UI = { view: "settings" };
const root = { innerHTML: "" }, screen = { scrollTop: 0 };
const clock = { now: new Date(2026, 10, 17, 15) };
const env = { granted: false, grant: true, asked: 0, rescheduled: 0, toasts: [] };
vi.mock("../src/app.js", () => ({
  S, UI, A, $: sel => (sel === "#v-settings" ? root : sel === "#screen" ? screen : null), $$: () => [], NOW: () => clock.now, todayKey: () => dkey(clock.now),
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, toast: m => env.toasts.push(m), touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet() {}, closeSheet() {}, systemIsDark: () => false, replaceState() {},
}));
vi.mock("../src/platform.js", async importOriginal => ({
  ...(await importOriginal()),
  isNative: () => true, pageUrl: p => p, currentPosition() {}, cityName() {}, searchCity() {}, saveFile() {}, pickFile() {},
  biometryAvailable: async () => true, authenticate: async () => true,
  notificationsGranted: async () => env.granted, requestNotifications: async () => { env.asked++; return env.grant; },
}));
vi.mock("../src/cloud.js", () => ({
  cloud: { available: true, user: null, lastSync: 0 }, signIn() {}, signOut: async () => {}, sync: async () => {}, deleteAccount() {}, keepAccount() {},
  hijriEditors: {}, refreshHijriCommittee: async () => false, saveCommitteeMonth() {}, agreeConsent() {},
}));
vi.mock("../src/notify.js", () => ({
  reschedule() { env.rescheduled++; }, askForExactAlarms: async () => true, exactAlarmStatus: async () => true, SNOOZE_MINS: [5, 10, 15, 20, 30], snoozeMinOf: st => st?.snoozeMin || 10,
}));
vi.mock("../src/widget-bridge.js", () => ({ refreshWidgets: async () => {}, addTile: async () => null }));
vi.mock("../src/crash.js", () => ({ setCrashReporting: async () => {}, crashSupported: () => false }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "android", isNativePlatform: () => true } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };

await import("../src/views/settings.js");
const tb = await import("../src/tasbih.js");
const GD = await import("../src/goals-data.js");
const { SETTINGS_X } = await import("../src/strings.js");
const { setHijriSource } = await import("../src/hijri.js");
const flush = () => new Promise(r => setTimeout(r, 0));
const page = async p => { UI.view = "settings"; A.settingsPage(p); await flush(); A.settingsPage(p); return root.innerHTML; };

beforeEach(() => {
  const fresh = store.defaultState(new Date(2026, 10, 1));
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, fresh);
  S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  Object.assign(S.settings, { preQada: false, prayerAlerts: false, evening: false, seerahNotify: false, makeupNudge: false });
  setHijriSource(() => ({ method: "umalqura" }));
  clock.now = new Date(2026, 10, 17, 15);
  Object.assign(env, { granted: false, grant: true, asked: 0, rescheduled: 0, toasts: [] });
});

describe("Settings → Reminders: \"Notifications are off\" counts every reminder (finding 10)", () => {
  it("none on: no row", async () => {
    expect(await page("reminders")).not.toContain("notifOffRow");
  });
  it("the tasbīh reminder", async () => {
    tb.setSettings(S, { remind: "21:30" });
    expect(await page("reminders")).toContain("notifOffRow");
  });
  it("a goal's reminder", async () => {
    GD.addGoal(S, { src: "fast", n: 1, per: "day", rem: "20:00" }, "2026-11-01");
    expect(await page("reminders")).toContain("notifOffRow");
  });
  it("the Ramadan reminders, in their season (iftār is on by default)", async () => {
    clock.now = new Date(2027, 1, 19, 12); // Ramadan 1448 day 12
    expect(await page("reminders")).toContain("notifOffRow");
    S.settings.ramadan = { mode: "off" };
    expect(await page("reminders")).not.toContain("notifOffRow");
  });
});

describe("Settings → Ramadan's reminder switches ask for notifications (finding 10)", () => {
  it("turning one on asks when they aren't allowed; granted: rescheduled", async () => {
    S.settings.ramadan = {};
    await A.rmSet("suhoorAlert");
    expect(S.settings.ramadan.suhoorAlert).toBe(true);
    expect(env.asked).toBe(1);
    expect(env.rescheduled).toBe(1);
  });
  it("refused: says so; turning one off never asks; already allowed: never asks", async () => {
    env.grant = false;
    S.settings.ramadan = {};
    await A.rmSet("oddNights"); // on by default: this turns it off
    expect(env.asked).toBe(0);
    await A.rmSet("oddNights"); // on again
    expect(env.asked).toBe(1);
    expect(env.toasts).toContain(SETTINGS_X.notifDenied);
    env.granted = true;
    await A.rmSet("suhoorAlert");
    expect(env.asked).toBe(1);
  });
  it("Ramadan mode back on (its reminders on) asks too", async () => {
    S.settings.ramadan = { mode: "off" };
    await A.rmSet("mode");
    expect(S.settings.ramadan.mode).toBe("auto");
    expect(env.asked).toBe(1);
  });
});

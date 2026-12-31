// The tasbīḥ counter saves with persist() and asks for a widget update with nudgeWidgets() (coalesced, 400 ms). When Zad
// goes to the background (the page hidden, Capacitor App "pause") a nudge still waiting is sent at once
// (widget-bridge.js flushWidgets), so the tasbīḥ widget and notification are never behind the counter after leaving.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import * as store from "../src/store.js";
import * as tb from "../src/tasbih.js";

const S = store.defaultState(new Date(2026, 10, 1));
S.profile.onboarded = true;
S.createdKey = "2026-11-01";
Object.assign(S.settings, { location: { lat: 41.88, lng: -87.63, label: "Chicago, IL", source: "gps" }, method: "NorthAmerica", madhhab: "hanafi", asr: "hanafi" });
const K = "2026-11-19", NOWD = new Date(2026, 10, 19, 12, 0);
const writes = [], appListeners = {}, docListeners = {};
vi.mock("../src/app.js", () => ({ S, A: {}, NOW: () => NOWD, todayKey: () => K, onRender() {}, go() {} }));
vi.mock("../src/platform.js", () => ({ isNative: () => true }));
vi.mock("../src/pending.js", () => ({ mergePendingLogs: async () => null }));
vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => "android", isNativePlatform: () => true },
  registerPlugin: () => ({
    setSnapshot: async ({ json }) => { writes.push(JSON.parse(json)); },
    setShortcuts: async () => {}, reload: async () => {}, addListener: () => Promise.resolve({}),
  }),
}));
vi.mock("@capacitor/app", () => ({ App: { addListener: (ev, fn) => { appListeners[ev] = fn; }, getLaunchUrl: async () => null } }));
const doc = { hidden: false, addEventListener: (ev, fn) => { (docListeners[ev] ||= []).push(fn); } };
const hadDoc = globalThis.document;
globalThis.document = doc;
const mem = {};
globalThis.localStorage ||= { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };

const bridge = await import("../src/widget-bridge.js");
const hide = () => { doc.hidden = true; for (const fn of docListeners.visibilitychange || []) fn(); doc.hidden = false; };
const counted = () => writes.at(-1)?.tasbih?.days?.[0]?.counts?.["fatimah.subhan"] || 0;

beforeAll(async () => {
  vi.useFakeTimers();
  await bridge.initWidgets();
  vi.advanceTimersByTime(500); // the first snapshot
});
afterAll(() => { vi.useRealTimers(); globalThis.document = hadDoc; });

describe("a waiting widget update is sent as Zad leaves the screen", () => {
  it("the page hidden: the nudge goes at once, not 400 ms later", () => {
    expect(writes.length).toBe(1);
    tb.tap(S, "fatimah", { key: K, now: +NOWD + 1 });
    bridge.nudgeWidgets();
    expect(writes.length).toBe(1); // still waiting (coalesced)
    hide();
    expect(writes.length).toBe(2);
    expect(counted()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(writes.length).toBe(2); // the timer was taken: not sent twice
  });
  it("Capacitor App pause does the same", () => {
    expect(typeof appListeners.pause).toBe("function");
    tb.tap(S, "fatimah", { key: K, now: +NOWD + 2 });
    bridge.nudgeWidgets();
    appListeners.pause();
    expect(writes.length).toBe(3);
    expect(counted()).toBe(2);
  });
  it("nothing waiting: nothing is sent", async () => {
    hide();
    appListeners.pause();
    await bridge.flushWidgets();
    expect(writes.length).toBe(3);
  });
});

// Prayer-row swipes on Today (Dec 2026, src/row-swipe.js → views/home.js A.rowSwipe): right = on time, further =
// in congregation (not for sisters), the same rules as a tap: nothing before the prayer begins, Made up / Missed /
// Excused open the options, Undo on every swipe. The swipe thresholds are tests/nav-gestures.test.js.
// Harness copied from tests/merged-today.test.js.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { dkey, addDays, PRAYERS, fmt12 } from "../src/util.js";
import * as today from "../src/today.js";

const DAY = new Date(2026, 10, 19, 12, 0); // Thursday
const KEY = dkey(DAY);
const S = store.defaultState(new Date(2026, 9, 1));
const UI = { view: "home" };
const clock = { now: DAY };
const calls = { toast: [], sheet: [], commit: 0 };
vi.mock("../src/app.js", () => ({
  S, UI, A: {}, $: () => ({ classList: { contains: () => false } }), $$: () => [], NOW: () => clock.now, todayKey: () => dkey(clock.now),
  onRender() {}, onCommit() {}, commit() { calls.commit++; }, render() {}, go() {}, tick() {}, syncNav() {}, applyTheme() {}, resolvedTheme: () => "light",
  toast(m, o) { calls.toast.push([m, o]); }, touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: id => `<button class="info-btn" data-gl="${id}"></button>`, openSheet(h) { calls.sheet.push(h); }, closeSheet() {},
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p }));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };

const { A } = await import("../src/app.js");
const home = await import("../src/views/home.js");
const { TODAY } = await import("../src/strings.js");
const { _today, pressStart, pressEnd, pressClick, LONG_MS } = home;

const at = (p, mins = 20, d = DAY) => new Date(+timesFor(d, S.settings)[p] + mins * 60000);
function reset({ gender = "m", hintSeen = true } = {}) {
  const fresh = store.defaultState(new Date(2026, 9, 1));
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, fresh);
  S.profile.onboarded = true;
  S.createdKey = "2026-10-01";
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" }; // the tests run in America/Chicago
  S.settings.method = "MoonsightingCommittee"; S.settings.asr = "hanafi"; S.settings.madhhab = "hanafi";
  store.applyGender(S, gender, { todayKey: KEY }, DAY);
  // something logged earlier, so the first-run guide line is done
  store.setPrayer(S, "2026-11-16", "Fajr", "ontime", new Date(2026, 10, 16, 7));
  S.settings.help = { tour: "done", tips: hintSeen ? { tapAgain: true } : {} };
  calls.toast.length = 0; calls.sheet.length = 0; calls.commit = 0;
  clock.now = at("Asr", 30);
}
const status = (p, key = KEY) => store.prayerStatus(S, key, p);
const lastToast = () => calls.toast.at(-1);
const hero_ = () => { const m = _today.model(clock.now); return _today.heroHTML(m.hero, m.focus, clock.now); };
const html = (p, key = KEY) => {
  const m = _today.model(clock.now), i = m.rows.findIndex(r => r.p === p && r.key === key);
  return _today.rowHTML(m.states[i], clock.now, m.focus);
};
const name = p => home.pName(p, KEY);

describe("row swipe → A.rowSwipe", () => {
  beforeEach(() => reset());
  it("to the right logs on time, with Undo; further logs in congregation", () => {
    expect(A.rowSwipe("Asr", KEY, "ontime")).toBe(true);
    expect(status("Asr")).toBe("ontime");
    expect(lastToast()[0]).toBe(`${name("Asr")}: On time`);
    expect(typeof lastToast()[1].undo).toBe("function");
    lastToast()[1].undo();
    expect(status("Asr")).toBe(null);
    expect(A.rowSwipe("Asr", KEY, "congregation")).toBe(true);
    expect(status("Asr")).toBe("congregation");
    expect(lastToast()[0]).toBe(`${name("Asr")}: In congregation`);
  });
  it("a swipe to what is already stored changes nothing and says so", () => {
    A.rowSwipe("Asr", KEY, "ontime");
    const n = calls.commit;
    expect(A.rowSwipe("Asr", KEY, "ontime")).toBe(false);
    expect(calls.commit).toBe(n);
    expect(lastToast()[0]).toMatch(/already logged on time/);
    expect(lastToast()[1]).toBeUndefined();
  });
  it("nothing before the prayer has begun (as a tap)", () => {
    expect(A.rowSwipe("Maghrib", KEY, "ontime")).toBe(false);
    expect(status("Maghrib")).toBe(null);
    expect(calls.commit).toBe(0);
    expect(lastToast()[0]).toContain(name("Maghrib"));
  });
  it("Made up, Missed and Excused are never overwritten: the options open instead", () => {
    store.setPrayer(S, KEY, "Dhuhr", "missed", clock.now);
    expect(A.rowSwipe("Dhuhr", KEY, "ontime")).toBe(false);
    expect(status("Dhuhr")).toBe("missed");
    expect(calls.sheet.at(-1)).toContain("A.logTap('Dhuhr'");
  });
  it("on an excused day the prayer's own sheet opens", () => {
    reset({ gender: "f" });
    store.setExcusedDay(S, KEY, true, clock.now);
    expect(A.rowSwipe("Asr", KEY, "ontime")).toBe(false);
    expect(status("Asr")).not.toBe("ontime");
    expect(calls.sheet.at(-1)).toContain("A.excusedToday");
  });
  it("sisters: the swipe only reaches on time (row-swipe.js asks logButtons for congregation)", () => {
    reset({ gender: "f" });
    expect(today.logButtons(S).includes("congregation")).toBe(false);
    reset({ gender: "m" });
    expect(today.logButtons(S).includes("congregation")).toBe(true);
  });
});

/* UI walkthrough fixes (1 Jan 2027): set-up's reminder preview uses the real buttons (B15), You're all set warns when
 * the location was skipped (A3), "Enter exact numbers" left empty warns once (B17), and the consent wording names
 * tasbīḥ, goals and fasts (legal checklist §4). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";

const S = store.defaultState(new Date(2027, 0, 15, 12, 40));
const clock = { now: new Date(2027, 0, 15, 12, 40) }; // a Friday, Zuhr (Jumuʿah) time
const toasts = [];
vi.mock("../src/app.js", () => ({
  S, UI: { view: "onboard" }, A: {}, $: () => null, $$: () => [], NOW: () => clock.now, todayKey: () => "2027-01-15",
  onRender() {}, commit: vi.fn(), go: vi.fn(), toast: m => toasts.push(m), touched() {}, glossBtn: () => "",
  openSheet() {}, closeSheet() {},
}));
vi.mock("../src/platform.js", () => ({
  isNative: () => false, pageUrl: p => p, currentPosition: async () => ({ lat: 51.5, lng: -0.13 }), cityName: async () => "London",
  notificationsGranted: async () => false, requestNotifications: async () => false, authenticate: async () => {},
}));
vi.mock("../src/cloud.js", () => ({ cloud: { available: true, user: null }, signIn: async () => {}, signOut: async () => {}, agreeConsent: async () => {} }));
vi.mock("../src/crash.js", () => ({ setCrashReporting() {}, crashSupported: () => false }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));

const { A } = await import("../src/app.js");
const ob = await import("../src/views/onboarding.js");
const { NOTIFY, SETUP_X, CONSENT } = await import("../src/strings.js");
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

beforeEach(() => { S.settings.location = { lat: 51.51, lng: -0.13, label: "London, UK", source: "gps" }; S.settings.jumuah = true; toasts.length = 0; });

describe("set-up's reminder preview", () => {
  it("shows Jamāʿah · On time on a weekday, On time only for sisters", () => {
    clock.now = new Date(2027, 0, 14, 12, 0); // a Thursday
    store.applyGender?.(S, "m"); S.profile.gender = "m";
    let h = ob._screen("reminders");
    expect(h).toContain(`<span>${esc(NOTIFY.jamaahAction)}</span><span>${esc(NOTIFY.onTimeAction)}</span>`);
    expect(h).not.toContain("In congregation");
    S.profile.gender = "f";
    h = ob._screen("reminders");
    expect(h).not.toContain(esc(NOTIFY.jamaahAction));
    expect(h).toContain(`<span>${esc(NOTIFY.onTimeAction)}</span>`);
  });
  it("shows Jumuʿah · Prayed Zuhr at Zuhr on a Friday, for everyone", async () => {
    const { timesFor } = await import("../src/times.js");
    clock.now = new Date(+timesFor(new Date(2027, 0, 15, 12), S.settings).Dhuhr + 20 * 60000); // Friday, Zuhr (any machine zone)
    for (const g of ["m", "f", null]) {
      S.profile.gender = g;
      const h = ob._screen("reminders");
      expect(h).toContain(`<span>${esc(NOTIFY.jumuahAction)}</span><span>${esc(NOTIFY.prayedZuhrAction)}</span>`);
    }
  });
});

describe("You're all set and the location", () => {
  it("a tick with a location set; a warning when it was skipped (or is the time-zone stand-in)", () => {
    expect(ob._screen("ready")).toContain(esc(SETUP_X.readyTimes("London, UK")));
    S.settings.location = null;
    let h = ob._screen("ready");
    expect(h).toContain("ob-mk warn");
    expect(h).toContain(esc(SETUP_X.readyNoLoc));
    S.settings.location = { lat: 51.51, lng: -0.13, label: "London, England, GB", source: "city", guess: "tz" };
    h = ob._screen("ready");
    expect(h).toContain(esc(SETUP_X.readyNoLocSub("London, England, GB")));
    // the times step treats the stand-in as not set: Use my location and Skip, not Looks right
    expect(ob._screen("times")).toContain("A.obSkipLoc()");
    expect(ob._screen("times")).not.toContain(esc(SETUP_X.looksRight));
  });
});

describe("Enter exact numbers, left empty", () => {
  it("warns once instead of saving 0 silently; Continue again goes on", () => {
    A.obGo("owe"); A.obOwe("yes"); A.obExact();
    A.obNext();
    expect(toasts).toEqual([SETUP_X.exactEmpty]);
    A.obNext();
    expect(toasts).toHaveLength(1);
  });
});

describe("consent wording (legal checklist §4)", () => {
  it("names tasbīḥ, goals, fasts and reasons for not fasting; new re-consent bullets; the crash-report path", () => {
    for (const t of [CONSENT.what(false), CONSENT.reWhat("a@b.c")]) {
      expect(t).toContain("tasbīh, goals and notes, make-ups and fasts");
      expect(t).toContain("excused days and reasons for not fasting");
    }
    expect(CONSENT.reBullets).toHaveLength(3);
    expect(CONSENT.reBullets[0]).toContain("tasbīh counts, goals and fasts");
    expect(CONSENT.crashLater).toContain("Settings → Privacy & data → Send crash reports");
    expect(CONSENT.reVersion).toBe("2026-11-15"); // bumped on launch day, not before
  });
});

// Platform polish (Jan 2027): long-press menus (src/ctx-menu.js, views/home.js A.rowMenu, today.rowMenu), Android
// predictive back (src/back.js backWanted), the short What's new sheet after an update (views/whatsnew.js notes*).
// Harness copied from tests/row-swipe.test.js.
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { dkey } from "../src/util.js";
import * as today from "../src/today.js";

const DAY = new Date(2026, 10, 19, 12, 0); // Thursday
const KEY = dkey(DAY);
const S = store.defaultState(new Date(2026, 9, 1));
const UI = { view: "home" };
const clock = { now: DAY };
const calls = { toast: [], sheet: [], commit: 0, menus: [] };
vi.mock("../src/app.js", () => ({
  S, UI, A: {}, $: () => ({ classList: { contains: () => false } }), $$: () => [], NOW: () => clock.now, todayKey: () => dkey(clock.now),
  onRender() {}, onCommit() {}, commit() { calls.commit++; }, render() {}, go() {}, tick() {}, syncNav() {}, applyTheme() {}, resolvedTheme: () => "light",
  toast(m, o) { calls.toast.push([m, o]); }, touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: id => `<button class="info-btn" data-gl="${id}"></button>`, openSheet(h) { calls.sheet.push(h); }, closeSheet() {},
}));
vi.mock("../src/ctx-menu.js", async orig => ({ ...(await orig()), openMenu(anchor, items, o) { calls.menus.push({ anchor, items, o }); } }));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p }));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };

const { A } = await import("../src/app.js");
const home = await import("../src/views/home.js");
const { menuPlace } = await import("../src/ctx-menu.js");
const { backWanted } = await import("../src/back.js");
const wn = await import("../src/views/whatsnew.js");
await import("../src/views/onboarding.js");
const { UPDATE_NOTES, MENU, TODAY, COMMON } = await import("../src/strings.js");

const at = (p, mins = 20, d = DAY) => new Date(+timesFor(d, S.settings)[p] + mins * 60000);
function reset(gender = "m") {
  const fresh = store.defaultState(new Date(2026, 9, 1));
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, fresh);
  S.profile.onboarded = true;
  S.createdKey = "2026-10-01";
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  S.settings.method = "MoonsightingCommittee"; S.settings.asr = "hanafi"; S.settings.madhhab = "hanafi";
  store.applyGender(S, gender, { todayKey: KEY }, DAY);
  store.setPrayer(S, "2026-11-16", "Fajr", "ontime", new Date(2026, 10, 16, 7));
  S.settings.help = { tour: "done", tips: { tapAgain: true } };
  calls.toast.length = 0; calls.sheet.length = 0; calls.commit = 0; calls.menus.length = 0;
  clock.now = at("Asr", 30);
}
const anchor = {};

describe("long-press menu on a prayer row", () => {
  beforeEach(() => reset());
  it("offers the same statuses as the row's options sheet, then logs the one chosen with Undo", () => {
    A.rowMenu("Asr", KEY, anchor);
    const m = calls.menus.at(-1);
    expect(m.anchor).toBe(anchor);
    expect(m.o.label).toBe(MENU.prayer(home.pName("Asr", KEY)));
    const want = today.otherOptions(S, KEY, "Asr", clock.now, { all: true }).map(k => TODAY.prayedAs[k]);
    expect(m.items.map(i => i.label)).toEqual(want);
    expect(m.items.some(i => i.label === COMMON.clear)).toBe(false); // nothing stored yet
    m.items.find(i => i.label === TODAY.prayedAs.congregation).run();
    expect(store.prayerStatus(S, KEY, "Asr")).toBe("congregation");
    expect(typeof calls.toast.at(-1)[1].undo).toBe("function");
  });
  it("marks the stored status and adds Clear", () => {
    store.setPrayer(S, KEY, "Asr", "ontime", clock.now);
    A.rowMenu("Asr", KEY, anchor);
    const items = calls.menus.at(-1).items;
    expect(items.find(i => i.on).label).toBe(TODAY.prayedAs.ontime);
    const clear = items.find(i => i.label === COMMON.clear);
    expect(clear.sep).toBe(true);
    clear.run();
    expect(store.getDay(S, KEY).prayers.Asr).toBeUndefined();
  });
  it("a prayer that hasn't begun, or an excused day, opens the sheet instead", () => {
    A.rowMenu("Isha", KEY, anchor);
    expect(calls.menus).toHaveLength(0);
    expect(calls.sheet).toHaveLength(1);
    expect(today.rowMenu(S, KEY, "Isha", clock.now)).toBe(null);
    reset("f");
    store.setExcusedDay(S, KEY, true, clock.now);
    expect(today.rowMenu(S, KEY, "Asr", clock.now)).toBe(null);
  });
  it("without an anchor (no long press) it is the options sheet, as before", () => {
    A.rowMenu("Asr", KEY, null);
    expect(calls.menus).toHaveLength(0);
    expect(calls.sheet).toHaveLength(1);
  });
});

describe("menu placement", () => {
  const v = { width: 390, height: 844 }, m = { width: 240, height: 200 };
  it("sits below the row, its right edge by the row's, inside the screen", () => {
    const p = menuPlace({ top: 300, bottom: 360, left: 16, right: 374 }, m, v, { top: 47, bottom: 34 });
    expect(p).toEqual({ left: 126, top: 366, below: true });
  });
  it("goes above when there is no room below, and never under the status bar", () => {
    expect(menuPlace({ top: 700, bottom: 760, left: 16, right: 374 }, m, v, { top: 47, bottom: 34 })).toMatchObject({ top: 494, below: false });
    const tall = { width: 240, height: 760 };
    expect(menuPlace({ top: 400, bottom: 460, left: 16, right: 374 }, tall, v, { top: 47, bottom: 34 }).top).toBe(59);
  });
  it("keeps 12 px from the left edge on a narrow row", () => {
    expect(menuPlace({ top: 100, bottom: 150, left: 0, right: 100 }, m, v).left).toBe(12);
  });
});

describe("Android back: when the app takes it (predictive back)", () => {
  it("only on Today with nothing open does the system's back run", () => {
    expect(backWanted({ view: "home" })).toBe(false);
    expect(backWanted({ view: "home", sheet: true })).toBe(true);
    expect(backWanted({ view: "home", menu: true })).toBe(true);
    expect(backWanted({ view: "home", tour: true })).toBe(true);
    for (const view of ["tools", "progress", "settings", "calendar", "qibla", "qada", "onboard"]) expect(backWanted({ view })).toBe(true);
  });
});

describe("What's new after an update", () => {
  it("compares versions part by part", () => {
    expect(wn.compareVersions("2027.01.01", "2027.01.01")).toBe(0);
    expect(wn.compareVersions("2026.12.31", "2027.01.01")).toBe(-1);
    expect(wn.compareVersions("2027.1.15", "2027.01.02")).toBe(1);
    expect(wn.compareVersions(undefined, "2027.01.01")).toBe(-1);
  });
  it("is due once for someone already using Zad, and not while the new look's screen is due", () => {
    const st = { profile: { onboarded: true, whatsNew: wn.WHATS_NEW_ID } };
    expect(wn.notesDue(st)).toBe(true);
    wn.markNotesSeen(st);
    expect(wn.notesDue(st)).toBe(false);
    expect(st.profile.notesSeen).toBe(wn.NOTES_VERSION);
    expect(wn.notesDue({ profile: { onboarded: true } })).toBe(false); // the redesign screen first
    expect(wn.notesDue({ profile: { onboarded: false } })).toBe(false); // setting up
  });
  it("the new look's screen and set-up count as seen", () => {
    const st = { profile: { onboarded: true } };
    wn.markWhatsNewSeen(st);
    expect(wn.notesDue(st)).toBe(false);
  });
  it("lists 3 to 5 short lines", () => {
    const html = wn.notesBody(UPDATE_NOTES);
    const n = html.match(/class="wn-row"/g).length;
    expect(n).toBeGreaterThanOrEqual(3);
    expect(n).toBeLessThanOrEqual(5);
    for (const l of UPDATE_NOTES.lines) expect(l.length).toBeLessThan(70);
  });
  it("Settings → About opens it and marks it seen", () => {
    reset();
    S.profile.whatsNew = wn.WHATS_NEW_ID; delete S.profile.notesSeen;
    A.updateNotes();
    expect(S.profile.notesSeen).toBe(wn.NOTES_VERSION);
    expect(calls.sheet.at(-1)).toContain(UPDATE_NOTES.title);
  });
});

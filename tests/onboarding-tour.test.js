// The onboarding tour (7 Dec 2026): offered on You're all set ("Show me around" / "Skip, open Zad"), a spotlight tour
// of Today (views/tour.js, steps from guide.tourSteps), first-open tips on the calendar and Progress, the calendar
// button's name, and the Make-ups pill with a large number.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import * as store from "../src/store.js";
import * as F from "../src/features.js";
import { timesFor } from "../src/times.js";
import { dkey, addDays, fmt12 } from "../src/util.js";

const DAY = new Date(2026, 10, 19, 15, 0); // Thursday 19 November 2026, ʿAsr open (the tests run in America/Chicago)
const S = store.defaultState(new Date(2026, 9, 1));
const UI = { view: "home" };
const clock = { now: DAY };
const calls = { render: [] };

/* A small stand-in for the DOM: every element the tour asks for is there and drawn (390 × 844). */
function stub(extra = {}) {
  const o = {
    style: {}, dataset: {}, hidden: true, innerHTML: "", offsetHeight: 220, offsetLeft: 18, offsetWidth: 354, textContent: "1 h 31 min left",
    classList: { add() {}, remove() {}, contains: () => false },
    listeners: {}, removed: false,
    setAttribute() {}, focus() {}, appendChild() {}, insertAdjacentHTML() {}, scrollIntoView() {}, contains: () => false,
    addEventListener(t, f) { o.listeners[t] = f; },
    remove() { o.removed = true; },
    querySelector: () => stub(), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 20, top: 300, width: 350, height: 60, right: 370, bottom: 360 }),
    ...extra,
  };
  return o;
}
const els = {};
const made = [];
const phone = stub({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844, right: 390, bottom: 844 }), appendChild: e => made.push(e) });
const absent = new Set();
const $ = sel => {
  if (sel === "#phone") return phone;
  if (absent.has(sel)) return null;
  return (els[sel] ||= stub());
};
vi.mock("../src/app.js", () => ({
  S, UI, A: {}, $: sel => $(sel), $$: () => [], NOW: () => clock.now, todayKey: () => dkey(clock.now),
  onRender(fn) { calls.render.push(fn); }, onCommit() {}, commit() {}, render() {}, go() {}, tick() {}, syncNav() {}, applyTheme() {}, resolvedTheme: () => "light",
  toast() {}, touched() {}, revision: () => 1, avatarBtn: (x = "") => x, persist() {},
  glossBtn: () => "", openSheet() {}, closeSheet() {},
}));
const native = { on: false };
vi.mock("../src/platform.js", () => ({
  isNative: () => native.on, pageUrl: p => p, currentPosition: async () => ({ lat: 41.88, lng: -87.63 }), cityName: async () => "Chicago",
  notificationsGranted: async () => false, requestNotifications: async () => true, authenticate: async () => {},
}));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null }, signIn: async () => {}, signOut: async () => {}, agreeConsent: async () => {} }));
vi.mock("../src/crash.js", () => ({ setCrashReporting() {}, crashSupported: () => false }));
const plat = { id: "web" };
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => plat.id, isNativePlatform: () => plat.id !== "web" } }));
globalThis.addEventListener ||= () => {};
globalThis.document = {
  activeElement: null, addEventListener() {}, getElementById: () => null, documentElement: { dataset: {} },
  createElement: () => stub(), contains: () => false,
  querySelector: sel => $(sel), querySelectorAll: sel => (sel.includes(".zt-hero >") ? [stub()] : []),
};

const { A } = await import("../src/app.js");
const G = await import("../src/guide.js");
const home = await import("../src/views/home.js");
const tour = await import("../src/views/tour.js");
const cal = await import("../src/views/calendar.js");
const prog = await import("../src/views/progress.js");
await import("../src/views/onboarding.js");
const { TOUR, TODAY, GUIDE, CALENDAR, ROW_SWIPE, NOTIFY } = await import("../src/strings.js");
A.go = () => {};

function reset({ gender = "m" } = {}) {
  const fresh = store.defaultState(new Date(2026, 9, 1));
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, fresh);
  S.profile.onboarded = true; S.profile.name = "Raheem";
  S.createdKey = "2026-10-01";
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  store.applyGender(S, gender, { todayKey: dkey(DAY) }, DAY);
  S.settings.help = { tour: "done", tips: {} };
  clock.now = DAY; UI.view = "home"; absent.clear(); made.length = 0; native.on = false; plat.id = "web";
  A.tourEnd?.();
}
const overlay = () => made.at(-1);
const startTour = () => { G.queueTour(S); tour._tour.start(); return overlay(); };

describe("You're all set offers the tour", () => {
  beforeEach(() => reset());
  const readyHtml = () => {
    UI.view = "onboard";
    const root = stub({ firstChild: null });
    els["#v-onboard"] = root;
    A.obGo("ready");
    for (const f of calls.render) f();
    return root.innerHTML;
  };
  it("a card, 'A quick look around · about a minute', with Show me around and Skip, open Zad", () => {
    const h = readyHtml();
    expect(h).toContain('class="ob-offer"');
    expect(h).toContain(TOUR.offerT);
    expect(TOUR.offerP).toMatch(/About a minute\.$/);
    expect(h).toContain(`onclick="A.obReadyOpen(true)">${TOUR.showMe}</button>`);
    expect(h).toContain(`onclick="A.obReadyOpen(false)">${TOUR.skipOpen}</button>`);
  });
  it("Show me around queues the tour; Skip, open Zad doesn't", () => {
    S.profile.onboarded = false;
    A.obReadyOpen(true);
    expect(S.profile.onboarded).toBe(true);
    expect(G.tourDue(S)).toBe(true);
    reset(); S.profile.onboarded = false;
    A.obReadyOpen(false);
    expect(S.profile.onboarded).toBe(true);
    expect(G.tourDue(S)).toBe(false);
  });
});

describe("the tour on Today", () => {
  beforeEach(() => reset());
  it("starts on the arch, steps through, and Skip ends it for good", () => {
    const el = startTour();
    expect(A.tourActive()).toBe(true);
    expect(tour._tour.step().id).toBe("now");
    expect(el.innerHTML).toContain(TOUR.nowT);
    expect(el.innerHTML).toContain('class="tour-skip" onclick="A.tourEnd()"');
    A.tourNext();
    expect(tour._tour.step().id).toBe("row");
    A.tourEnd(); // Skip
    expect(A.tourActive()).toBe(false);
    expect(el.removed).toBe(true);
    expect(S.settings.help.tour).toBe("done");
    expect(G.tourDue(S)).toBe(false);
  });
  it("Escape ends it too", () => {
    const el = startTour();
    el.listeners.keydown({ key: "Escape", preventDefault() {}, stopPropagation() {} });
    expect(A.tourActive()).toBe(false);
    expect(S.settings.help.tour).toBe("done");
  });
  it("the row step: swipe to log, with a demo of on time, congregation and options (brother)", () => {
    const el = startTour(); A.tourNext();
    const h = el.innerHTML;
    expect(TOUR.rowT).toBe("Swipe to log");
    expect(h).toContain(`<h3 id="tourT">${TOUR.rowT}</h3>`);
    expect(h).toContain('class="tour-swd" aria-hidden="true"');
    expect(h).toContain('class="tour-sw anim"');
    for (const t of [ROW_SWIPE.ontime, ROW_SWIPE.congregation, ROW_SWIPE.more]) expect(h).toContain(`<b>${t}</b>`);
    // still frames for reduced motion: on time, congregation, options
    for (const c of ["at-ontime", "at-cong", "at-more"]) expect(h).toContain(`class="tour-sw ${c}"`);
    expect(h).toContain('<span class="nm">ʿAsr</span>'); // the prayer that's in now
    expect(h).toContain(TOUR.rowP.brother);
    expect(TOUR.rowP.brother).toMatch(/Keep going if you prayed with the congregation/);
    expect(h).toContain(TOUR.leftP(false)); // excused days are off for brothers
    expect(h).not.toContain("excused</b>");
    expect(h).toContain(TOUR.tapP);
    for (const old of ["tour-cycle", "1 tap", "2 taps", "press and hold", "third tap"]) expect(h).not.toContain(old);
  });
  it("the row step for a sister: no congregation, and excused in the left swipe", () => {
    reset({ gender: "f" });
    const el = startTour(); A.tourNext();
    const h = el.innerHTML;
    expect(h).toContain('class="tour-swd sis"');
    expect(h).not.toContain(ROW_SWIPE.congregation);
    expect(h).not.toContain("at-cong");
    expect(h).toContain(`<b>${ROW_SWIPE.ontime}</b>`);
    expect(h).toContain(`<b>${ROW_SWIPE.more}</b>`);
    expect(h).toContain(TOUR.rowP.sister);
    expect(TOUR.rowP.sister).not.toMatch(/congregation|others/i);
    expect(h).toContain("Swipe left for <b>missed</b>, <b>made up</b> or <b>excused</b>.");
  });
  it("the swipe demo respects reduced motion (still frames) in the CSS", () => {
    const css = readFileSync("src/css/tour.css", "utf8");
    const rm = css.slice(css.lastIndexOf("@media (prefers-reduced-motion:reduce)"));
    expect(rm).toMatch(/.tour-sw.anim{display:none}/);
    expect(rm).toMatch(/.tour-sw-frames{display:grid}/);
  });
  it("Read mentions the sīrah story with the weekly āyah, hadīth and duʿāʾ", () => {
    expect(TOUR.readP).toContain("āyah, hadīth, duʿāʾ and sīrah story each week");
    expect(TOUR.readLine("")).toContain("āyah, hadīth, duʿāʾ and sīrah story each week");
  });
  it("the calendar step shows a week and a day ahead with its real prayer times", () => {
    const el = startTour(); A.tourNext(); A.tourNext();
    expect(tour._tour.step().id).toBe("cal");
    const ahead = addDays(DAY, 3), t = timesFor(ahead, S.settings);
    expect(el.innerHTML).toContain(TOUR.calAhead("Sunday 22 November"));
    expect(el.innerHTML).toContain(`<span>Fajr<b>${fmt12(t.Fajr).replace(/ [AP]M$/, "")}</b></span>`);
    expect(el.innerHTML).toContain("<span>Zuhr<b>");
    expect(el.innerHTML).toContain("<span>ʿIshāʾ<b>");
    expect((el.innerHTML.match(/class="d /g) || []).length).toBe(7);
  });
  it("a step whose target isn't on Today is skipped", () => {
    absent.add("#v-home .zt-pills");
    startTour();
    for (let i = 0; i < 3; i++) A.tourNext();
    expect(tour._tour.step().id).toBe("tabs");
  });
  it("Just prayers: the arch, the row, the calendar, Settings and the end", () => {
    F.applyPreset(S, "prayers");
    startTour();
    const seen = [tour._tour.step().id];
    while (A.tourActive() && seen.length < 10) { A.tourNext(); if (A.tourActive()) seen.push(tour._tour.step().id); }
    expect(seen).toEqual(["now", "row", "cal", "me", "finish"]);
  });
  it("the sister's reminder shows On time and Snooze only", () => {
    reset({ gender: "f" }); native.on = true;
    const el = startTour();
    while (tour._tour.step().id !== "finish") A.tourNext();
    expect(el.innerHTML).toContain('<div class="acts"><span>On time</span><span>Snooze 10 min</span></div>');
  });
  it("the reminder's Snooze shows the length chosen in Settings", () => {
    reset({ gender: "f" }); native.on = true;
    S.settings.snoozeMin = 20;
    const el = startTour();
    while (tour._tour.step().id !== "finish") A.tourNext();
    expect(el.innerHTML).toContain('<div class="acts"><span>On time</span><span>Snooze 20 min</span></div>');
    expect(el.innerHTML).toContain(TOUR.finP(20));
  });
  it("ends with Log from anywhere on the phone app, and You're all set on the web", () => {
    native.on = true;
    let el = startTour();
    while (tour._tour.step().id !== "finish") A.tourNext();
    expect(el.innerHTML).toContain(TOUR.finT);
    expect(el.innerHTML).toContain(TOUR.finFoot);
    expect(el.innerHTML).toContain(TOUR.finP(10));
    // the reminder's own words and real buttons (notify.js), Snooze included
    expect(el.innerHTML).toContain(`<b class="ti">${NOTIFY.prayerTitle("ʿAsr")}</b><p class="bd">${NOTIFY.prayerBody("ʿAsr").replaceAll("'", "&#39;")}</p>`);
    expect(el.innerHTML).toContain("<span>Jamāʿah</span><span>On time</span><span>Snooze 10 min</span>"); // the notification bar's word (31 Dec 2026)
    expect(el.innerHTML).toContain("Press and hold the Zad icon for shortcuts.");
    expect(el.innerHTML).not.toContain("Siri"); // not an iPhone
    A.tourEnd();
    plat.id = "ios";
    el = startTour();
    while (tour._tour.step().id !== "finish") A.tourNext();
    expect(el.innerHTML).toContain(TOUR.finMore(true, "ʿAsr"));
    expect(TOUR.finMore(true, "ʿAsr")).toBe("Press and hold the Zad icon for shortcuts. Or say “Hey Siri, log ʿAsr in Zad”.");
    A.tourEnd();
    plat.id = "web";
    native.on = false;
    el = startTour();
    while (tour._tour.step().id !== "finish") A.tourNext();
    expect(el.innerHTML).toContain(GUIDE.finishT.replace("'", "&#39;"));
    expect(el.innerHTML).not.toContain(TOUR.finT);
  });
});

describe("first-open tips (calendar, Progress)", () => {
  beforeEach(() => reset());
  it("the calendar shows its tip until Got it, and Replay brings it back", () => {
    UI.view = "calendar";
    const root = stub(); els["#v-calendar"] = root;
    A.calOpen();
    for (const f of calls.render) f();
    expect(root.innerHTML).toContain('data-tip="cal"');
    expect(root.innerHTML).toContain(TOUR.tipCal[0]);
    expect(root.innerHTML).not.toContain(CALENDAR.tapDayAll); // the tip says it
    A.firstTipGot("cal");
    expect(S.settings.help.tips.cal).toBe(true);
    for (const f of calls.render) f();
    expect(root.innerHTML).not.toContain('data-tip="cal"');
    expect(root.innerHTML).toContain(CALENDAR.tapDayAll);
    G.replayTour(S);
    expect(G.tipDue(S, "cal")).toBe(true);
  });
  it("Progress names its other chapters; Got it remembers it", () => {
    expect(prog.progressTipParas(["reflect", "week", "charts", "makeups"])[1]).toBe("Swipe across for <b>Week</b>, <b>Charts</b> and <b>Make-ups</b>.");
    expect(prog.progressTipParas(["reflect", "week", "charts"])[1]).toBe("Swipe across for <b>Week</b> and <b>Charts</b>.");
    expect(tour.firstTip("progress", ["x"], "pr-tip")).toContain('data-tip="progress"');
    A.firstTipGot("progress");
    expect(S.settings.help.tips.progress).toBe(true);
    expect(tour.firstTip("progress", ["x"], "pr-tip")).toBe("");
  });
});

describe("two small fixes on Today", () => {
  beforeEach(() => reset());
  it("the calendar button is called Calendar", () => {
    expect(TODAY.calendar).toBe("Calendar");
    expect(home._today.topBar(clock.now)).toContain('class="zt-ib" aria-label="Calendar"');
  });
  it("Make-ups with a very large number wraps after the dot instead of being cut off", () => {
    Object.assign(S.qada, { Fajr: 531, Dhuhr: 531, Asr: 531, Maghrib: 531, Isha: 531, Witr: 531, fasts: 45 });
    const h = home._today.restHTML(clock.now, dkey(clock.now), false);
    expect(h).toContain('<em><span class="nw">3,186 prayers ·</span> <span class="nw">45 fasts</span></em>');
    expect(home.wrapParts("8 left")).toBe("8 left");
    const css = readFileSync("src/css/today.css", "utf8");
    const em = css.match(/\.zt-pill em\{[^}]*\}/)[0];
    expect(em).not.toMatch(/nowrap|ellipsis/);
    expect(css).toMatch(/\.zt-pill em \.nw\{white-space:nowrap\}/);
  });
  it("How statuses work puts swiping first, with tapping and press and hold as also working", () => {
    expect(GUIDE.stLead(true)).toMatch(/^Each prayer gets one status. On Today, swipe a prayer right for on time, and keep going for congregation. Swipe left for every other choice./);
    expect(GUIDE.stLead(true)).toContain("Tapping also works: once for on time, again for congregation, a third time to clear it.");
    expect(GUIDE.stLead(false)).toMatch(/^Each prayer gets one status. On Today, swipe a prayer right for on time, and left for every other choice./);
    expect(GUIDE.stLead(false)).not.toContain("congregation");
    for (const c of [true, false]) expect(GUIDE.stLead(c)).toContain("Press and hold, or ⋯, also has every choice.");
    expect(GUIDE.prayerP).toBeUndefined(); expect(GUIDE.prayerAltP).toBeUndefined();
  });
  it("Help's Replay row says what the tour covers", () => {
    expect(GUIDE.replaySub).toBe("A one-minute look at Today, the calendar, Read and Progress");
  });
});

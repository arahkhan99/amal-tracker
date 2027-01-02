// Ramadan on screen (src/views/ramadan.js): Today's card by phase, the fast's buttons and Undo, the calendar's Fast
// line, Make-ups, Settings' season, Eid, the content gate and the hidden preview. Chicago (the test machine's zone).
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { dkey } from "../src/util.js";

const S = store.defaultState(new Date(2027, 0, 1));
S.profile.onboarded = true;
S.createdKey = "2027-01-01";
const clock = { now: new Date(2027, 1, 19, 12, 0) };
const sheets = [], toasts = [];
const A = {};
vi.mock("../src/app.js", () => ({
  S, UI: { view: "home" }, A, $: () => null, $$: () => [], NOW: () => clock.now, todayKey: () => dkey(clock.now),
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, toast: (m, o) => toasts.push([m, o]), touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet: h => sheets.push(h), closeSheet() {},
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p }));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };
const mem = {};
globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
globalThis.sessionStorage = { getItem: k => (k in mem ? mem["s:" + k] ?? null : mem["s:" + k] ?? null), setItem: (k, v) => { mem["s:" + k] = String(v); } };

const V = await import("../src/views/ramadan.js");
const RM = await import("../src/ramadan.js");
const { setHijriSource } = await import("../src/hijri.js");
const { timesFor } = await import("../src/times.js");
const { fmt12 } = await import("../src/util.js");

beforeEach(() => {
  S.days = {}; S.qada.fasts = 0; S.settings.ramadan = {};
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  S.settings.excusedDays = true;
  setHijriSource(() => ({ method: "umalqura" }));
  RM.setPreviewShift(0);
  clock.now = new Date(2027, 1, 19, 12, 0); // day 12, midday
  sheets.length = 0; toasts.length = 0;
});

describe("Today's card", () => {
  // compact card (owner, 1 Jan 2027): the day with both times (no AM / PM: read aloud in full) · the countdown with the fast
  it("day 12 at midday: the day, both times with ifṭār due and its countdown, the two buttons", () => {
    const h = V.ramadanLead();
    expect(h).toContain("Ramadan · Day 12");
    expect(h).toMatch(/zt-ram-t"><small><span aria-hidden="true">Suhūr<\/span><span class="vh">Suhūr ends<\/span><\/small><b>\d+:\d\d<span class="vh"> AM<\/span><\/b>/);
    expect(h).toMatch(/zt-ram-t due"><small>Iftār<\/small><b>\d+:\d\d<span class="vh"> PM<\/span><\/b>/);
    expect(h).toMatch(/<span class="zt-ram-nx"><span class="zt-ram-nl">Iftār <\/span><em class="zt-ram-cd">in \d/);
    expect(h).toMatch(/aria-label="Fasting today"[^>]*>[^]*?Fasting<\/button>/);
    expect(h).toContain("Not fasting");
    expect(h).not.toContain("Preview");
    expect(h).not.toContain("Follow your local masjid"); // in Settings → Ramadan now
    // two lines: the heading line and the fast's line, nothing else
    expect(h.match(/<(div|p) class="zt-ram-/g)).toHaveLength(3); // hd, fast, bs
  });
  it("after Maghrib the Hijri day has turned: Night 13, tomorrow's suḥūr, and the question with Yes / No", () => {
    clock.now = new Date(2027, 1, 19, 19, 0);
    const h = V.ramadanLead();
    expect(h).toContain("Ramadan · Night 13");
    expect(h).toMatch(/zt-ram-t due"><small><span aria-hidden="true">Suhūr/);
    expect(h).toContain("Did you complete today’s fast?");
    expect(h).toMatch(/aria-label="Yes, fasted"[^>]*>[^]*?Yes<\/button>/);
    expect(h).toMatch(/aria-label="Not fasting"[^>]*>No<\/button>/);
    expect(h).not.toContain("zt-ram-cd"); // the question takes the line
  });
  it("logged: the countdown and what was logged; not fasting: no countdown", () => {
    store.setFast(S, "2027-02-19", "fasted");
    let h = V.ramadanLead();
    expect(h).toMatch(/zt-ram-fast done"><span class="zt-ram-nx">[^]*zt-ram-cd[^]*Fasting today[^]*Change/);
    store.setFast(S, "2027-02-19", "notFasting", "illness");
    h = V.ramadanLead();
    expect(h).toContain("Not fasting · Illness");
    expect(h).not.toContain("zt-ram-cd");
  });
  it("the settings say to follow the local masjid", () => {
    const page = V.ramadanSettingsPage({ head: () => "", group: (t, rows, foot = "") => rows.join("") + foot, switchRow: () => "" });
    expect(page).toContain("Follow your local masjid if its times differ.");
  });
  it("an odd night of the last ten says so (in the kicker); Eid eve has no suḥūr and says Eid is tomorrow", () => {
    clock.now = new Date(2027, 2, 1, 20, 0); // day 22 evening: night 23
    expect(V.ramadanLead()).toContain("Odd night 23");
    expect(V.ramadanLead()).toContain('title="An odd night of the last ten"');
    clock.now = new Date(2027, 2, 8, 20, 0); // day 29 evening
    const h = V.ramadanLead();
    expect(h).toContain("Eid is tomorrow");
    expect(h).not.toContain("Suhūr ends");
  });
  it("outside Ramadan, or with Ramadan mode Off: nothing", () => {
    clock.now = new Date(2027, 0, 10, 12);
    expect(V.ramadanLead()).toBe("");
    clock.now = new Date(2027, 1, 19, 12);
    S.settings.ramadan = { mode: "off" };
    expect(V.ramadanLead()).toBe("");
    expect(V.ramadanRest()).toBe("");
  });
  it("Eid day: the greeting and the month's summary", () => {
    store.setFast(S, "2027-02-10", "fasted"); store.setFast(S, "2027-02-11", "notFasting", "travel");
    clock.now = new Date(2027, 2, 9, 9);
    expect(V.eidGreeting()).toBe("Eid Mubārak");
    const h = V.ramadanLead();
    expect(h).toContain("Eid Mubārak");
    expect(h).toContain("1 of 29 fasts kept · 1 to make up");
    clock.now = new Date(2027, 2, 10, 9);
    expect(V.eidGreeting()).toBe("");
    expect(V.ramadanLead()).toBe("");
  });
  it("the reviewed cards stay hidden while the content isn't approved", () => {
    expect(V.ramadanRest()).toBe("");
    clock.now = new Date(2027, 2, 6, 10); // day 27: Sadaqat al-Fitr time
    expect(V.ramadanLead()).not.toContain("Sadaqat");
  });
});

describe("logging the fast", () => {
  it("Fasting today, with Undo", () => {
    A.rmFast("fasted");
    expect(S.days["2027-02-19"].fast).toBe("fasted");
    const [msg, opts] = toasts.at(-1);
    expect(msg).toBe("Fast logged. Alhamdulillah.");
    opts.undo();
    expect(S.days["2027-02-19"].fast).toBeUndefined();
    expect(V.ramadanLead()).toContain("Fasting today");
  });
  it("Not fasting → the reasons; a reason adds a make-up fast; the card then says so with Change", () => {
    A.rmFastSheet("2027-02-19", true);
    const sh = sheets.at(-1);
    for (const w of ["Illness", "Travelling", "Hayd or nifās", "Another reason"]) expect(sh).toContain(w);
    expect(sh).not.toContain("Fasting today"); // the reasons only
    A.rmWhy("travel");
    expect(S.qada.fasts).toBe(1);
    expect(toasts.at(-1)[0]).toBe("Added to your make-up fasts");
    expect(V.ramadanLead()).toContain("Not fasting · Travelling");
    toasts.at(-1)[1].undo();
    expect(S.qada.fasts).toBe(0);
  });
  it("Sadaqat al-Fitr given: stamped (store.setFitr), so another phone's later edit of the day keeps it", () => {
    clock.now = new Date(2027, 2, 6, 10);
    const key = "2027-03-06";
    A.rmFitr(key);
    expect(S.days[key].fitr).toBe(true);
    expect(S.days[key].at["v:fitr"]).toBeGreaterThan(0);
    const other = { prayers: { Dhuhr: "ontime" }, amal: {}, note: "", u: S.days[key].u + 1000 };
    expect(store.mergeDay(S.days[key], other).fitr).toBe(true);
    expect(store.mergeDay(other, S.days[key]).fitr).toBe(true);
  });
  it("the hayd reason is offered only while excused days are on", () => {
    S.settings.excusedDays = false;
    A.rmFastSheet("2027-02-19");
    expect(sheets.at(-1)).not.toContain("Hayd or nifās");
  });
  it("the calendar's day sheet has a Fast line on Ramadan days only", () => {
    store.setFast(S, "2027-02-18", "notFasting", "illness");
    expect(V.fastDayLine("2027-02-18", "")).toContain("Not fasting · Illness");
    expect(V.fastDayLine("2027-02-17", "")).toContain("Not logged");
    expect(V.fastDayLine("2027-01-10", "")).toBe("");
  });
});

describe("the Qurʾān planner's Ramadan preset, offered once", () => {
  it("from the last week of Shaʿbān to day 3, until hidden", () => {
    clock.now = new Date(2027, 1, 2, 12); // 25 Shaʿbān
    expect(V.ramadanRest()).toContain("Plan your Qurʾān for Ramadan");
    clock.now = new Date(2027, 1, 12, 12); // day 5
    expect(V.ramadanRest()).toBe("");
    clock.now = new Date(2027, 1, 9, 12); // day 2
    expect(V.ramadanRest()).toContain("Plan your Qurʾān for Ramadan");
    A.rmHide("plan-1448");
    expect(V.ramadanRest()).toBe("");
  });
});

describe("Make-ups", () => {
  it("'2 from Ramadan 1448' under Fasts in Ramadan and Shawwāl; the card once after Ramadan, until hidden", () => {
    store.setFast(S, "2027-02-10", "notFasting", "illness");
    store.setFast(S, "2027-02-12", "notFasting", "other");
    expect(V.fastsFromRamadan()).toBe("2 from Ramadan 1448");
    expect(V.makeupsRamadanCard()).toBe(""); // still Ramadan
    clock.now = new Date(2027, 2, 15, 12);
    expect(V.makeupsRamadanCard()).toContain("You have 2 fasts to make up from Ramadan.");
    A.rmHide("mk-1448");
    expect(V.makeupsRamadanCard()).toBe("");
    clock.now = new Date(2027, 4, 1, 12); // Dhu al-Qaʿdah
    expect(V.fastsFromRamadan()).toBe("");
  });
});

describe("the suḥūr margin (Settings → Ramadan, off by default)", () => {
  // the compact card's time: "5:29" and, for screen readers, " AM"
  const tm = d => { const [t, ap] = fmt12(d).split(" "); return `Suhūr ends</span></small><b>${t}<span class="vh"> ${ap}</span></b>`; };
  const page = () => V.ramadanSettingsPage({ head: () => "", group: (t, rows, foot = "") => rows.join("") + foot, switchRow: o => `[${o.key}:${o.on ? "on" : "off"}:${o.sub}]${o.extra || ""}` });
  it("off: suḥūr ends at Fajr; the switch then the minutes 5 / 10 / 15 (10 first)", () => {
    const fajr = timesFor(new Date(2027, 1, 20), S.settings).Fajr;
    clock.now = new Date(2027, 1, 19, 19, 0); // evening: tomorrow's suhūr is due
    expect(V.ramadanLead()).toContain(tm(fajr));
    expect(page()).toContain("[rm-margin:off:End suhūr a few minutes before Fajr]");
    A.rmMargin();
    expect(RM.ramadanSettings(S).suhoorMargin).toBe(10);
    expect(page()).toContain("[rm-margin:on:Suhūr ends 10 min before Fajr]");
    expect(page()).toContain('aria-pressed="true" onclick="A.rmMargin(10)"');
    expect(page()).toContain("[rm-suhoor:off:30 min before suhūr ends]");
    A.rmMargin(15);
    expect(RM.ramadanSettings(S).suhoorMargin).toBe(15);
    expect(V.ramadanLead()).toContain(tm(new Date(+fajr - 15 * 60000)));
    A.rmMargin();
    expect(RM.ramadanSettings(S).suhoorMargin).toBe(0);
    expect(page()).not.toContain("A.rmMargin(5)");
  });
  it("on: the countdown runs to Fajr less the margin; from then the card counts down to ifṭār", () => {
    S.settings.ramadan = { suhoorMargin: 10 };
    const fajr = timesFor(new Date(2027, 1, 19), S.settings).Fajr;
    clock.now = new Date(+fajr - 25 * 60000);
    expect(V.ramadanLead()).toMatch(/zt-ram-t due"><small><span aria-hidden="true">Suhūr[^]*?<span class="zt-ram-nl">Suhūr <\/span><em class="zt-ram-cd">in 15 min/);
    expect(V.ramadanSig()).toBe("suhoorsuhoor");
    clock.now = new Date(+fajr - 5 * 60000); // suhūr has ended, Fajr hasn't begun
    expect(V.ramadanLead()).toMatch(/zt-ram-t due"><small>Iftār/);
    expect(V.ramadanSig()).toBe("fastiftar"); // Today redraws (views/home.js model)
  });
});

describe("Settings and the preview", () => {
  it("Settings shows Ramadan from the middle of Shaʿbān until Eid", () => {
    expect(V.ramadanSettingsShown(new Date(2027, 0, 10))).toBe(false);
    expect(V.ramadanSettingsShown(new Date(2027, 1, 1))).toBe(true);
    expect(V.ramadanSettingsShown(new Date(2027, 2, 12))).toBe(false);
    A.rmSet("suhoorAlert");
    expect(RM.ramadanSettings(S).suhoorAlert).toBe(true);
    A.rmSet("mode");
    expect(RM.ramadanOn(S)).toBe(false);
  });
  it("five taps on the version unlock the preview; a day makes any date Ramadan for this run", () => {
    clock.now = new Date(2027, 0, 5, 12);
    expect(V.previewUnlocked()).toBe(false);
    for (let i = 0; i < 5; i++) A.rmVersionTap();
    expect(V.previewUnlocked()).toBe(true);
    expect(V.ramadanSettingsShown()).toBe(false);
    A.rmPreview(12);
    expect(V.previewValue()).toBe("Day 12");
    expect(V.ramadanLead()).toContain("Ramadan · Day 12");
    expect(V.ramadanLead()).toContain("Preview");
    expect(V.ramadanSettingsShown()).toBe(true);
    A.rmPreview("eid");
    expect(V.eidGreeting()).toBe("Eid Mubārak");
    A.rmPreview(null);
    expect(V.ramadanLead()).toBe("");
    expect(V.previewValue()).toBe("Off");
  });
});

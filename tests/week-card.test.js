// Read → For today: the This week card (7 Dec 2026, option A): tabs Āyah · Hadīth · Duʿāʾ · Sīrah (a gold dot while that
// reading is unopened this week) over one panel each in a sideways track: the āyah's Arabic with a faint reference, the
// duʿāʾ's Arabic, the hadīth's and the sīrah's title; a panel opens its reading; the week's dates and "See all ›" under them.
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";

const S = store.defaultState(new Date(2026, 10, 1));
S.profile.onboarded = true;
S.createdKey = "2026-11-01";
S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago, IL", source: "gps" };
const THU = new Date(2026, 10, 19), K = "2026-11-19";
const clock = { now: new Date(+timesFor(THU, S.settings).Asr + 20 * 60000) };
const UI = { view: "tools" };
const A = {};
const sheets = [];
vi.mock("../src/app.js", () => ({
  S, UI, A, $: () => null, $$: () => [], NOW: () => clock.now, todayKey: () => K,
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, toast() {}, touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet: h => sheets.push(h), closeSheet() {}, replaceState() {}, systemIsDark: () => false,
}));
vi.mock("../src/platform.js", () => ({
  isNative: () => false, pageUrl: p => p, currentPosition() {}, cityName() {}, searchCity() {}, saveFile() {}, pickFile() {},
  biometryAvailable: async () => true, authenticate: async () => true, requestNotifications: async () => true,
}));
vi.mock("../src/cloud.js", () => ({
  cloud: { available: true, user: null, lastSync: 0 }, signIn() {}, signOut: async () => {}, sync: async () => {}, deleteAccount() {}, keepAccount() {},
  hijriEditors: {}, refreshHijriCommittee: async () => false, saveCommitteeMonth() {}, agreeConsent() {},
}));
vi.mock("../src/notify.js", () => ({ reschedule() {}, askForExactAlarms: async () => true, exactAlarmStatus: async () => true, SNOOZE_MINS: [5, 10, 15, 20, 30], snoozeMinOf: st => st?.snoozeMin || 10 }));
vi.mock("../src/widget-bridge.js", () => ({ refreshWidgets: async () => {}, addTile: async () => null }));
vi.mock("../src/crash.js", () => ({ setCrashReporting() {}, crashSupported: () => false }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };
const mem = {};
globalThis.localStorage ||= { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };

const { _chapters: R, weekArSize } = await import("../src/views/read.js");
await import("../src/views/home.js"); // A.weekItem (the reading's own sheet)
const { loadContent, thisWeek } = await import("../src/content.js");
const { READ, WEEK_UI } = await import("../src/strings.js");
const F = await import("../src/features.js");
await loadContent();
const { esc } = await import("../src/util.js");
const IDS = ["ayah", "hadith", "dua", "seerah"];
/** The card's HTML on its own. */
const card = (now = clock.now) => { const h = R.today(now), i = h.indexOf('<section class="rd-wc'); return i < 0 ? "" : h.slice(i, h.indexOf("</section>", i) + 10); };
/** One tab's button, and one panel (its wrapper and button). */
const tab = (h, id) => h.match(new RegExp(`<button type="button" role="tab" class="rd-wt[^"]*" id="rd-wt-${id}"[^>]*>(.*?)</button>`));
const panel = (h, id) => h.match(new RegExp(`<div class="rd-wp ${id}[^"]*" role="tabpanel" id="rd-wp-${id}"[^>]*><button type="button" class="rd-wpb"[^>]*>(.*?)</button></div>`));
/** What the card shows (its text, no attributes). */
const visible = h => h.replace(/<[^>]*>/g, " ");

beforeEach(() => {
  localStorage.removeItem("zad-wk-opened");
  sheets.length = 0; delete S.days[K]; delete UI.weekTab; clock.now = new Date(+timesFor(THU, S.settings).Asr + 20 * 60000);
  S.settings.features = { ...S.settings.features, week: true, tools: true };
});

describe("the This week card: four tabs over four panels", () => {
  it("sits above Today's reading; tabs Āyah · Hadīth · Duʿāʾ · Sīrah, each controlling its panel, in that order", () => {
    const h = R.today(clock.now), c = card();
    expect(h.indexOf("rd-wc")).toBeLessThan(h.indexOf("zt-chh"));
    expect(c).toContain('<div class="rd-wts" role="tablist"');
    let last = -1;
    for (const id of IDS) {
      const t = tab(c, id), p = panel(c, id);
      expect(t, id).toBeTruthy(); expect(p, id).toBeTruthy();
      expect(t[0]).toContain(`aria-controls="rd-wp-${id}"`);
      expect(p[0]).toContain(`aria-labelledby="rd-wt-${id}"`);
      expect(t[1]).toContain(`<span class="l">${esc(WEEK_UI.tabs[id])}`);
      expect(c.indexOf(`id="rd-wt-${id}"`)).toBeGreaterThan(last); last = c.indexOf(`id="rd-wt-${id}"`);
    }
    expect(c.match(/role="tab"/g)).toHaveLength(4);
    expect(c.match(/role="tabpanel"/g)).toHaveLength(4);
    expect(c).toContain('<div class="rd-wtr" onscroll="A.readWeekScroll(this)">');
  });
  it("drawn on the Āyah; a tab is remembered as UI state without changing the HTML (a redraw touches nothing)", () => {
    const before = card();
    expect(tab(before, "ayah")[0]).toMatch(/class="rd-wt on"[^>]*aria-selected="true"[^>]*tabindex="0"/);
    expect(tab(before, "dua")[0]).toMatch(/class="rd-wt"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
    expect(before).toMatch(/data-f="wp-ayah" tabindex="0"/);
    expect(before).toMatch(/data-f="wp-dua" tabindex="-1"/);
    for (const [i, id] of IDS.entries()) expect(tab(before, id)[0]).toContain(`onclick="A.readWeekTab(${i})"`);
    A.readWeekTab(2); // no track in the test: only the state (the browser lands a card drawn afresh on it, weekLand)
    expect(UI.weekTab).toBe(2);
    expect(card()).toBe(before);
  });
});

describe("the panels: only the content's own Arabic, or the title", () => {
  it("Āyah: its Arabic and a faint reference only (15–21 Nov: Not an atom lost)", () => {
    const ay = thisWeek(clock.now).ayah, p = panel(card(), "ayah");
    expect(ay.title).toBe("Not an atom lost");
    expect(p[1]).toBe(`<span class="ar" lang="ar" dir="rtl">${esc(ay.ar)}</span><span class="src">Qurʾān 99:7</span>`);
    expect(card()).not.toContain(esc(ay.en.slice(0, 20))); // no translation on the card
  });
  it("Duʿāʾ: its Arabic only", () => {
    const d = thisWeek(clock.now).dua;
    expect(d.ar).toBeTruthy();
    expect(panel(card(), "dua")[1]).toBe(`<span class="ar" lang="ar" dir="rtl">${esc(d.ar)}</span>`);
  });
  it("Hadīth and Sīrah (no Arabic in the content): the title", () => {
    const c = thisWeek(clock.now);
    for (const id of ["hadith", "seerah"]) expect(panel(card(), id)[1]).toBe(`<span class="ti">${esc(c[id].title)}</span>`);
  });
  it("a tap on a panel opens that reading", () => {
    const c = card();
    for (const id of IDS) expect(panel(c, id)[0]).toContain(`onclick="A.readWeekItem('${id}')" aria-label="${esc(READ.weekPanel(WEEK_UI[id], thisWeek(clock.now)[id].title))}"`);
    A.readWeekItem("ayah");
    expect(sheets.pop()).toContain(esc(thisWeek(clock.now).ayah.ar));
    A.readWeekItem("hadith");
    expect(sheets.pop()).toContain(esc(WEEK_UI.hadith));
  });
  it("sized by the Arabic's length: l above 90, xl above 200, xxl above 400; never cut", () => {
    expect([weekArSize("x".repeat(90)), weekArSize("x".repeat(91)), weekArSize("x".repeat(201)), weekArSize("x".repeat(401))]).toEqual(["", " l", " xl", " xxl"]);
    expect(panel(card(), "ayah")[0]).toContain('class="rd-wp ayah"'); // 99:7, short
    const sun = new Date(2026, 10, 22, 10), w = thisWeek(sun); // 22–28 Nov: an āyah of 250 letters, a duʿāʾ of 105
    expect(w.ayah.ar.length).toBeGreaterThan(200); expect(w.dua.ar.length).toBeGreaterThan(90);
    expect(panel(card(sun), "ayah")[0]).toContain('class="rd-wp ayah xl"');
    expect(panel(card(sun), "dua")[0]).toContain('class="rd-wp dua l"');
    expect(card(sun)).toContain(esc(w.ayah.ar));
    const jun = new Date(2027, 5, 16, 10), d = thisWeek(jun).dua; // 13–19 Jun 2027: the longest duʿāʾ
    expect(d.ar.length).toBeGreaterThan(400);
    expect(panel(card(jun), "dua")[0]).toContain('class="rd-wp dua xxl"');
    expect(panel(card(jun), "hadith")[0]).toContain('class="rd-wp hadith"'); // titles are never sized
  });
});

describe("each tab's dot follows its reading; no \"New\" on the card", () => {
  it("a gold dot on every tab until that reading is opened this week, and again next Sunday", () => {
    let c = card();
    for (const id of IDS) {
      expect(tab(c, id)[1]).toBe(`<span class="l">${esc(WEEK_UI.tabs[id])}<i class="rd-ndot" aria-hidden="true"></i></span>`);
      expect(tab(c, id)[0]).toContain(`aria-label="${esc(READ.weekChipLabel(WEEK_UI.tabs[id], true))}"`);
    }
    A.readWeekItem("hadith");
    c = card();
    expect(tab(c, "hadith")[1]).toBe(`<span class="l">${esc(WEEK_UI.tabs.hadith)}</span>`);
    expect(tab(c, "hadith")[0]).toContain(`aria-label="${esc(WEEK_UI.tabs.hadith)}"`);
    for (const id of ["ayah", "dua", "seerah"]) expect(tab(c, id)[1]).toContain("rd-ndot");
    expect(tab(card(new Date(2026, 10, 22, 10)), "hadith")[1]).toContain("rd-ndot");
  });
  it("opening the full sheet doesn't clear the tabs' dots (each follows its own reading)", () => {
    A.readWeek();
    for (const id of IDS) expect(tab(card(), id)[1]).toContain("rd-ndot");
  });
  it("the card never shows the word New", () => {
    expect(visible(card())).not.toMatch(/\bNew\b/);
    expect(card()).not.toContain('class="rd-new"');
  });
});

describe("the foot: the week's dates and See all", () => {
  it("15–21 Nov on the left, and 29 Nov – 5 Dec across a month", () => {
    expect(card()).toContain('<div class="rd-wf"><span class="rg">15–21 Nov</span>');
    expect(card(new Date(2026, 11, 1, 10))).toContain('<span class="rg">29 Nov – 5 Dec</span>');
  });
  it("See all › opens This week with This month", () => {
    expect(card()).toMatch(/<button type="button" class="rd-wall" data-f="week" onclick="A\.readWeek\(\)" aria-label="All of this week">See all<svg/);
    A.readWeek();
    const s = sheets.pop();
    expect(s).toContain(`<h4 class="rd-wsh">${READ.thisMonth}</h4>`);
    for (const id of ["ayah", "hadith", "dua", "seerah", "sahabi", "sunnah"]) expect(s).toContain(`A.weekItem('${id}')`);
  });
});

describe("the switch and excused days", () => {
  it("no card when This week's reading is off", () => {
    F.setFeature(S, "week", false);
    expect(R.today(clock.now)).not.toContain("rd-wc");
    F.setFeature(S, "week", true);
    expect(R.today(clock.now)).toContain("rd-wc");
  });
  it("an excused day: the card as on any day, and the excused note under the readings", () => {
    S.settings.dailyDeeds = ["evening", "quran"];
    store.ensureDay(S, K).excused = true;
    try {
      const h = R.today(clock.now);
      expect(card()).toContain(esc(thisWeek(clock.now).ayah.ar));
      expect(card()).toContain(esc(thisWeek(clock.now).dua.ar));
      expect(h).toContain(esc(READ.excusedNote));
    } finally { delete S.settings.dailyDeeds; }
  });
});

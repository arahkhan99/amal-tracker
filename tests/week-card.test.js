// Read → For today: the This week card shows the āyah of the week itself (7 Dec 2026, option 3): a label with the
// week's dates and "New" until the week is opened, the āyah (Arabic, translation, reference) opening its sheet, then
// "Also" chips for the hadīth, duʿāʾ and sīrah (a gold dot while unopened) and a chevron to the full sheet.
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
vi.mock("../src/notify.js", () => ({ reschedule() {}, askForExactAlarms: async () => true, exactAlarmStatus: async () => true }));
vi.mock("../src/widget-bridge.js", () => ({ refreshWidgets: async () => {}, addTile: async () => null }));
vi.mock("../src/crash.js", () => ({ setCrashReporting() {} }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };
const mem = {};
globalThis.localStorage ||= { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };

const { _chapters: R } = await import("../src/views/read.js");
await import("../src/views/home.js"); // A.weekItem (the reading's own sheet)
const { loadContent, thisWeek } = await import("../src/content.js");
const { READ, WEEK_UI } = await import("../src/strings.js");
const F = await import("../src/features.js");
await loadContent();
const { esc } = await import("../src/util.js");
/** The card's HTML on its own. */
const card = (now = clock.now) => { const h = R.today(now), i = h.indexOf('<section class="rd-wc'); return i < 0 ? "" : h.slice(i, h.indexOf("</section>", i) + 10); };
const chip = (h, id) => h.match(new RegExp(`<button type="button" class="rd-wc-ch" data-f="wc-${id}"[^>]*>(.*?)</button>`))?.[1];

beforeEach(() => {
  localStorage.removeItem("zad-wk-opened");
  sheets.length = 0; delete S.days[K]; clock.now = new Date(+timesFor(THU, S.settings).Asr + 20 * 60000);
  S.settings.features = { ...S.settings.features, week: true, tools: true };
});

describe("the This week card shows the āyah of the week", () => {
  it("its Arabic, the translation in quotes and the reference, from the approved set (15–21 Nov: Not an atom lost)", () => {
    const ay = thisWeek(clock.now).ayah, h = card();
    expect(ay.title).toBe("Not an atom lost");
    expect(h).toContain(`<span class="ar" lang="ar" dir="rtl">${esc(ay.ar)}</span>`);
    expect(h).toContain(`<span class="en">${esc("“And whoso doeth good an atom's weight will see it then”")}</span>`);
    expect(h).toContain('<span class="src">Qurʾān 99:7</span>');
    expect(h).toContain(`${WEEK_UI.ayah} · <span class="rg">15–21 Nov</span>`);
  });
  it("sits above Today's reading; the āyah opens its sheet", () => {
    const h = R.today(clock.now);
    expect(h.indexOf("rd-wc")).toBeLessThan(h.indexOf("zt-chh"));
    expect(card()).toMatch(/class="rd-wc-ay" data-f="wc-ayah" onclick="A\.readWeekItem\('ayah'\)"/);
    A.readWeekItem("ayah");
    expect(sheets.pop()).toContain(esc(thisWeek(clock.now).ayah.ar));
  });
  it("a long passage is sized down but never cut", () => {
    const sun = new Date(2026, 10, 22, 10), ay = thisWeek(sun).ayah;
    expect(ay.ar.length).toBeGreaterThan(90);
    expect(card(sun)).toContain(`class="rd-wc-ay long"`);
    expect(card(sun)).toContain(`<span class="ar" lang="ar" dir="rtl">${esc(ay.ar)}</span>`);
  });
  it("a week across two months: 29 Nov – 5 Dec", () => {
    expect(card(new Date(2026, 11, 1, 10))).toContain(`${WEEK_UI.ayah} · <span class="rg">29 Nov – 5 Dec</span>`);
  });
});

describe("New and the chips' dots follow what has been opened", () => {
  it("New until the week is opened (the sheet), and again next Sunday", () => {
    expect(card()).toContain(`<i class="rd-new">${READ.weekNew}</i>`);
    A.readWeek();
    expect(card()).not.toContain('class="rd-new"');
    expect(card(new Date(2026, 10, 22, 10))).toContain('class="rd-new"');
  });
  it("opening the āyah or a chip from the card also counts as opening the week", () => {
    A.readWeekItem("dua");
    expect(card()).not.toContain('class="rd-new"');
  });
  it("Also: Hadīth, Duʿāʾ, Sīrah, each with a gold dot until that reading is opened", () => {
    let h = card();
    expect(h).toContain(`<span class="lb">${READ.weekAlso}</span>`);
    for (const id of ["hadith", "dua", "seerah"]) {
      expect(chip(h, id)).toBe(`<i class="rd-ndot" aria-hidden="true"></i>${esc(WEEK_UI.tabs[id])}`);
      expect(h).toContain(`onclick="A.readWeekItem('${id}')" aria-label="${esc(READ.weekChipLabel(WEEK_UI[id], true))}"`);
    }
    expect(h).not.toContain('data-f="wc-sahabi"'); // the month's readings stay in the sheet
    A.readWeekItem("hadith");
    expect(sheets.pop()).toContain(esc(WEEK_UI.hadith));
    h = card();
    expect(chip(h, "hadith")).toBe(esc(WEEK_UI.tabs.hadith));
    expect(chip(h, "dua")).toContain("rd-ndot");
    expect(chip(h, "seerah")).toContain("rd-ndot");
  });
});

describe("the row and the chevron open the full sheet", () => {
  it("the chevron (its tap area spreads over the row) opens This week with This month", () => {
    expect(card()).toMatch(/<button type="button" class="rd-wc-all" data-f="week" onclick="A\.readWeek\(\)" aria-label="All of this week">/);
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
      expect(h).toContain(esc(READ.excusedNote));
    } finally { delete S.settings.dailyDeeds; }
  });
});

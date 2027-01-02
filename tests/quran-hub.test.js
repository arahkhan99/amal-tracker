// Read → Qurʾān (1 Jan 2027, owner): the sūrats read at a set time show only in their time (the windows the app
// already has, src/quran-times.js over src/reading.js), the Manzil always, "All sūrats" at the end with every one of
// them and the 114; the bookmarks as rows that open their page, with Remove and Undo.
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";

const S = store.defaultState(new Date(2026, 11, 1));
S.profile.onboarded = true;
S.createdKey = "2026-12-01";
const clock = { now: new Date(2027, 0, 8, 11) };
const sheets = [], toasts = [], opened = [];
const A = {};
vi.mock("../src/app.js", () => ({
  S, UI: { view: "tools" }, A, $: () => null, $$: () => [], NOW: () => clock.now, todayKey: () => "2027-01-08",
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, toast: (m, o) => toasts.push([m, o]), touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet: h => sheets.push(h), closeSheet() {},
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p }));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };

const { rowsNow, rowInTime, SURAH_ROWS } = await import("../src/quran-times.js");
const { _chapters: R, savedWhen, bookmarkList, allSurahsSheet } = await import("../src/views/read.js");
const { READ } = await import("../src/strings.js");
const { TT } = await import("../src/views/tools/strings-tools.js");
const core = await import("../src/views/tools/core.js");
const Q = await import("../src/tools/quran-data.js");
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "public/quran");
beforeAll(() => {
  Q.configureQuranData({ baseUrl: "mem:/", fetch: async url => {
    const f = path.join(DATA, url.slice("mem:/".length));
    return fs.existsSync(f) ? { ok: true, json: async () => JSON.parse(fs.readFileSync(f, "utf8")) } : { ok: false, status: 404 };
  } });
});

/** A time `min` minutes after prayer p on day d (London, the default settings). */
const at = (d, p, min = 0) => new Date(+timesFor(d, S.settings)[p] + min * 60000);
const FRI = new Date(2027, 0, 8), THU = new Date(2027, 0, 7), TUE = new Date(2027, 0, 5), WED = new Date(2027, 0, 6);

describe("the sūrats in their time (src/quran-times.js)", () => {
  it("Friday day: al-Kahf, and Yā-Sīn until Zuhr; no night sūrats, no ad-Dukhān", () => {
    expect(rowsNow(at(FRI, "Fajr", 60), S.settings)).toEqual(["kahf", "yasin"]);
    expect(rowsNow(at(FRI, "Dhuhr", 10), S.settings)).toEqual(["kahf"]); // between Zuhr and ʿAsr: no Yā-Sīn
    expect(rowsNow(at(FRI, "Asr", 10), S.settings)).toEqual(["kahf", "yasin"]);
  });
  it("al-Kahf ends at Friday's Maghrib (FRIDAY_ENDS_AT_MAGHRIB)", () => {
    expect(rowsNow(at(FRI, "Maghrib", -1), S.settings)).toContain("kahf");
    expect(rowsNow(at(FRI, "Maghrib", 1), S.settings)).toEqual(["mulk", "waqiah", "yasin"]);
  });
  it("Thursday night: al-Kahf, al-Mulk, al-Wāqiʿah, ad-Dukhān and Yā-Sīn", () => {
    expect(rowsNow(at(THU, "Isha", 30), S.settings)).toEqual(["kahf", "mulk", "waqiah", "dukhan", "yasin"]);
    expect(rowsNow(at(THU, "Maghrib", -5), S.settings)).toEqual(["yasin"]); // before Maghrib: not yet
    // after midnight, before Fajr: still Thursday night and Jumuʿah
    expect(rowsNow(at(FRI, "Fajr", -20), S.settings)).toEqual(["kahf", "mulk", "waqiah", "dukhan", "yasin"]);
    // ad-Dukhān ends at Fajr, al-Kahf goes on
    expect(rowsNow(at(FRI, "Fajr", 5), S.settings)).toEqual(["kahf", "yasin"]);
  });
  it("a weekday night: the night sūrats and Yā-Sīn, no Friday ones", () => {
    expect(rowsNow(at(TUE, "Isha", 60), S.settings)).toEqual(["mulk", "waqiah", "yasin"]);
  });
  it("a weekday morning: Yā-Sīn only", () => {
    expect(rowsNow(at(WED, "Fajr", 90), S.settings)).toEqual(["yasin"]);
  });
  it("an id with no time in the app always shows", () => {
    expect(rowInTime("somethingElse", at(WED, "Dhuhr", 10), S.settings)).toBe(true);
    expect(SURAH_ROWS).toEqual(["kahf", "mulk", "waqiah", "dukhan", "yasin"]);
  });
});

describe("Read → Qurʾān", () => {
  beforeEach(() => { S.tools = { quran: { mushaf: "indopak15", pages: { indopak15: 305 }, bookmarks: [] } }; S.days = {}; sheets.length = 0; toasts.length = 0; });
  const has = (h, id) => h.includes(`A.readOpen('${id}')`);
  it("a weekday morning: Yā-Sīn and the Manzil, then All sūrats", () => {
    const h = R.quran(at(WED, "Fajr", 90));
    expect(has(h, "yasin")).toBe(true);
    expect(has(h, "manzil")).toBe(true);
    for (const id of ["kahf", "mulk", "waqiah", "dukhan"]) expect(has(h, id)).toBe(false);
    expect(h).toContain("A.readAll()");
    expect(h).toContain(esc(READ.allSurahs));
    expect(h.indexOf("A.readOpen('manzil')")).toBeLessThan(h.indexOf("A.readAll()"));
  });
  it("Friday: al-Kahf; a weekday night: al-Mulk and al-Wāqiʿah; Thursday night: ad-Dukhān too", () => {
    expect(has(R.quran(at(FRI, "Fajr", 120)), "kahf")).toBe(true);
    const night = R.quran(at(TUE, "Isha", 60));
    expect(has(night, "mulk") && has(night, "waqiah") && !has(night, "kahf") && !has(night, "dukhan")).toBe(true);
    const thu = R.quran(at(THU, "Isha", 60));
    expect(["kahf", "mulk", "waqiah", "dukhan", "yasin", "manzil"].every(id => has(thu, id))).toBe(true);
  });
  it("between Zuhr and ʿAsr on a weekday only the Manzil shows", () => {
    const h = R.quran(at(WED, "Dhuhr", 10));
    expect(has(h, "manzil")).toBe(true);
    for (const id of ["kahf", "mulk", "waqiah", "dukhan", "yasin"]) expect(has(h, id)).toBe(false);
  });
  it("All sūrats: every timed sūrat whatever the time, the Manzil, the 114 with a search, and Go to", async () => {
    const list = await Q.getSurahs();
    const h = allSurahsSheet(at(WED, "Dhuhr", 10), list);
    for (const id of ["kahf", "mulk", "waqiah", "dukhan", "yasin", "manzil"]) expect(h).toContain(`A.closeSheet();A.readOpen('${id}')`);
    expect(h).toContain("A.readSurah(1)");
    expect(h).toContain("A.readSurah(114)");
    expect(h).toContain('id="goQ"');
    expect(h).toContain("A.readGoTo()");
    // offline before the list is cached: the timed readings and the "couldn't load" line
    const off = allSurahsSheet(at(WED, "Dhuhr", 10), null);
    expect(off).toContain(TT.pageFail);
    expect(off).toContain("A.closeSheet();A.readOpen('kahf')");
  });
  it("A.readAll opens the sheet", async () => {
    A.readAll();
    await new Promise(r => setTimeout(r, 20));
    expect(sheets.at(-1)).toContain("A.readSurah(18)");
  });
  it("the Continue card shows the page", () => {
    expect(R.quran(at(WED, "Fajr", 90))).toContain(esc(READ.pageN(305)));
  });
});

describe("bookmarks on Read → Qurʾān", () => {
  const NOW = new Date(2027, 0, 6, 10);
  beforeEach(() => {
    S.tools = { quran: { mushaf: "indopak15", pages: { indopak15: 305 }, bookmarks: [
      { m: "indopak15", n: 35, at: new Date(2026, 11, 20, 20).getTime() },
      { m: "madani15", n: 50, at: NOW.getTime() - 1000 }, // another mushaf: not listed here
      { m: "indopak15", n: 412, at: new Date(2027, 0, 5, 21).getTime() },
      { m: "indopak15", n: 293, at: new Date(2027, 0, 6, 8).getTime() },
      { m: "indopak15", n: 7 }, // saved before the time was kept
    ] } };
    toasts.length = 0;
  });
  it("savedWhen: today, yesterday, a date, a date with its year", () => {
    expect(savedWhen(new Date(2027, 0, 6, 1).getTime(), NOW)).toBe(READ.bmToday);
    expect(savedWhen(new Date(2027, 0, 5, 23).getTime(), NOW)).toBe(READ.bmYesterday);
    expect(savedWhen(new Date(2027, 0, 2).getTime(), NOW)).toBe("2 Jan");
    expect(savedWhen(new Date(2026, 11, 20).getTime(), NOW)).toBe("20 Dec 2026");
    expect(savedWhen(0, NOW)).toBe("");
  });
  it("this mushaf's bookmarks, newest first", () => {
    expect(bookmarkList(S).map(x => x.b.n)).toEqual([293, 412, 35, 7]);
  });
  it("rows with the sūrat, page and when; a tap opens the page; hidden with none", async () => {
    R.quran(NOW); // starts loading the mushaf index (sūrat names)
    await Q.getMushaf("indopak15"); await Q.getSurahs(); await new Promise(r => setTimeout(r, 10));
    const { loadQuranMeta } = await import("../src/views/tools/quran.js");
    loadQuranMeta(); await new Promise(r => setTimeout(r, 20));
    const h = R.quran(NOW);
    expect(h).toContain(esc(TT.bookmarks));
    expect(h).toContain("Al-Kahf");
    expect(h).toContain(esc(READ.bmSub(READ.pageN(293), READ.bmToday)));
    expect(h).toContain(esc(READ.bmSub(READ.pageN(412), READ.bmYesterday)));
    expect(h).toContain(esc(READ.bmSub(READ.pageN(35), "20 Dec 2026")));
    expect(h).toContain("A.readBm(3)");
    expect(h).not.toContain("A.readBm(1)"); // the madani bookmark
    expect(h.indexOf("A.readBm(3)")).toBeLessThan(h.indexOf("A.readBm(2)"));
    S.tools.quran.bookmarks = [];
    expect(R.quran(NOW)).not.toContain("rd-bms");
  });
  it("A.readBm opens the reader at that page (reading there: Continue moves)", () => {
    core.T.screen = "hub";
    A.go = () => {}; A.navWill = () => {};
    A.readBm(2);
    expect(core.T.screen).toBe("quran");
    expect(core.T.page).toBe(412);
    expect(core.T.free).toBe(true);
    expect(core.T.readItem).toBe(null);
    core.T.screen = "hub";
  });
  it("Remove takes it out, Undo puts it back in its place", () => {
    A.readBmDel(2);
    expect(S.tools.quran.bookmarks.map(b => b.n)).toEqual([35, 50, 293, 7]);
    expect(toasts.at(-1)[0]).toBe(TT.unbookmarked);
    toasts.at(-1)[1].undo();
    expect(S.tools.quran.bookmarks.map(b => b.n)).toEqual([35, 50, 412, 293, 7]);
  });
});

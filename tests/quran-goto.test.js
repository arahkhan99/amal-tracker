// The reader's Go to (1 Jan 2027, owner): one sheet, a Juzʾ wheel and a Sūrat wheel side by side and the page.
// Turning one moves the other to match (by the open mushaf's own index, src/tools/quran-goto.js); Go opens the page.
// The wheels (views/tools/wheel.js) are driven here through a small stand-in for the DOM.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "../src/store.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "public/quran");
const ix = m => JSON.parse(fs.readFileSync(path.join(DATA, m, "index.json"), "utf8"));
const IP15 = ix("indopak15"), MAD = ix("madani15"), IP13 = ix("indopak13");

const S = store.defaultState(new Date(2026, 11, 1));
S.profile.onboarded = true;
const sheets = [], toasts = [], els = {};
const A = {};
const screen = { scrollTop: 0 };
vi.mock("../src/app.js", () => ({
  S, UI: { view: "tools" }, A, $: s => (s === "#screen" ? screen : els[s.replace(/^#/, "")] || null), $$: () => [], NOW: () => new Date(2027, 0, 6, 10), todayKey: () => "2027-01-06",
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, toast: (m, o) => toasts.push([m, o]), touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet: h => sheets.push(h), closeSheet() {},
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p }));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
vi.mock("../src/haptics.js", async orig => ({ ...(await orig()), selection: vi.fn() }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };
document.getElementById = id => els[id] || null;
globalThis.requestAnimationFrame = cb => { queueMicrotask(cb); return 1; };

const G = await import("../src/tools/quran-goto.js");
const Q = await import("../src/tools/quran-data.js");
const H = await import("../src/haptics.js");
const core = await import("../src/views/tools/core.js");
const W = await import("../src/views/tools/wheel.js");
const { _go } = await import("../src/views/tools/quran.js");

describe("quran-goto: the wheels follow each other by the mushaf's own index", () => {
  it("a juzʾ: its first page and the sūrat that page begins in", () => {
    expect(G.goFromJuz(IP15, 15)).toEqual({ juz: 15, surah: 17, page: IP15.juzStartPage[14] });
    expect(G.goFromJuz(IP15, 1)).toEqual({ juz: 1, surah: 1, page: 1 });
    expect(G.goFromJuz(IP15, 30).surah).toBe(78);
    expect(G.goFromJuz(MAD, 16).surah).toBe(18); // mid al-Kahf
    expect(G.goFromJuz(IP15, 99).juz).toBe(30); // kept within 1–30
  });
  it("a sūrat: its first page and the juzʾ that page is in", () => {
    expect(G.goFromSurah(IP15, 18)).toEqual({ juz: 15, surah: 18, page: IP15.surahStartPage[17] });
    expect(G.goFromSurah(IP15, 114).juz).toBe(30);
    expect(G.goFromSurah(IP13, 2).page).toBe(IP13.surahStartPage[1]);
    expect(G.goFromSurah(MAD, 0).surah).toBe(1);
  });
  it("a page: the juzʾ it is in and the sūrat it begins in, within the mushaf", () => {
    expect(G.goFromPage(IP15, 305)).toEqual({ juz: 16, surah: 18, page: 305 });
    expect(G.goFromPage(IP15, 9999).page).toBe(610);
    expect(G.goFromPage(MAD, 604).juz).toBe(30);
  });
  it("turning to a juzʾ and back lands on the same juzʾ, in all three layouts", () => {
    for (const m of [IP15, IP13, MAD]) for (let j = 1; j <= 30; j++) {
      const g = G.goFromJuz(m, j);
      expect(G.goFromPage(m, g.page).juz).toBe(j);
    }
  });
  it("a sūrat's juzʾ matches the reader's title bar on its first page", () => {
    for (let s = 1; s <= 114; s++) {
      const p = IP15.surahStartPage[s - 1];
      expect(G.goFromSurah(IP15, s).juz).toBe(IP15.juzStartPage.filter(x => x <= p).length);
    }
  });
});

/* ---------- a stand-in for the wheels' DOM: rows 44 px tall, the band in the middle of a 220 px column ---------- */
const ROW = 44;
function fakeWheel(id, n) {
  const box = {
    id, scrollTop: 0, clientHeight: 5 * ROW, attrs: {},
    getBoundingClientRect: () => ({ top: 0, height: 5 * ROW }),
    setAttribute(k, v) { this.attrs[k] = v; },
    scrollTo({ top }) { this.scrollTop = top; },
    opts: [],
    querySelectorAll(sel) { return sel === ".wh-o" ? this.opts : []; },
    querySelector(sel) {
      if (sel === ".wh-o.on") return this.opts.find(o => o.cls.has("on")) || null;
      if (sel === ".wh-o[aria-selected=true]") return this.opts.find(o => o.attrs["aria-selected"] === "true") || null;
      return null;
    },
  };
  for (let i = 0; i < n; i++) {
    const o = { cls: new Set(), attrs: {}, getBoundingClientRect: () => ({ top: 2 * ROW + i * ROW - box.scrollTop, height: ROW }), setAttribute(k, v) { this.attrs[k] = v; } };
    o.classList = { add: c => o.cls.add(c), remove: c => o.cls.delete(c) };
    box.opts.push(o);
    els[`${id}-o${i}`] = o;
  }
  els[id] = box;
  return box;
}
const tick = () => new Promise(r => setTimeout(r, 0));
const key = (id, k) => A.whKey({ key: k, preventDefault() {} }, id);

describe("the Go to sheet", () => {
  let J, Sw;
  beforeAll(() => {
    Q.configureQuranData({ baseUrl: "mem:/", fetch: async url => {
      const f = path.join(DATA, url.slice("mem:/".length));
      return fs.existsSync(f) ? { ok: true, json: async () => JSON.parse(fs.readFileSync(f, "utf8")) } : { ok: false, status: 404 };
    } });
  });
  beforeEach(() => {
    S.tools = { quran: { mushaf: "indopak15", pages: { indopak15: 305 }, bookmarks: [] } };
    core.T.screen = "quran"; core.T.page = 305;
    sheets.length = 0; toasts.length = 0; H.selection.mockClear();
  });
  const openGo = async () => {
    A.tlGoTo();
    for (let i = 0; i < 20 && !sheets.length; i++) await tick(); // loads the index and the sūrat list first
    J = fakeWheel("goJ", 30); Sw = fakeWheel("goS", 114);
    els.goP = { value: String(_go.page) };
    await tick(); W.wheelMount("goJ", "goS");
    await tick(); A.whScroll("goJ"); A.whScroll("goS"); await tick(); // the mount's own scroll events
  };
  it("opens on the reader's page: juzʾ 16, al-Kahf, page 305; two listboxes with labels, one Go", async () => {
    await openGo();
    const h = sheets.at(-1);
    expect(h.match(/role="listbox"/g).length).toBe(2);
    expect(h).toContain('aria-labelledby="goJ-lb"');
    expect(h).toContain('aria-activedescendant="goS-o17"');
    expect(h).toContain('id="goP"');
    expect(h).toContain("A.tlGoGo()");
    expect(h).not.toContain("role=\"tab\""); // no tabs any more
    expect(_go).toEqual({ juz: 16, surah: 18, page: 305 });
    expect(J.scrollTop).toBe(15 * ROW);
    expect(Sw.scrollTop).toBe(17 * ROW);
  });
  it("the Juzʾ wheel (keys): the Sūrat wheel and the page follow, with a tick for the wheel turned only", async () => {
    await openGo();
    key("goJ", "ArrowUp");
    expect(_go).toEqual({ juz: 15, surah: 17, page: IP15.juzStartPage[14] });
    expect(Sw.attrs["aria-activedescendant"]).toBe("goS-o16");
    expect(els.goP.value).toBe(IP15.juzStartPage[14]);
    expect(H.selection).toHaveBeenCalledTimes(1);
    key("goJ", "End");
    expect(_go.juz).toBe(30);
    expect(_go.surah).toBe(78);
    key("goJ", "Home");
    expect(_go).toEqual({ juz: 1, surah: 1, page: 1 });
  });
  it("the Sūrat wheel (a finger): the Juzʾ wheel follows without turning back the sūrat", async () => {
    await openGo();
    Sw.scrollTop = 35 * ROW; A.whScroll("goS"); await tick(); // Yā-Sīn under the band
    expect(_go.surah).toBe(36);
    expect(_go.juz).toBe(G.goFromSurah(IP15, 36).juz);
    expect(J.scrollTop).toBe((_go.juz - 1) * ROW);
    // the juzʾ wheel's own scroll event from that move changes nothing
    A.whScroll("goJ"); await tick();
    expect(_go.surah).toBe(36);
    expect(H.selection).toHaveBeenCalledTimes(1);
  });
  it("a wheel still gliding from code ignores the rows it passes", async () => {
    await openGo();
    key("goS", "ArrowDown"); // al-Kahf → Maryam: juzʾ 16
    W.wheelSet("goJ", 29); J.scrollTop = 20 * ROW; A.whScroll("goJ"); await tick();
    expect(_go.surah).toBe(19); // the juzʾ wheel passing 21 did not move the sūrat
    J.scrollTop = 29 * ROW; A.whScroll("goJ"); await tick(); // arrived: it listens again
    J.scrollTop = 27 * ROW; A.whScroll("goJ"); await tick();
    expect(_go.juz).toBe(28);
  });
  it("typing a page moves both wheels; Go opens that page", async () => {
    await openGo();
    els.goP.value = "450"; A.tlGoPageIn("450");
    expect(_go).toEqual(G.goFromPage(IP15, 450));
    expect(J.attrs["aria-activedescendant"]).toBe(`goJ-o${_go.juz - 1}`);
    A.tlGoGo();
    expect(core.T.page).toBe(450);
    expect(core.T.free).toBe(true);
    els.goP.value = "9999"; A.tlGoGo();
    expect(core.T.page).toBe(610);
  });
  it("a tap on a row above the band turns to it", async () => {
    await openGo();
    A.whPick("goS", 1);
    expect(_go).toEqual(G.goFromSurah(IP15, 2));
  });
  it("offline with nothing cached: the reader's own \"couldn't load\" message", async () => {
    S.tools.quran.mushaf = "nope";
    A.tlGoTo();
    for (let i = 0; i < 20 && !toasts.length; i++) await tick();
    const { TT } = await import("../src/views/tools/strings-tools.js");
    expect(toasts.at(-1)[0]).toBe(TT.pageFail);
    expect(sheets.length).toBe(0);
  });
});

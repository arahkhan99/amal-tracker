// The forty durūd and the day they count on (1 Jan 2027): Thursday after Maghrib already belongs to Friday, so the
// salawāt tick, the reader's done stamp and the day log (day.reads.durud) all go on the same day (durudKey), and a
// forty finished on Thursday night counts once, on Friday. The completion sheet's Undo takes back exactly what
// finishing added, on that day, even when tapped after midnight. After Friday's Maghrib the list no longer says
// Jumuʿah (reading.FRIDAY_ENDS_AT_MAGHRIB).
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import * as pts from "../src/points.js";
import { timesFor } from "../src/times.js";
import { dkey } from "../src/util.js";

// tests run in America/Chicago (vite.config.js), so the place is Chicago too
const PLACE = { location: { lat: 41.88, lng: -87.63 }, method: "NorthAmerica", madhhab: "hanafi", asr: "hanafi" };
function fresh() {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true;
  Object.assign(S.settings, PLACE);
  return S;
}
const THU = new Date(2026, 10, 19), FRI = new Date(2026, 10, 20), SAT = new Date(2026, 10, 21);
const TK = dkey(THU), FK = dkey(FRI), SK = dkey(SAT);
const clock = { now: new Date(2026, 10, 19, 22, 0) };
const sheet = { html: "" }, toasts = [];
const AS = store.defaultState(new Date(2026, 9, 1));
vi.mock("../src/app.js", () => ({
  S: AS, UI: { view: "tools" }, A: {}, $: () => ({ classList: { contains: () => false }, scrollTop: 0 }), $$: () => [], NOW: () => clock.now, todayKey: () => dkey(clock.now),
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, touched() {}, revision: () => 1, avatarBtn: () => "",
  toast: (m, o) => toasts.push({ m, o }), openSheet: h => { sheet.html = h; }, closeSheet() { sheet.html = ""; },
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p, requestNotifications: async () => true }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} }, visibilityState: "visible" };

const { A } = await import("../src/app.js");
const DU = await import("../src/views/tools/durud.js");
const { DURUD } = await import("../src/tools/data/durud.js");
const reading = await import("../src/reading.js");
const { READ } = await import("../src/strings.js");

const at = (day, p, min = 20) => new Date(+timesFor(day, AS.settings)[p] + min * 60000);
/** The durūd good deeds a day counts: the salawāt deed, or a durūd reading when the deed isn't ticked (points). */
const durudCount = k => (AS.days[k]?.amal?.salawat?.done ? 1 : 0) + pts.countedReads(AS.days[k], pts.readsByDay(AS)[k]).filter(id => id === "durud").length;
const readAll = () => { for (const d of DURUD) A.tlDurudRead(d.n); };
/** The completion sheet's Undo, as its button calls it. */
const tapSheetUndo = () => {
  const m = sheet.html.match(/onclick="(A\.tlDurudUndo\([^)]*\))"/);
  expect(m).toBeTruthy();
  new Function("A", m[1])(A);
};
const clean = d => d && JSON.parse(JSON.stringify(d, (k, v) => (k === "u" ? undefined : v)));

beforeEach(() => {
  const f = fresh();
  for (const k of Object.keys(AS)) delete AS[k];
  Object.assign(AS, f);
  toasts.length = 0; sheet.html = "";
  A.go = () => {};
  A.closeSheet = () => { sheet.html = ""; };
});

describe("durudKey and the Jumuʿah banner", () => {
  it("Thursday after Maghrib is Friday's day; Friday evening is still Friday's day, but not Jumuʿah", () => {
    expect(DU.durudKey(at(THU, "Maghrib", -1))).toBe(TK);
    expect(DU.durudKey(at(THU, "Maghrib", 1))).toBe(FK);
    expect(DU.durudKey(new Date(2026, 10, 20, 0, 30))).toBe(FK);
    expect(DU.durudKey(at(FRI, "Isha"))).toBe(FK);
    expect(DU.isFridayish(at(THU, "Maghrib", -1))).toBe(false);
    expect(DU.isFridayish(at(THU, "Maghrib", 1))).toBe(true);
    expect(DU.isFridayish(at(FRI, "Asr"))).toBe(true);
    expect(DU.isFridayish(at(FRI, "Maghrib", 1))).toBe(false);
  });
  it("the list says Jumuʿah until Friday's Maghrib, then the usual line", () => {
    clock.now = at(FRI, "Asr");
    expect(DU.durudView()).toContain('class="tl-fri on"');
    expect(DU.durudView()).toContain(READ.durudFriday);
    clock.now = at(FRI, "Maghrib", 5);
    expect(DU.durudView()).not.toContain('class="tl-fri on"');
    expect(DU.durudView()).not.toContain(READ.durudFriday);
  });
});

describe("the forty finished on Thursday night count once, on Friday", () => {
  for (const [label, when] of [["Thursday 22:00", new Date(2026, 10, 19, 22, 0)], ["Friday 00:30, before Fajr", new Date(2026, 10, 20, 0, 30)]]) {
    it(`reading all forty, ${label}`, () => {
      clock.now = when;
      A.tlDurudOpen = () => {};
      readAll();
      expect(AS.tools.durud[FK].done).toBeGreaterThan(0);
      expect(AS.days[FK].amal.salawat).toMatchObject({ done: true, detail: String(DURUD.length) });
      expect(AS.days[FK].reads?.durud).toBe(true);
      expect(durudCount(FK)).toBe(1);
      expect(durudCount(TK)).toBe(0);
      expect(AS.days[TK]?.amal?.salawat).toBeUndefined();
      expect(sheet.html).toContain("Forty durūd complete");
    });
    it(`Mark all 40 read, ${label}; its Undo puts back exactly what was there`, () => {
      clock.now = when;
      const kept = () => clean({ days: Object.fromEntries(Object.entries(AS.days).filter(([, d]) => Object.keys(d.amal || {}).length || Object.keys(d.prayers || {}).length || d.reads)), durud: AS.tools?.durud });
      const before = kept();
      A.tlDurudAll();
      expect(durudCount(FK)).toBe(1);
      expect(durudCount(TK)).toBe(0);
      toasts.at(-1).o.undo();
      expect(durudCount(FK)).toBe(0);
      expect(kept()).toEqual(before);
    });
  }
  it("a durūd tick in Read on Thursday night is Friday's too: with the forty after it, still one", () => {
    clock.now = new Date(2026, 10, 19, 21, 0);
    reading.setReadDone(AS, "durud", true, clock.now);
    expect(reading.itemDayKey(AS, "durud", clock.now)).toBe(FK);
    expect(durudCount(FK)).toBe(1);
    expect(durudCount(TK)).toBe(0);
    A.tlDurudOpen = () => {};
    readAll();
    expect(durudCount(FK)).toBe(1);
    expect(durudCount(TK)).toBe(0);
    // unticking it in Read on Thursday night takes the whole of Friday's durūd back
    reading.setReadDone(AS, "durud", false, new Date(2026, 10, 19, 23, 0));
    expect(durudCount(FK)).toBe(0);
    expect(reading.isReadDone(AS, "durud", at(FRI, "Asr"))).toBe(false);
  });
});

describe("the completion sheet's Undo", () => {
  it("takes back what finishing added, on its day, even after midnight", () => {
    clock.now = new Date(2026, 10, 19, 23, 50); // Thursday night: Friday's
    A.tlDurudOpen = () => {};
    readAll();
    expect(durudCount(FK)).toBe(1);
    clock.now = new Date(2026, 10, 20, 0, 5);
    tapSheetUndo();
    expect(AS.tools.durud[FK].done).toBeUndefined();
    expect(AS.days[FK]?.amal?.salawat).toBeUndefined();
    expect(AS.days[FK]?.reads?.durud).toBeUndefined();
    expect(durudCount(FK)).toBe(0);
    expect(toasts.at(-1).m).toBe("Unticked");
  });
  it("finished on Friday evening, undone after midnight: Friday's taken back, Saturday untouched", () => {
    clock.now = new Date(2026, 10, 20, 23, 50);
    A.tlDurudOpen = () => {};
    readAll();
    expect(durudCount(FK)).toBe(1);
    clock.now = new Date(2026, 10, 21, 0, 5);
    tapSheetUndo();
    expect(durudCount(FK)).toBe(0);
    expect(AS.tools.durud[FK].done).toBeUndefined();
    expect(AS.days[SK]?.amal?.salawat).toBeUndefined();
    expect(AS.days[SK]?.reads).toBeUndefined();
  });
  it("leaves what was there before: a salawāt deed already ticked, a durūd tick in Read", () => {
    clock.now = new Date(2026, 10, 20, 10, 0);
    store.setAmal(AS, FK, "salawat", true, "100", clock.now); // the user's own tick, with a count
    reading.setReadDone(AS, "durud", true, clock.now);
    const before = clean(AS.days[FK]);
    A.tlDurudOpen = () => {};
    readAll();
    tapSheetUndo();
    expect(AS.tools.durud[FK].done).toBeUndefined();
    expect(clean(AS.days[FK])).toEqual(before);
    expect(durudCount(FK)).toBe(1);
  });
});

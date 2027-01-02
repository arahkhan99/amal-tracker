// Said on one's own (1 Jan 2027, owner's request): a tasbīḥ, an adhkār card or the forty durūd put in without a tap per
// repetition. The model (src/tasbih.js markDone / addTo / restoreCounts: through addCount, never lowering, Undo exact,
// Provisions' setsDone), the tasbīḥ views (the counter's "Counted on your own?" sheet, the list's "✓ Done"), the adhkār
// and after-ṣalāh cards' "✓ Done" (and the done bar showing every card said while the set is ticked off, the counts
// kept), and durūd's "Mark all 40 read".
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import * as tb from "../src/tasbih.js";
import { dkey } from "../src/util.js";

const KEY = "2026-11-19";
// tests run in America/Chicago (vite.config.js), so the place is Chicago too
const PLACE = { location: { lat: 41.88, lng: -87.63 }, method: "NorthAmerica", madhhab: "hanafi", asr: "hanafi" };
function fresh() {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true;
  Object.assign(S.settings, PLACE);
  return S;
}
const taps = (S, id, n) => { for (let i = 0; i < n; i++) tb.tap(S, id, { key: KEY, now: 1e12 + i }); };
const c = (S, u) => tb.countsFor(S, KEY)[u] || 0;

describe("the model: markDone, addTo, restoreCounts", () => {
  it("Mark a step done fills the step under way to its number; nothing else changes", () => {
    const S = fresh();
    taps(S, "fatimah", 10);
    const r = tb.markDone(S, "fatimah", { key: KEY, now: 2e12 });
    expect(r.changes).toEqual([{ unit: "fatimah.subhan", from: 10, to: 33 }]);
    expect(c(S, "fatimah.subhan")).toBe(33);
    expect(c(S, "fatimah.hamd")).toBe(0);
    expect(r.set).toBe(false);
    expect(tb.positionOf(tb.defOf(S, "fatimah"), tb.countsFor(S, KEY)).step).toBe(1); // the counter moves on
    expect(S.days[KEY].tbu).toBe(2e12); // through addCount: stamped for the merge
  });
  it("a chosen step (the three tasbīḥāt, any order), at its chosen amount (Durūd · 300)", () => {
    const S = fresh();
    tb.setAmount(S, "three.durud", 300);
    taps(S, "three", 5); // the third kalimah, 5
    const r = tb.markDone(S, "three", { key: KEY, step: 1 });
    expect(r.changes).toEqual([{ unit: "three.durud", from: 0, to: 300 }]);
    expect(c(S, "three.kalimah")).toBe(5);
    expect(tb.setsDone(S, KEY)).toEqual(["three.durud"]);
  });
  it("Mark all done fills every step: the whole set, one Provisions set; Tasbīḥ Fāṭimah counts once", () => {
    const S = fresh();
    taps(S, "fatimah", 40); // Subhānallāh 33, Alhamdulillāh 7
    const r = tb.markDone(S, "fatimah", { key: KEY, all: true });
    expect(r.set).toBe(true);
    expect([c(S, "fatimah.subhan"), c(S, "fatimah.hamd"), c(S, "fatimah.takbir")]).toEqual([33, 33, 34]);
    expect(r.changes.map(x => x.unit)).toEqual(["fatimah.hamd", "fatimah.takbir"]); // Subhānallāh was already at 33
    expect(tb.setsDone(S, KEY)).toEqual(["fatimah"]);
  });
  it("Mark all done on the three tasbīḥāt: each step at its number, each its own good deed", () => {
    const S = fresh();
    tb.setAmount(S, "three.istighfar", 70);
    tb.markDone(S, "three", { key: KEY, all: true });
    expect([c(S, "three.kalimah"), c(S, "three.durud"), c(S, "three.istighfar")]).toEqual([100, 100, 70]);
    expect(tb.setsDone(S, KEY)).toEqual(["three.kalimah", "three.durud", "three.istighfar"]);
  });
  it("never lowers: a step already past its number is left, a step done returns null", () => {
    const S = fresh();
    tb.addTo(S, "tahlil", 250, { key: KEY });
    expect(tb.markDone(S, "tahlil", { key: KEY })?.changes).toEqual([{ unit: "tahlil", from: 250, to: 300 }]); // 3rd set under way
    const S2 = fresh();
    taps(S2, "three", 100); // the third kalimah done
    expect(tb.markDone(S2, "three", { key: KEY, step: 0 })).toBeNull();
    expect(c(S2, "three.kalimah")).toBe(100);
  });
  it("after a finished set, Mark done fills the next set (as the counter shows it)", () => {
    const S = fresh();
    tb.markDone(S, "fatimah", { key: KEY, all: true });
    tb.markDone(S, "fatimah", { key: KEY });
    expect(c(S, "fatimah.subhan")).toBe(66);
    expect(tb.setsDone(S, KEY)).toEqual(["fatimah"]); // the same set twice a day counts once
  });
  it("Add a number: added to the step under way (or the chosen one), a free count too; bad numbers refused", () => {
    const S = fresh();
    taps(S, "three", 3);
    expect(tb.addTo(S, "three", 250, { key: KEY, step: 1 }).changes).toEqual([{ unit: "three.durud", from: 0, to: 250 }]);
    expect(tb.addTo(S, "three", 20, { key: KEY }).changes).toEqual([{ unit: "three.kalimah", from: 3, to: 23 }]);
    const id = tb.addCustom(S, { name: "Free", target: null }, "free1");
    expect(tb.markDone(S, id, { key: KEY })).toBeNull(); // a free count has no end
    tb.addTo(S, id, 1234, { key: KEY });
    expect(c(S, id)).toBe(1234);
    expect(tb.setsDone(S, KEY)).not.toContain(id); // a free count never counts
    for (const bad of [0, -5, 2.5, "12", 100001, NaN]) expect(tb.addTo(S, "tahlil", bad, { key: KEY })).toBeNull();
    expect(c(S, "tahlil")).toBe(0);
  });
  it("a custom tasbīḥ with rounds: Mark done fills target × rounds", () => {
    const S = fresh();
    const id = tb.addCustom(S, { name: "Istighfār after ʿIshāʾ", target: 33, rounds: 3 }, "ist1");
    tb.markDone(S, id, { key: KEY });
    expect(c(S, id)).toBe(99);
    expect(tb.setsDone(S, KEY)).toContain(id);
  });
  it("restoreCounts puts back exactly the counts there were (Undo), also a unit that had none", () => {
    const S = fresh();
    taps(S, "fatimah", 12);
    const r = tb.markDone(S, "fatimah", { key: KEY, all: true });
    tb.restoreCounts(S, r.changes, { key: KEY, now: 3e12 });
    expect(tb.countsFor(S, KEY)).toEqual({ "fatimah.subhan": 12, "fatimah.hamd": 0, "fatimah.takbir": 0 });
    expect(tb.setsDone(S, KEY)).toEqual([]);
    expect(S.days[KEY].tbu).toBe(3e12); // the Undo is the later change, so a merge keeps it
  });
  it("the day: before Fajr a mark goes to the day before (dayKey), like a tap", () => {
    const S = fresh();
    const early = new Date(2026, 10, 20, 3, 0);
    tb.markDone(S, "tahlil", { now: early.getTime() });
    expect(tb.countsFor(S, "2026-11-19").tahlil).toBe(100);
    expect(tb.countsFor(S, "2026-11-20").tahlil).toBeUndefined();
  });
});

/* ---------- the views ---------- */
const NOWD = new Date(2026, 10, 19, 10, 0); // a Thursday morning, after Fajr, before ʿAsr
const sheet = { html: "" }, toasts = [];
const AS = store.defaultState(new Date(2026, 9, 1));
vi.mock("../src/app.js", () => ({
  S: AS, UI: { view: "tools" }, A: {}, $: () => ({ classList: { contains: () => false }, scrollTop: 0 }), $$: () => [], NOW: () => NOWD, todayKey: () => dkey(NOWD),
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, touched() {}, revision: () => 1, avatarBtn: () => "",
  toast: (m, o) => toasts.push({ m, o }), openSheet: h => { sheet.html = h; }, closeSheet() { sheet.html = ""; },
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p, requestNotifications: async () => true }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} }, visibilityState: "visible" };

const { A } = await import("../src/app.js");
const V = await import("../src/views/tools/tasbih.js");
const AD = await import("../src/views/tools/adhkar.js");
const AFS = await import("../src/views/tools/after-salah.js");
const DU = await import("../src/views/tools/durud.js");
const { T } = await import("../src/views/tools/core.js");
const { ADHKAR } = await import("../src/tools/data/adhkar.js");
const { AFTER_SALAH } = await import("../src/tools/data/after-salah.js");
const { DURUD } = await import("../src/tools/data/durud.js");
const reading = await import("../src/reading.js");
const { cardName } = await import("../src/views/tools/strings-tools.js");
const K = () => tb.dayKey(AS, NOWD);
const lastToast = () => toasts[toasts.length - 1];

beforeEach(() => {
  const f = fresh();
  for (const k of Object.keys(AS)) delete AS[k];
  Object.assign(AS, f);
  toasts.length = 0; sheet.html = "";
  A.go = () => {};
  T.screen = "adhkar"; T.set = null; T.asPrayer = null; T.asKey = null;
});

describe("the tasbīḥ counter: Counted on your own?", () => {
  it("the counter has the link under the tap pad (not while locked); it opens the sheet", () => {
    T.screen = "tasbih";
    expect(V.tasbihView()).toContain(">Counted on your own?</button>");
    A.tbOwn();
    expect(sheet.html).toContain("Mark Subhānallāh done");
    expect(sheet.html).toContain("Mark all done");
    expect(sheet.html).toContain("Every step · 33 · 33 · 34");
    expect(sheet.html).toContain("Add a number");
    expect(sheet.html).not.toContain("Which one"); // Tasbīh Fātimah is said in order: no choice of step
  });
  it("the three tasbīḥāt: Which one chips; at Durūd (300): Mark Durūd done, Today 0 → 300", () => {
    tb.setAmount(AS, "three.durud", 300);
    tb.setLast(AS, "three", 1);
    A.tbOwn();
    expect(sheet.html).toContain("Which one");
    expect(sheet.html).toContain("Mark Durūd done");
    expect(sheet.html).toContain("Today 0 → 300");
    expect(sheet.html).toContain("Every step · 100 · 300 · 100");
    A.tbOwnStep(2);
    expect(sheet.html).toContain("Mark Istighfār done");
    A.tbOwnStep(1);
    A.tbOwnMark();
    expect(tb.countsFor(AS, K())["three.durud"]).toBe(300);
    expect(lastToast().m).toBe("Durūd marked done");
    expect(tb.lastOf(AS).step).toBeNull(); // the hand-chosen step is done: let go, as after a tap
    lastToast().o.undo();
    expect(tb.countsFor(AS, K())["three.durud"]).toBe(0);
    expect(tb.lastOf(AS).step).toBe(1); // and put back
    expect(lastToast().m).toBe("Put back as it was");
  });
  it("Mark all done on the counter: the set-done screen once; Undo restores the counts and leaves it", () => {
    T.screen = "tasbih";
    tb.addTo(AS, "fatimah", 20, { key: K() });
    A.tbOwn();
    A.tbOwnAll();
    expect(tb.setsDone(AS, K())).toEqual(["fatimah"]);
    const h = V.tasbihView();
    expect(h).toContain("Tasbīh Fātimah done");
    expect(h).toContain("Counts in today’s good deeds");
    expect(h).not.toContain("Alhamdulillāh done"); // no step-end flash
    lastToast().o.undo();
    expect(tb.countsFor(AS, K())).toEqual({ "fatimah.subhan": 20, "fatimah.hamd": 0, "fatimah.takbir": 0 });
    expect(V.tasbihView()).not.toContain("tb-dbody");
  });
  it("Add a number adds the typed number to the step; a bad number is refused", () => {
    const field = { value: "250", setAttribute() {}, focus() {} };
    const doc = globalThis.document, get = doc.getElementById;
    doc.getElementById = id => (id === "tb-own-n" ? field : null);
    try {
      tb.setLast(AS, "tahlil");
      A.tbOwn();
      A.tbOwnAdd();
      expect(tb.countsFor(AS, K()).tahlil).toBe(250);
      expect(lastToast().m).toBe("Added 250 to Lā ilāha illallāh · now 250");
      A.tbOwn(); field.value = "0"; A.tbOwnAdd();
      expect(lastToast().m).toBe("Type a whole number from 1 to 100,000");
      expect(tb.countsFor(AS, K()).tahlil).toBe(250);
    } finally { doc.getElementById = get; }
  });
  it("the list: ✓ Done on each row (Mark <name> done), + Add on a free count, none once done today", () => {
    const id = tb.addCustom(AS, { name: "Free", target: null }, "free2");
    let h = V.tasbihListView();
    expect(h).toContain('aria-label="Mark Tasbīh Fātimah done"');
    expect(h).toContain('aria-label="Mark The three tasbīhāt done"');
    expect(h).toContain('aria-label="Add a number to Free"');
    A.tbRowDone("three");
    expect(tb.setsDone(AS, K())).toEqual(["three.kalimah", "three.durud", "three.istighfar"]);
    expect(lastToast().m).toBe("The three tasbīhāt marked done");
    h = V.tasbihListView();
    expect(h).not.toContain('aria-label="Mark The three tasbīhāt done"');
    expect(h).toContain("Today · 3 sets done");
    lastToast().o.undo();
    expect(tb.setsDone(AS, K())).toEqual([]);
    A.tbOwn(id);
    expect(sheet.html).not.toContain("Mark all done");
    expect(sheet.html).not.toContain("Mark Free done");
    expect(sheet.html).toContain("Add a number");
  });
});

describe("adhkār cards: ✓ Done, and the done bar", () => {
  const multi = () => ADHKAR.find(it => (it.count || 0) > 1);
  const once = () => ADHKAR.find(it => it.count === 1 && it.parts.length === 1);
  const counts = n => AS.tools?.adhkar?.[K()]?.morning?.c?.[n];
  it("a card said more than once has ✓ Done; a card said once has none", () => {
    T.set = "morning";
    const h = AD.adhkarView();
    expect(h).toContain(`onclick="event.stopPropagation();A.tlFill(${multi().n})"`);
    expect(h).not.toContain(`A.tlFill(${once().n})`);
    expect(h).toContain("rd-tickl"); // the done bar (its sub-line was cut in the copy pass, 1 Jan 2027)
  });
  it("✓ Done fills the card at once; Undo puts back its count (1 of 3 stays 1 of 3)", () => {
    T.set = "morning";
    const it = multi();
    A.tlTap(it.n);
    expect(counts(it.n)).toEqual([1]);
    A.tlFill(it.n);
    expect(counts(it.n)).toEqual([it.count]);
    expect(lastToast().m).toBe(`${cardName(it.title)} · ${it.count} of ${it.count}`);
    lastToast().o.undo();
    expect(counts(it.n)).toEqual([1]);
  });
  it("the last card's ✓ Done ticks the set off; its Undo unticks and restores the card", () => {
    T.set = "morning";
    const last = ADHKAR[ADHKAR.length - 1];
    for (const it of ADHKAR) if (it !== last) A.tlFill(it.n); // (a card said once shows no ✓ Done; the action fills it too)
    A.tlTap(last.n); // part of the last card by tapping
    const before = counts(last.n).slice();
    A.tlFill(last.n);
    expect(reading.isReadDone(AS, "morning", NOWD)).toBe(true);
    expect(lastToast().m).toBe("Morning adhkār ticked off for today");
    lastToast().o.undo();
    expect(reading.isReadDone(AS, "morning", NOWD)).toBe(false);
    expect(counts(last.n)).toEqual(before);
  });
  it("ticked off with the done bar: every card shows as said, the counts are kept; unticked: they show again", () => {
    T.set = "morning";
    const it = multi();
    A.tlTap(it.n);
    reading.setReadDone(AS, "morning", true, NOWD);
    expect(AD.setTicked("morning")).toBe(true);
    const pg = AD.progress("morning", undefined, AD.shownState("morning"));
    expect(pg.complete).toBe(true);
    expect(AD.adhkarView()).toContain("Morning adhkār done");
    expect(AD.adhkarView()).not.toContain("A.tlFill(");
    expect(counts(it.n)).toEqual([1]); // kept
    A.tlTap(it.n); // a tap does nothing while ticked off
    expect(counts(it.n)).toEqual([1]);
    reading.setReadDone(AS, "morning", false, NOWD);
    expect(AD.progress("morning", undefined, AD.shownState("morning")).said).toBe(1);
    expect(AD.adhkarView()).toContain(`A.tlFill(${it.n})`);
  });
});

describe("after ṣalāh: ✓ Done", () => {
  it("fills a card (the tasbīḥ card: 33 · 33 · 33 · 1); Undo puts its counts back", () => {
    const ts = AFTER_SALAH.find(x => x.tasbih);
    const { prayer, key } = AFS.slot(NOWD);
    expect(AFS.afterSalahView()).toContain(`A.asFill(${ts.n})`);
    A.asTap(ts.n);
    A.asFill(ts.n);
    expect(AFS.asState(prayer, key).c[ts.n]).toEqual([33, 33, 33, 1]);
    lastToast().o.undo();
    expect(AFS.asState(prayer, key).c[ts.n]).toEqual([1, 0, 0, 0]);
    const ist = AFTER_SALAH.find(x => x.id === "istighfar");
    A.asFill(ist.n);
    expect(AFS.asState(prayer, key).c[ist.n]).toEqual([3]);
    expect(AFS.afterSalahView()).not.toContain(`A.asFill(${ist.n})`); // done: no ✓ Done
  });
  it("Mark all done (the bar at the foot) fills every card of that prayer; Undo puts back exactly what was there", () => {
    const { prayer, key } = AFS.slot(NOWD);
    const before = JSON.parse(JSON.stringify(AFS.asState(prayer, key)));
    expect(AFS.asProgress(prayer, key).complete).toBe(false);
    expect(AFS.afterSalahView()).toContain('onclick="A.asAll()"');
    expect(AFS.afterSalahView()).toContain("Mark all done");
    A.asAll();
    expect(AFS.asProgress(prayer, key).complete).toBe(true);
    expect(AFS.asState(prayer, key).done).toBeGreaterThan(0);
    expect(lastToast().m).toMatch(/^Adhkār after .+ done$/);
    expect(AFS.afterSalahView()).not.toContain("A.asAll()"); // all done: no bar
    lastToast().o.undo();
    expect(AFS.asState(prayer, key)).toEqual(before);
    expect(AFS.asProgress(prayer, key).complete).toBe(false);
  });
});

describe("forty durūd: Mark all 40 read", () => {
  it("ticks all forty and the Durūd / Salawāt deed; Undo puts back exactly what was there", () => {
    const key = DU.durudKey(NOWD);
    expect(DU.durudView()).toContain("Mark all 40 read");
    A.tlDurudOpen = () => {};
    A.tlDurudRead(1); A.tlDurudRead(2);
    A.tlDurudAll();
    expect(DU.readCount(key)).toBe(DURUD.length);
    expect(AS.days[dkey(NOWD)].amal.salawat?.done).toBe(true);
    expect(lastToast().m).toBe("All forty marked read");
    expect(DU.durudView()).not.toContain("Mark all 40 read");
    lastToast().o.undo();
    expect(AS.tools.durud[key].read).toEqual([1, 2]);
    expect(AS.days[dkey(NOWD)].amal.salawat?.done).toBeFalsy();
  });
  it("the done bar ticks the deed, not the forty: the list says so", () => {
    reading.setReadDone(AS, "durud", true, NOWD);
    const h = DU.durudView();
    expect(h).toContain("Durūd ticked off for today");
    expect(h).toContain("0 / 40");
  });
});

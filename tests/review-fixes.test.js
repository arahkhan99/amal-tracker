// Fixes from the full code review of the redesign branch (7 Dec 2026), one test each.
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { dkey, addDays } from "../src/util.js";
import { setReadDone, isReadDone, itemDayKey } from "../src/reading.js";
import { naflTimes } from "../src/today.js";
import { readDayState } from "../src/stats.js";

const TUE = new Date(2026, 10, 17);
const fresh = d => { const S = store.defaultState(d); S.profile.onboarded = true; S.createdKey = dkey(new Date(2026, 10, 1)); return S; };
const at = (S, day, p, min = 20) => new Date(+timesFor(day, S.settings)[p] + min * 60000);

describe("sync keeps Qurʾān reading when only one phone has it", () => {
  it("the other phone's newer edit of the day (a prayer log) doesn't drop the pages read", () => {
    const k = dkey(TUE);
    const A = fresh(TUE), B = fresh(TUE);
    A.days[k] = { prayers: {}, amal: {}, note: "", u: 1000, quran: { pages: ["indopak15:212", "indopak15:213"] } };
    B.days[k] = { prayers: { Asr: "ontime" }, amal: {}, note: "", u: 2000 };
    A.updatedAt = 1000; B.updatedAt = 2000;
    const out = store.mergeStates(A, B);
    expect(out.days[k].prayers.Asr).toBe("ontime");
    expect(out.days[k].quran.pages).toEqual(["indopak15:212", "indopak15:213"]);
  });
});

describe("a night reading ticked after midnight belongs to the night before", () => {
  it("al-Mulk at 00:30 counts for the evening before; that evening it shows done, the next evening it doesn't", () => {
    const S = fresh(TUE), next = addDays(TUE, 1);
    const late = new Date(next.getFullYear(), next.getMonth(), next.getDate(), 0, 30);
    expect(itemDayKey(S, "mulk", late)).toBe(dkey(TUE));
    setReadDone(S, "mulk", true, late);
    expect(S.days[dkey(TUE)].reads.mulk).toBe(true);
    expect(isReadDone(S, "mulk", at(S, TUE, "Isha"))).toBe(true);
    expect(isReadDone(S, "mulk", at(S, next, "Isha"))).toBe(false);
  });
  it("morning readings and al-Kahf keep their own days", () => {
    const S = fresh(TUE), next = addDays(TUE, 1);
    const late = new Date(next.getFullYear(), next.getMonth(), next.getDate(), 0, 30);
    expect(itemDayKey(S, "morning", late)).toBe(dkey(next));
    expect(itemDayKey(S, "mulk", at(S, next, "Fajr"))).toBe(dkey(next));
  });
});

describe("an Undo never tombstones a counter", () => {
  it("removing a small number (a khatm count) leaves no note, so a later sync keeps the new count", () => {
    const S = fresh(TUE);
    S.tools = { hizb: { weeks: {}, khatms: 0 } };
    store.restoreTools(S, {});
    expect(S.tools.cleared?.["hizb/khatms"]).toBeUndefined();
    const merged = store.mergeTools({ hizb: { khatms: 1 }, ...(S.tools.cleared ? { cleared: S.tools.cleared } : {}) }, { hizb: { khatms: 1 } });
    expect(merged.hizb.khatms).toBe(1);
  });
  it("a done stamp removed by an Undo is still noted", () => {
    const S = fresh(TUE), stamp = Date.now();
    S.tools = { read: { [dkey(TUE)]: { mulk: stamp } } };
    store.restoreTools(S, { read: { [dkey(TUE)]: {} } });
    expect(S.tools.cleared[`read/${dkey(TUE)}/mulk`]).toBeGreaterThanOrEqual(stamp);
  });
});

describe("ad-Dukhān is weekly in Progress, like al-Kahf", () => {
  it("not due on the other days of the week", () => {
    const S = fresh(TUE);
    expect(readDayState(S, dkey(TUE), "dukhan", at(S, TUE, "Isha"))).toBe("na");
  });
});

describe("Tahajjud runs until the Fajr that ends the night", () => {
  it("for a past day opened from the calendar: the next morning's Fajr", () => {
    const S = fresh(TUE), past = addDays(TUE, -3);
    const t = naflTimes(dkey(past), S.settings, at(S, TUE, "Dhuhr"));
    expect(+t.tahajjud).toBe(+timesFor(addDays(past, 1), S.settings).Fajr);
  });
  it("today before Fajr: this morning's; after Fajr: tomorrow's", () => {
    const S = fresh(TUE);
    expect(+naflTimes(dkey(TUE), S.settings, at(S, TUE, "Fajr", -60)).tahajjud).toBe(+timesFor(TUE, S.settings).Fajr);
    expect(+naflTimes(dkey(TUE), S.settings, at(S, TUE, "Dhuhr")).tahajjud).toBe(+timesFor(addDays(TUE, 1), S.settings).Fajr);
  });
});

// Every counted reading lives in the day log (day.reads, durūd too), so a cloud sync can cut the readers' own history
// (S.tools.read / .durud / .manzil / .hizb.weeks) to what the readers use (24 Dec 2026, tests/doc-size.test.js).
// store.backfillReads copies the readings that history holds into day.reads in store.normalize (load, a restored backup,
// the cloud copy a merge takes) and before every trim (cloud-docs.trimTools, run by cloud.js on the merged state).
// These tests check that nothing a user sees changes:
// Provisions per day, levels, the counted readings and the Progress week states, before vs after the fill and the trim,
// on a heavy user, across two phones, and with a copy from an app version that knows nothing of it.
import { describe, it, expect, beforeAll, vi } from "vitest";
import * as store from "../src/store.js";
import * as pts from "../src/points.js";
import * as st from "../src/stats.js";
import { trimTools, TOOL_DAYS, TOOL_WEEKS, canonicalJson } from "../src/cloud-docs.js";
import { setReadDone, isReadDone, markRead } from "../src/reading.js";
import { timesFor } from "../src/times.js";
import { dkey, addDays } from "../src/util.js";
import { heavyState } from "./helpers/heavy-state.js";

// The heavy user (2 years of every reader every day) and its merges take seconds, more when the whole suite runs.
vi.setConfig({ testTimeout: 30000, hookTimeout: 60000 });

const copy = o => JSON.parse(JSON.stringify(o));
const END = new Date(2026, 11, 31, 21), TODAY = dkey(END);
/** One sync as cloud.js doSync does it: merge with the cloud copy, then trimTools; the result is applied and pushed. */
const sync = (S, cloud, now = END) => trimTools(store.mergeStates(S, cloud), now);
const sameDays = (a, b) => expect(canonicalJson(a.days)).toBe(canonicalJson(b.days));
/** Load as the app does (store.load), from a state saved on this phone. */
const loadFrom = (S, now = END) => {
  const mem = new Map([["amal-tracker-v1", JSON.stringify(S)]]);
  return store.load({ getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) }, now);
};
/** Copies of the readers' history from before day.reads existed: the same state without any day.reads. */
const legacy = S => { const L = copy(S); for (const d of Object.values(L.days)) delete d.reads; return L; };
/** What an app version from before this change counts: day.reads without durūd (it only read READ_IDS there). */
const oldView = S => { const O = copy(S); for (const d of Object.values(O.days)) if (d.reads) { delete d.reads.durud; if (!Object.keys(d.reads).length) delete d.reads; } return O; };

/** Everything Provisions and Progress show, for every day up to `today`. */
function shown(S, today = TODAY, now = END) {
  const p = pts.provisions(S, { today });
  const reads = pts.readsByDay(S), made = pts.makeupsByDay(S, { today }).byDay;
  const homeFull = !!S.settings?.provisions?.homeFull, madhhab = S.settings?.madhhab;
  const keys = [...new Set([...Object.keys(S.days), ...Object.keys(reads)])].filter(k => k >= S.createdKey && k <= today).sort();
  const counted = {}, progress = {}, parts = {};
  for (const k of keys) {
    counted[k] = pts.countedReads(S.days[k], reads[k]).slice().sort();
    progress[k] = pts.READ_IDS.map(id => st.readDayState(S, k, id, now, reads)).join(",");
    parts[k] = pts.dayProvisions(S.days[k], { homeFull, makeups: made[k] || 0, reads: reads[k], madhhab }).parts
      .map(x => (x.reads ? { ...x, reads: x.reads.slice().sort() } : x));
  }
  return { total: p.total, level: p.level, daysLogged: p.daysLogged, since: p.since, byDay: p.byDay, counted, progress, parts };
}
const toolSizes = S => ({ read: Object.keys(S.tools.read).length, durud: Object.keys(S.tools.durud).length, manzil: Object.keys(S.tools.manzil).length, weeks: Object.keys(S.tools.hizb.weeks).length });

let H, L;
beforeAll(() => {
  H = heavyState({ years: 2, noteLen: 40 }); // 2025-2026, every reader every day; day.reads has all but durūd
  L = legacy(H);                              // the same, saved before day.reads existed
});

describe("backfill + trim: what the user sees is the same for every past day", () => {
  for (const [name, get] of [["heavy user (durūd only in the readers' history)", () => H], ["readings only in the readers' history (before day.reads)", () => L]]) {
    it(`${name}: Provisions per day, level, counted readings and Progress states equal; the history is cut`, () => {
      const S = get(), before = shown(S), json = JSON.stringify(S);
      const after = trimTools(loadFrom(S), END);
      expect(JSON.stringify(S)).toBe(json); // the input is never modified
      expect(toolSizes(S).read).toBeGreaterThan(700);
      expect(toolSizes(after)).toEqual({ read: TOOL_DAYS.read, durud: TOOL_DAYS.durud, manzil: TOOL_DAYS.manzil, weeks: TOOL_WEEKS.hizb });
      const now = shown(after);
      expect(now.total).toBe(before.total);
      expect(now.level).toBe(before.level);
      expect(now.byDay).toEqual(before.byDay);
      expect(now.counted).toEqual(before.counted);
      expect(now.progress).toEqual(before.progress);
      expect(now.parts).toEqual(before.parts);
      expect(Object.keys(now.byDay).length).toBeGreaterThan(700);
      // durūd counted on days without the salawāt deed (excused days in the helper have it ticked: none there)
      expect(Object.values(now.counted).some(ids => ids.includes("durud"))).toBe(false);
    });
  }

  it("durūd counted from the reader's history alone (no salawāt deed that day) stays counted after the trim", () => {
    const S = copy(L);
    for (const d of Object.values(S.days)) delete d.amal.salawat; // a durūd reader stamp from before the merge, no deed
    const before = shown(S), after = shown(trimTools(S, END));
    expect(Object.values(before.counted).filter(ids => ids.includes("durud")).length).toBeGreaterThan(700);
    expect(after.byDay).toEqual(before.byDay);
    expect(after.counted).toEqual(before.counted);
  });

  it("a reading on a day with no day record gets one (only the reading in it), and still counts", () => {
    const S = copy(L), gone = ["2025-03-03", "2025-08-14", "2026-02-27"];
    for (const k of gone) delete S.days[k];
    const before = shown(S), after = trimTools(S, END);
    expect(shown(after).byDay).toEqual(before.byDay);
    for (const k of gone) {
      expect(after.days[k]).toMatchObject({ prayers: {}, amal: {}, note: "", u: 1 });
      expect(Object.keys(after.days[k].reads).length).toBeGreaterThan(0);
    }
  });

  it("days after today wait in the history (a Hizb manzil read ahead counts from its own day, as hizb.js does)", () => {
    const S = store.defaultState(new Date(2026, 11, 1));
    S.profile.onboarded = true;
    // the Hizb week from Sat 26 Dec: manzil 1 (Sat) and manzil 6 (Thu 31 Dec, read ahead on the Saturday)
    S.tools = { hizb: { weeks: { "2026-12-26": { read: { 1: 1.79e12, 6: 1.79e12 } } }, khatms: 0 } };
    const sat = new Date(2026, 11, 26, 12), t = trimTools(S, sat);
    expect(t.days["2026-12-26"].reads).toEqual({ hizb: true });
    expect(t.days["2026-12-31"]).toBeUndefined();
    expect(pts.readsByDay(t)["2026-12-31"]).toEqual(["hizb"]); // still counted from the week, when its day comes
    expect(trimTools(t, END).days["2026-12-31"].reads).toEqual({ hizb: true });
  });
});

describe("the fill is idempotent and never fights", () => {
  it("a second fill or trim changes nothing (same object); each filled day's u goes up by exactly 1", () => {
    const b1 = store.backfillReads(L, { today: TODAY });
    expect(b1).not.toBe(L);
    expect(store.backfillReads(b1, { today: TODAY })).toBe(b1);
    const t1 = trimTools(L, END);
    expect(trimTools(t1, END)).toBe(t1);
    expect(trimTools(trimTools(t1, END), END)).toBe(t1);
    let filled = 0;
    for (const [k, d] of Object.entries(t1.days)) {
      if (d === L.days[k]) continue; // days with nothing to fill are the same objects
      // a Hizb manzil the helper's week puts on 31 Dec 2024 (before the log starts): a new record, u 1
      if (!L.days[k]) { expect(d).toEqual({ prayers: {}, amal: {}, note: "", reads: { hizb: true }, u: 1 }); continue; }
      filled++;
      expect(d.u).toBe(L.days[k].u + 1);
      expect({ ...d, reads: undefined, u: undefined }).toEqual({ ...L.days[k], reads: undefined, u: undefined });
    }
    expect(filled).toBeGreaterThan(700);
    expect(t1.updatedAt).toBe(L.updatedAt); // not a user change: updatedAt stays
  });

  it("load → save → load gives the same state (nothing is filled twice); a restored backup is filled the same way", () => {
    const a = loadFrom(L), b = loadFrom(a);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(loadFrom(H).days["2026-06-10"].reads.durud).toBe(true);
    // normalize does it (load, A.restore's backup file, the cloud copy a merge takes)
    sameDays(store.normalize(copy(L), END), a);
  });
});

describe("two phones and the cloud copy after the update", () => {
  it("both phones fill the same days the same way: one round of syncs, then nothing changes", () => {
    let cloud = copy(L); // the cloud copy as an earlier version left it
    let A = loadFrom(L), B = loadFrom(L);
    sameDays(A, B); // filled on each phone on its own: the same days, the same u
    A = sync(A, cloud); cloud = copy(A);
    B = sync(B, cloud); cloud = copy(B);
    A = sync(A, cloud);
    sameDays(A, B);
    expect(canonicalJson(A.tools)).toBe(canonicalJson(B.tools));
    // stable: another round on either phone changes nothing
    expect(canonicalJson(sync(A, copy(B)))).toBe(canonicalJson(A));
    expect(canonicalJson(sync(B, copy(A)))).toBe(canonicalJson(B));
    for (const [k, d] of Object.entries(A.days)) if (L.days[k]?.u) expect(d.u - L.days[k].u).toBeLessThanOrEqual(1);
    expect(shown(A).byDay).toEqual(shown(L).byDay);
    expect(toolSizes(A).read).toBe(TOOL_DAYS.read);
  });

  it("a day another phone edited later (without the reading) gets the reading back from the history, on both phones", () => {
    const now = new Date(2026, 11, 22, 21), K = dkey(now);
    const base = store.defaultState(new Date(2026, 11, 1));
    base.profile.onboarded = true;
    base.settings.location = { lat: 51.51, lng: -0.13, label: "London", source: "city" };
    base.updatedAt = 1000;
    const A = copy(base), B = copy(base);
    setReadDone(A, "mulk", true, now); A.days[K].u = 2000; A.updatedAt = 2000; // al-Mulk ticked on A
    store.setPrayer(B, K, "Isha", "ontime", now); B.days[K].u = 3000; B.updatedAt = 3000; // B, not synced, logs ʿIshāʾ later
    const onB = sync(B, copy(A), now);
    expect(onB.days[K].prayers.Isha).toBe("ontime");
    expect(onB.days[K].reads).toEqual({ mulk: true });
    expect(onB.days[K].u).toBe(3001);
    const onA = sync(A, copy(onB), now);
    sameDays(onA, onB);
    expect(pts.provisions(onA, { today: K }).byDay[K]).toBe(pts.provisions(onB, { today: K }).byDay[K]);
    // and the same result whichever phone merges first
    sameDays(sync(A, copy(B), now), onB);
  });
});

describe("a copy from an app version without the fill", () => {
  /** The old phone: the full history and no day.reads (as saved before it existed); it then edits an old day's note. */
  function oldPhone(updatedAt) {
    const O = copy(L), old = "2025-02-11";
    O.days[old] = { ...O.days[old], note: "edited on the old phone", u: 1.8e12 };
    O.updatedAt = updatedAt;
    return { O, old };
  }

  for (const newer of ["old", "new"]) {
    it(`merged into a filled and trimmed phone (${newer} phone saved last): nothing is lost, the trim changes no count`, () => {
      const A = trimTools(loadFrom(L), END);
      const { O, old } = oldPhone(newer === "old" ? L.updatedAt + 10 : L.updatedAt - 10);
      const M = store.mergeStates(A, O);               // what the merge alone gives (the old copy's history joined back)
      const T = trimTools(M, END);                       // what cloud.js applies and pushes
      expect(shown(T)).toEqual(shown(M));
      expect(shown(T).byDay).toEqual(shown(O).byDay);    // the same counts the old phone shows for its own data
      expect(T.days[old].note).toBe("edited on the old phone"); // its edit is kept, with the readings filled in
      expect(T.days[old].reads).toEqual(A.days[old].reads);
      expect(T.days[old].u).toBe(1.8e12 + 1);
      expect(toolSizes(T).read).toBe(TOOL_DAYS.read);
    });
  }

  it("the old phone taking the new cloud copy keeps every count (its own history stays; filled days win by u)", () => {
    const A = trimTools(loadFrom(L), END), { O } = oldPhone(L.updatedAt - 10);
    const cloud = copy(trimTools(store.mergeStates(A, O), END));
    const O2 = store.mergeStates(O, cloud);           // the old app merges; it neither fills nor trims
    expect(shown(oldView(O2)).byDay).toEqual(shown(O).byDay);
    for (const [k, d] of Object.entries(O2.days)) if (A.days[k]?.reads) expect(d.reads).toEqual(cloud.days[k].reads);
  });

  it("an old app restoring a trimmed cloud copy on a new phone: only durūd on days past the window is missing there (shown again once updated)", () => {
    const S = copy(L);
    for (const d of Object.values(S.days)) delete d.amal.salawat; // so durūd counts from the reader's history
    const T = trimTools(S, END);
    const oldShows = shown(oldView(T)), newShows = shown(T), full = shown(S);
    expect(newShows.byDay).toEqual(full.byDay);
    const keptFrom = Object.keys(T.tools.read).sort()[0];
    for (const [k, ids] of Object.entries(full.counted)) {
      const lost = ids.filter(id => !oldShows.counted[k].includes(id));
      expect(lost).toEqual(k < keptFrom ? ["durud"] : []);
    }
  });
});

describe("the readers write durūd to the day log, and unticks clear it", () => {
  const fresh = (day = new Date(2026, 10, 17)) => { const S = store.defaultState(day); S.profile.onboarded = true; S.createdKey = dkey(new Date(2026, 10, 1)); return S; };
  const at = (S, day, p, min = 20) => new Date(+timesFor(day, S.settings)[p] + min * 60000);

  it("a durūd tick in Read: day.reads.durud with the salawāt deed (one good deed); the untick clears both", () => {
    const S = fresh(), now = at(S, new Date(2026, 10, 17), "Asr"), K = dkey(now);
    setReadDone(S, "durud", true, now);
    expect(S.days[K].reads).toEqual({ durud: true });
    expect(S.days[K].amal.salawat.done).toBe(true);
    expect(pts.dayBreakdown(S, K, { today: K }).parts.find(x => x.kind === "deeds").count).toBe(1);
    setReadDone(S, "durud", false, now);
    expect(S.days[K].reads).toBeUndefined();
    expect(pts.readsByDay(S)[K]).toBeUndefined();
  });

  it("the forty durūd finished on Thursday night count on Friday (markRead), and a restart clears it", () => {
    const S = fresh(), thu = new Date(2026, 10, 19), now = at(S, thu, "Isha"), FRI = "2026-11-20";
    S.tools = { durud: { [FRI]: { read: [1, 2, 3], done: now.getTime() } } };
    markRead(S, "durud", now);
    expect(S.days[FRI].reads).toEqual({ durud: true });
    expect(S.days[dkey(thu)]).toBeUndefined();
    store.clearToolStamp(S, `durud/${FRI}/done`);
    markRead(S, "durud", now);
    expect(S.days[FRI].reads).toBeUndefined();
  });

  // [item, day, when]: every Read item at a time it is on For today (as tests/untick-sync.test.js), synced as cloud.js does
  const ITEMS = [["hizb", 17, "Asr"], ["manzil", 17, "Asr"], ["mulk", 17, "Isha"], ["yasinAm", 17, "Dhuhr"], ["kahf", 20, "Asr"], ["durud", 20, "Asr"]];
  for (const [id, d, p] of ITEMS) {
    it(`${id}: tick, sync, untick, sync (with trimTools) → not done and not counted`, () => {
      const day = new Date(2026, 10, d), S = fresh(day), now = at(S, day, p), when = new Date(2026, 10, d, 23);
      setReadDone(S, id, true, now); S.updatedAt = 1000;
      const cloud = copy(trimTools(S, when));
      expect(Object.values(pts.readsByDay(cloud)).flat()).toContain(id);
      setReadDone(S, id, false, now); S.updatedAt = 2000;
      const merged = sync(S, cloud, when);
      expect(isReadDone(merged, id, now)).toBe(false);
      expect(Object.values(pts.readsByDay(merged)).flat()).not.toContain(id);
      expect(Object.values(pts.readsByDay(sync(cloud, copy(merged), when))).flat()).not.toContain(id);
    });
  }
});

describe("the readers' history is cut to what each reader keeps", () => {
  it("windows: read 40, manzil 40, durūd 14 days, Hizb 30 weeks (the readers' own prune); the khatm count stays", () => {
    expect(TOOL_DAYS).toMatchObject({ read: 40, manzil: 40, durud: 14, adhkar: 40, afterSalah: 14 });
    expect(TOOL_WEEKS).toEqual({ hizb: 30 });
    const t = trimTools(H, END);
    expect(t.tools.hizb.khatms).toBe(H.tools.hizb.khatms);
    // the current Hizb week, today's (and Friday's) reads and Read's "Last read" day under durūd are all kept
    const wk = Object.keys(H.tools.hizb.weeks).sort().at(-1);
    expect(t.tools.hizb.weeks[wk]).toEqual(H.tools.hizb.weeks[wk]);
    expect(t.tools.read[TODAY]).toEqual(H.tools.read[TODAY]);
    expect(t.tools.durud[dkey(addDays(END, -1))]).toEqual(H.tools.durud[dkey(addDays(END, -1))]);
  });
});

// Review (24 Dec 2026): day.reads merged day by day like day.quran (both copies' readings), minus the ones a note in
// S.tools.cleared says were unticked since, while the history still covers that day (store.clearedReads).
describe("review fixes: old-app unticks, stale edits, ties", () => {
  const fresh = (day = new Date(2026, 10, 17)) => { const S = store.defaultState(day); S.profile.onboarded = true; S.createdKey = dkey(new Date(2026, 10, 1)); return S; };
  const at = (S, day, p, min = 20) => new Date(+timesFor(day, S.settings)[p] + min * 60000);
  const deedsOn = (S, K) => pts.dayBreakdown(S, K, { today: K }).parts.find(x => x.kind === "deeds")?.count || 0;

  // An app version from before day.reads.durud: its unticks clear the salawāt deed and the reader's stamps (with notes)
  // but never touch day.reads (its markRead ignores durūd).
  const OLD_UNTICKS = {
    "Read's durūd untick": (O, K, now) => { store.setAmal(O, K, "salawat", false, "", now); store.clearToolStamp(O, `durud/${K}/done`); store.clearToolStamp(O, `read/${K}/durud`); },
    "the forty durūd's Undo": (O, K) => { store.clearToolStamp(O, `durud/${K}/done`); delete O.days[K].amal.salawat; },
    "the forty durūd's Restart": (O, K) => { O.tools.durud[K].read = []; store.clearToolStamp(O, `durud/${K}/done`); },
  };
  for (const [name, untick] of Object.entries(OLD_UNTICKS)) {
    it(`an old app's durūd untick (${name}) reaches new phones: day.reads.durud goes too, nothing is counted`, () => {
      const day = new Date(2026, 10, 17), S = fresh(day), now = at(S, day, "Asr"), K = dkey(now), when = new Date(2026, 10, 17, 23);
      if (name === "Read's durūd untick") setReadDone(S, "durud", true, now);
      else { S.tools = { durud: { [K]: { read: [1, 2, 3], done: now.getTime() } } }; markRead(S, "durud", now); if (name !== "the forty durūd's Restart") store.ensureDay(S, K).amal.salawat = { done: true, detail: "40", auto: true }; }
      S.days[K].u = 1000; S.updatedAt = 1000;
      expect(S.days[K].reads).toEqual({ durud: true });
      const O = copy(S); // the old phone has it (synced), then unticks
      untick(O, K, now);
      O.days[K].u = 2000; O.updatedAt = 2000;
      expect(O.days[K].reads).toEqual({ durud: true }); // the old app leaves it
      for (const merged of [sync(S, copy(O), when), sync(O, copy(S), when)]) {
        expect(isReadDone(merged, "durud", now)).toBe(false);
        expect(merged.days[K].reads).toBeUndefined();
        expect(deedsOn(merged, K)).toBe(0);
        expect(merged.days[K].u).toBe(2001); // one step past the old phone's day, so the old phone takes it too
      }
    });
  }

  it("an old phone editing an old day from a stale copy keeps that day's readings (the stamps are long trimmed)", () => {
    const A = trimTools(loadFrom(L), END), k = "2025-02-11";
    expect(A.tools.read[k]).toBeUndefined();
    expect(Object.keys(A.days[k].reads).length).toBeGreaterThan(5);
    // the old phone: the cloud's trimmed history (its own pruned too), and day k as it was before the fill; it edits it
    const O = copy(A);
    O.days[k] = { ...L.days[k], note: "edited on the old phone", u: 1.8e12 };
    O.updatedAt = A.updatedAt + 10;
    for (const merged of [sync(A, copy(O)), sync(O, copy(A))]) {
      expect(merged.days[k].note).toBe("edited on the old phone");
      expect(merged.days[k].reads).toEqual(A.days[k].reads);
      expect(merged.days[k].u).toBe(1.8e12 + 1);
      expect(shown(merged).byDay[k]).toBe(shown(A).byDay[k]);
    }
    // the old phone (whole-day merge by u) takes the day back with its edit and the readings
    const back = sync(A, copy(O));
    expect(back.days[k].u).toBeGreaterThan(O.days[k].u);
  });

  it("a tie at the same u with different readings filled on each phone keeps both (and both phones agree, once)", () => {
    const base = fresh(), k = "2026-11-05";
    base.days[k] = { prayers: { Fajr: "ontime" }, amal: {}, note: "", u: 100 };
    const A = copy(base), B = copy(base);
    A.days[k] = { ...A.days[k], reads: { mulk: true }, u: 101 }; // each phone filled a stamp the other never saw,
    B.days[k] = { ...B.days[k], reads: { hizb: true }, u: 101 }; // since pruned by the reader
    const onA = sync(A, copy(B)), onB = sync(B, copy(A));
    expect(onA.days[k].reads).toEqual({ hizb: true, mulk: true });
    sameDays(onA, onB);
    expect(onA.days[k].u).toBe(102);
    // stable after one round: the same days, the same hash, nothing to upload again
    sameDays(sync(onA, copy(onB)), onA);
    expect(sync(onA, copy(onB)).days).toEqual(onA.days);
  });

  it("the union never brings back an untick: a later edit from a phone that still had the reading", () => {
    const day = new Date(2026, 10, 17), S = fresh(day), now = at(S, day, "Isha"), K = dkey(now), when = new Date(2026, 10, 17, 23);
    setReadDone(S, "mulk", true, now); S.days[K].u = 1000; S.updatedAt = 1000;
    const B = copy(S); // has the tick
    setReadDone(S, "mulk", false, now); S.days[K].u = 2000; S.updatedAt = 2000;
    store.setPrayer(B, K, "Isha", "ontime", now); B.days[K].u = 3000; B.updatedAt = 3000; // B logs ʿIshāʾ later, offline
    for (const merged of [sync(S, copy(B), when), sync(B, copy(S), when)]) {
      expect(merged.days[K].prayers.Isha).toBe("ontime");
      expect(merged.days[K].reads).toBeUndefined();
      expect(isReadDone(merged, "mulk", now)).toBe(false);
    }
  });

  it("a note never removes a reading whose stamps may have been trimmed (the history no longer covers that day)", () => {
    const S = fresh(), k = "2026-09-01";
    S.days[k] = { prayers: {}, amal: {}, note: "", reads: { mulk: true }, u: 5 };
    // al-Mulk unticked on another path's clock, then read again (stamp kept), then 40 newer days pushed that stamp out
    S.tools = { read: {}, cleared: { [`read/${k}/mulk`]: 1.78e12 } };
    for (let i = 1; i <= 40; i++) S.tools.read[dkey(addDays(new Date(2026, 8, 1), i))] = { mulk: 1.79e12 };
    expect(store.backfillReads(S, { today: "2026-11-17" }).days[k].reads).toEqual({ mulk: true });
    expect(sync(S, copy(S)).days[k].reads).toEqual({ mulk: true });
    // with fewer than 40 newer days the stamp would still be there: no stamp + the note = unticked
    delete S.tools.read[dkey(addDays(new Date(2026, 8, 1), 40))];
    expect(store.backfillReads(S, { today: "2026-11-17" }).days[k].reads).toBeUndefined();
  });
});

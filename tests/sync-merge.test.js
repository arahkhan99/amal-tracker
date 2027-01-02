// Two phones, one account (sync review of 1 Jan 2027, findings 1-3): the reviewer's probes (probe-merge.mjs,
// probe-clock.mjs) as tests. Before the fix 9 of the 10 two-phone scenarios lost data: the main state went whole by
// updatedAt and each day whole by day.u. Now days merge field by field (day.at stamps), the rest three ways against
// what the cloud held at the last sync (store.syncBase), make-ups as base + both phones' changes.
import { describe, it, expect, vi } from "vitest";
import * as store from "../src/store.js";

const clone = x => JSON.parse(JSON.stringify(x));
const T0 = new Date(2027, 0, 1, 5).getTime();
const K = "2027-01-01";
/** Run fn with the clock at `ms` (Date.now and the Date passed in). */
const at = (ms, fn) => { const s = vi.spyOn(Date, "now").mockReturnValue(ms); try { return fn(new Date(ms)); } finally { s.mockRestore(); } };
/** A commit on a phone: S.updatedAt moves on, never back (store.nextStamp). */
const commit = (S, ms) => { S.updatedAt = store.nextStamp(S.updatedAt, ms); };
function cloudCopy() {
  const s = store.defaultState(new Date(2027, 0, 1));
  s.profile.onboarded = true; s.updatedAt = 1000;
  s.qada.Fajr = 100; s.qada.Dhuhr = 100;
  return s;
}
/** The sync: this phone's state, the cloud's copy, and what the cloud held at this phone's last sync. */
const sync = (mine, theirs, was) => store.mergeStates(mine, theirs, { base: store.syncBase(was, new Date(T0)) });

describe("two phones, one account: nothing one phone did is lost (probe-merge)", () => {
  it("1: the same day, a different prayer on each phone: both stay, whichever merges", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    at(T0 + 1 * 3600e3, now => { store.setPrayer(A, K, "Fajr", "ontime", now); commit(A, +now); });
    at(T0 + 8 * 3600e3, now => { store.setPrayer(B, K, "Dhuhr", "ontime", now); commit(B, +now); });
    for (const m of [sync(A, B, cloud), sync(B, A, cloud)]) expect(m.days[K].prayers).toEqual({ Fajr: "ontime", Dhuhr: "ontime" });
    expect(store.mergeDay(A.days[K], B.days[K])).toEqual(store.mergeDay(B.days[K], A.days[K]));
  });

  it("2: make-ups prayed on A, a setting changed later on B: both stay", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    for (let i = 0; i < 10; i++) store.madeUpPrayer(A, "Fajr", new Date(2027, 0, 1, 7)); A.updatedAt = 2000;
    B.settings.evening = false; B.updatedAt = 3000;
    for (const m of [sync(A, B, cloud), sync(B, A, cloud)]) {
      expect(m.qada.Fajr).toBe(90);
      expect(m.qada.monthLog["2027-01"].prayers).toBe(10);
      expect(m.qada.dayLog[K].prayers).toBe(10);
      expect(m.settings.evening).toBe(false);
    }
  });

  it("3: a new phone set up first, then signed in: the backup's make-ups, goal and own deeds are kept", () => {
    const cloud = cloudCopy(); cloud.qada.Fajr = 1200; cloud.qada.goal = 30;
    cloud.amalList.push({ id: "cX", name: "My deed", hint: "", detail: "none" });
    cloud.days["2026-12-20"] = { prayers: { Fajr: "ontime" }, amal: {}, note: "", u: 900 };
    const fresh = store.defaultState(); fresh.profile.onboarded = true; fresh.updatedAt = 5000;
    expect(store.firstSyncChoice(fresh, cloud)).toBe("remote");
    const m = store.mergeStates(fresh, cloud, { prefer: store.firstSyncChoice(fresh, cloud) });
    expect(m.qada.Fajr).toBe(1200);
    expect(m.qada.goal).toBe(30);
    expect(m.amalList.some(a => a.id === "cX")).toBe(true);
    expect(m.days["2026-12-20"].prayers.Fajr).toBe("ontime");
  });

  it("3b: the first-sync choice: asks only when both copies owe make-ups and they differ", () => {
    const cloud = cloudCopy(), phone = cloudCopy();
    expect(store.firstSyncChoice(phone, cloud)).toBe("remote"); // the same: the backup (as many days)
    phone.qada.Fajr = 5; cloud.qada.Fajr = 0; cloud.qada.Dhuhr = 0;
    expect(store.firstSyncChoice(phone, cloud)).toBe("local"); // only this phone owes
    cloud.qada.Fajr = 1200;
    expect(store.firstSyncChoice(phone, cloud)).toBe("ask");
    const m = store.mergeStates(phone, cloud, { prefer: "local" });
    expect(m.qada.Fajr).toBe(5); // "Keep this phone's"
    expect(store.mergeStates(phone, cloud, { prefer: "remote" }).qada.Fajr).toBe(1200); // "Use the backup"
  });

  it("4: a prayer marked missed on A, a setting on B: the make-up counts once and comes off when it is made up", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    at(T0 + 4 * 3600e3, now => { store.setPrayer(A, K, "Fajr", "missed", now); commit(A, +now); });
    at(T0 + 5 * 3600e3, () => { B.settings.evening = false; commit(B, T0 + 5 * 3600e3); });
    const m = sync(A, B, cloud);
    expect(m.days[K].prayers.Fajr).toBe("missed");
    expect(m.qada.Fajr).toBe(101);
    at(T0 + 6 * 3600e3, now => store.setPrayer(m, K, "Fajr", "madeup", now));
    expect(m.qada.Fajr).toBe(100);
  });

  it("4b: the same prayer marked missed on both phones counts once; missed on A then prayed on B comes off", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    at(T0 + 3600e3, now => { store.setPrayer(A, K, "Fajr", "missed", now); commit(A, +now); });
    at(T0 + 2 * 3600e3, now => { store.setPrayer(B, K, "Fajr", "missed", now); commit(B, +now); });
    expect(sync(A, B, cloud).qada.Fajr).toBe(101);
    const C = clone(cloud);
    at(T0 + 3 * 3600e3, now => { store.setPrayer(C, K, "Fajr", "ontime", now); commit(C, +now); });
    const m = sync(A, C, cloud);
    expect(m.days[K].prayers.Fajr).toBe("ontime");
    expect(m.qada.Fajr).toBe(100);
  });

  it("5: a phone whose clock was a day ahead: its stamps are brought back to the server's time, the later edit wins", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    at(T0 + 86400e3, now => { store.setPrayer(A, K, "Fajr", "missed", now); commit(A, +now); }); // A's clock: a day ahead
    const savedAt = T0 + 30 * 60e3; // the server's time when A's sync wrote it
    at(T0 + 3600e3, now => { store.setPrayer(B, K, "Fajr", "madeup", now); commit(B, +now); }); // the real later correction
    const fromCloud = clone(A);
    expect(store.clampStamps(fromCloud, savedAt + store.FUTURE_SLACK, { to: savedAt })).toBeGreaterThan(0);
    const m = sync(B, fromCloud, cloud);
    expect(m.days[K].prayers.Fajr).toBe("madeup");
    expect(m.qada.Fajr).toBe(100);
  });

  it("6: own deeds added on both phones: both stay (and one removed on a phone stays removed)", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    A.amalList.push({ id: "cA", name: "A deed", hint: "", detail: "none" }); A.updatedAt = 2000;
    B.amalList.push({ id: "cB", name: "B deed", hint: "", detail: "none" }); B.updatedAt = 3000;
    for (const m of [sync(A, B, cloud), sync(B, A, cloud), store.mergeStates(A, B)]) {
      expect(m.amalList.map(a => a.id)).toEqual(expect.arrayContaining(["cA", "cB", "quran", "sadaqah"]));
    }
    const C = clone(cloud); C.amalList = C.amalList.filter(a => a.id !== "sadaqah"); C.updatedAt = 1500;
    const m = sync(C, B, cloud);
    expect(m.amalList.some(a => a.id === "sadaqah")).toBe(false);
    expect(m.amalList.some(a => a.id === "cB")).toBe(true);
  });

  it("6b: custom tasbīḥāt made on each phone both stay; a renamed deed keeps its new name", () => {
    const cloud = cloudCopy(); cloud.settings.tasbih = { custom: [{ id: "k1", name: "One", target: 33, rounds: 1 }] };
    const A = clone(cloud), B = clone(cloud);
    A.settings.tasbih.custom.push({ id: "k2", name: "Two", target: 100, rounds: 1 }); A.updatedAt = 2000;
    B.settings.tasbih.custom.push({ id: "k3", name: "Three", target: null, rounds: 1 }); B.updatedAt = 3000;
    B.amalList.find(a => a.id === "morning").name = "Morning remembrance";
    const m = sync(A, B, cloud);
    expect(m.settings.tasbih.custom.map(c => c.id).sort()).toEqual(["k1", "k2", "k3"]);
    expect(m.amalList.find(a => a.id === "morning").name).toBe("Morning remembrance");
  });

  it("7: an unreadable save never throws, and a copy of it is kept before it is replaced", () => {
    const mk = v => { const m = new Map([["amal-tracker-v1", v]]); return { m, getItem: k => m.get(k) ?? null, setItem: (k, x) => m.set(k, x), removeItem: k => m.delete(k), get length() { return m.size; }, key: i => [...m.keys()][i] }; };
    for (const v of ['{"days":', "null", '{"days":null,"profile":{"onboarded":true}}', '{"qada":null,"profile":{"onboarded":true},"days":{}}', "[]", '{"settings":null}']) {
      const st = mk(v);
      const r = store.load(st);
      expect(typeof r.days).toBe("object");
    }
    const st = mk('{"days":');
    store.load(st, new Date(T0));
    expect(st.m.get(store.BROKEN_PREFIX + T0)).toBe('{"days":');
  });

  it("8: the same tasbīḥ unit counted on two phones the same day: the later phone's count wins (by design)", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    A.days[K] = { prayers: {}, amal: {}, note: "", tb: { "fatimah.subhan": 33 }, tbu: 2000, u: 2000 };
    B.days[K] = { prayers: {}, amal: {}, note: "", tb: { "fatimah.subhan": 20 }, tbu: 3000, u: 3000 };
    expect(sync(A, B, cloud).days[K].tb["fatimah.subhan"]).toBe(20);
  });

  it("8b: the day's tasbīḥ amounts (day.tba) go with the later tbu", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    A.days[K] = { prayers: { Fajr: "ontime" }, amal: {}, note: "", tb: { tahlil: 5 }, tbu: 4000, tba: { tahlil: 1000 }, u: 4000 };
    B.days[K] = { prayers: {}, amal: {}, note: "", tb: { tahlil: 2 }, tbu: 3000, tba: { tahlil: 100 }, u: 5000 };
    const d = sync(B, A, cloud).days[K];
    expect(d.tba).toEqual({ tahlil: 1000 });
    expect(d.tb.tahlil).toBe(5);
  });

  it("9: excused mode started on A, an unrelated setting on B: both stay", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    A.excusedMode = { since: K }; A.updatedAt = 2000;
    B.settings.leadMin = 10; B.updatedAt = 3000;
    for (const m of [sync(A, B, cloud), sync(B, A, cloud)]) {
      expect(m.excusedMode).toEqual({ since: K });
      expect(m.settings.leadMin).toBe(10);
    }
  });

  it("10: a note and a deed on A, Zuhr on B, the same day: all stay", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    at(T0 + 3600e3, now => { store.setPrayer(A, K, "Fajr", "ontime", now); store.setPrayer(B, K, "Fajr", "ontime", now); });
    at(T0 + 2 * 3600e3, now => { store.setAmal(A, K, "quran", true, "", now); store.setNote(A, K, "long reflection", +now); commit(A, +now); });
    at(T0 + 8 * 3600e3, now => { store.setPrayer(B, K, "Dhuhr", "ontime", now); commit(B, +now); });
    for (const m of [sync(A, B, cloud), sync(B, A, cloud)]) {
      const d = m.days[K];
      expect(d.note).toBe("long reflection");
      expect(d.amal.quran?.done).toBe(true);
      expect(d.prayers).toEqual({ Fajr: "ontime", Dhuhr: "ontime" });
    }
  });
});

describe("day fields: clears, older app versions, the merged day", () => {
  it("a prayer cleared on one phone stays cleared (a tombstone), unless it was logged again later", () => {
    const A = cloudCopy(), B = clone(A);
    at(T0 + 3600e3, now => { store.setPrayer(A, K, "Asr", "ontime", now); });
    const Bday = clone(A.days[K]);
    at(T0 + 2 * 3600e3, now => store.setPrayer(A, K, "Asr", null, now));
    expect(A.days[K].at.Asr).toBeLessThan(0);
    expect(store.mergeDay(A.days[K], Bday).prayers.Asr).toBeUndefined();
    at(T0 + 3 * 3600e3, now => { B.days[K] = clone(Bday); store.setPrayer(B, K, "Asr", "congregation", now); });
    expect(store.mergeDay(A.days[K], B.days[K]).prayers.Asr).toBe("congregation");
  });

  it("a deed or sunnah chip unticked on one phone isn't brought back by the other's older copy", () => {
    const S = cloudCopy();
    at(T0 + 3600e3, now => { store.setPrayer(S, K, "Fajr", "ontime", now); store.setAmal(S, K, "sadaqah", true, "", now); store.setSunnah(S, K, "fajr-b2", true, now); });
    const other = clone(S.days[K]);
    at(T0 + 2 * 3600e3, now => { store.setAmal(S, K, "sadaqah", false, "", now); store.setSunnah(S, K, "fajr-b2", false, now); });
    const d = store.mergeDay(other, S.days[K]);
    expect(d.amal.sadaqah).toBeUndefined();
    expect(d.sunnah?.["fajr-b2"]).toBeFalsy();
  });

  it("days no version stamped merge whole by day.u, as before (older app versions)", () => {
    const a = { prayers: { Fajr: "ontime" }, amal: { quran: { done: true, detail: "" } }, note: "x", u: 2000 };
    const b = { prayers: { Fajr: "ontime", Dhuhr: "ontime" }, amal: {}, note: "", u: 3000 };
    const d = store.mergeDay(a, b);
    expect(d.prayers).toEqual({ Fajr: "ontime", Dhuhr: "ontime" });
    expect(d.note).toBe("");
  });

  it("a field an older version changed after its stamp counts as changed at that copy's u", () => {
    const S = cloudCopy();
    at(T0 + 3600e3, now => { store.setSunnah(S, K, "fajr-b2", true, now); store.setAmal(S, K, "quran", true, "Juz 1", now); });
    at(T0 + 2 * 3600e3, now => store.setSunnah(S, K, "fajr-b2", false, now)); // unticked here: a tombstone
    const mine = clone(S.days[K]);
    // an older version (on another phone, from the same copy) ticks the chip again and changes the deed's detail later
    const old = clone(S.days[K]); old.sunnah = { "fajr-b2": true }; old.amal.quran = { done: true, detail: "Juz 2" }; old.u = T0 + 3 * 3600e3;
    const d = store.mergeDay(mine, old);
    expect(d.sunnah["fajr-b2"]).toBeTruthy();
    expect(d.amal.quran.detail).toBe("Juz 2");
    expect(store.mergeDay(old, mine)).toEqual(d);
  });

  it("an untick made on an older version (no tombstone) may come back once: never a lost tick", () => {
    const S = cloudCopy();
    at(T0 + 3600e3, now => store.setSunnah(S, K, "fajr-b2", true, now));
    const old = clone(S.days[K]); delete old.sunnah["fajr-b2"]; old.u = T0 + 2 * 3600e3;
    expect(store.mergeDay(S.days[K], old).sunnah["fajr-b2"]).toBeTruthy();
  });

  it("a merged day that differs from both copies is stamped later than both (older versions take it)", () => {
    const cloud = cloudCopy(), A = clone(cloud), B = clone(cloud);
    at(T0 + 3600e3, now => store.setPrayer(A, K, "Fajr", "ontime", now));
    at(T0 + 2 * 3600e3, now => store.setPrayer(B, K, "Dhuhr", "ontime", now));
    const d = store.mergeDay(A.days[K], B.days[K]);
    expect(d.u).toBeGreaterThan(Math.max(A.days[K].u, B.days[K].u));
    expect(store.mergeDay(d, B.days[K])).toEqual(d); // merging again changes nothing (no bouncing)
  });

  it("an Undo (restoreDay) isn't undone by the cloud's copy that still has the tick", () => {
    const S = cloudCopy();
    at(T0 + 3600e3, now => store.setPrayer(S, K, "Fajr", "ontime", now));
    const before = clone(S.days[K]);
    at(T0 + 2 * 3600e3, now => store.setAmal(S, K, "quran", true, "", now));
    const cloudDay = clone(S.days[K]); // synced with the tick
    at(T0 + 2 * 3600e3 + 5000, () => store.restoreDay(S, K, before));
    const d = store.mergeDay(S.days[K], cloudDay);
    expect(d.amal.quran).toBeUndefined();
    expect(d.prayers.Fajr).toBe("ontime");
  });
});

describe("one phone, clock a day ahead and then put right (probe-clock)", () => {
  it("later edits still win over the ones made under the wrong clock", () => {
    let S = store.defaultState(new Date(T0)); S.profile.onboarded = true; S.qada.Fajr = 100;
    S.settings.leadMin = 20; commit(S, T0 + 86400e3); // clock a day ahead
    let cloud = clone(S);
    at(T0 + 60e3, now => { for (let i = 0; i < 3; i++) store.madeUpPrayer(S, "Fajr", now); commit(S, +now); }); // clock right again
    expect(S.updatedAt).toBeGreaterThan(cloud.updatedAt);
    expect(store.mergeStates(S, cloud, { base: store.syncBase(cloud) }).qada.Fajr).toBe(97);
    at(T0 + 86400e3, now => { store.setPrayer(S, "2027-01-10", "Fajr", "missed", now); commit(S, +now); });
    cloud = clone(S);
    at(T0 + 120e3, now => { store.setPrayer(S, "2027-01-10", "Fajr", "madeup", now); commit(S, +now); });
    const m = store.mergeStates(S, cloud, { base: store.syncBase(cloud) });
    expect(m.days["2027-01-10"].prayers.Fajr).toBe("madeup");
    expect(m.qada.Fajr).toBe(97);
  });

  it("nextStamp never goes back", () => {
    expect(store.nextStamp(5000, 1000)).toBe(5001);
    expect(store.nextStamp(-5000, 1000)).toBe(5001);
    expect(store.nextStamp(1000, 5000)).toBe(5000);
  });
});

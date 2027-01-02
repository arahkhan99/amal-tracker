// Saving on this phone (sync review of 1 Jan 2027, findings 7, 8 and 14): a refused save is reported (app.js shows a
// warning), fast tasbīḥ taps save at most every 500 ms (flushed on hide), an unreadable save is kept aside before it is
// replaced, and widget logs are only remembered as merged once the state holding them is saved.
import { describe, it, expect, vi, afterEach } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { mergePendingLogs, loadSeen } from "../src/pending.js";

const mem = ({ full = false } = {}) => {
  const m = new Map(), o = { m, full, writes: 0 };
  o.getItem = k => m.get(k) ?? null;
  o.setItem = (k, v) => { if (o.full && k === "amal-tracker-v1") throw Object.assign(new Error("quota"), { name: "QuotaExceededError" }); o.writes++; m.set(k, String(v)); };
  o.removeItem = k => m.delete(k);
  Object.defineProperty(o, "length", { get: () => m.size });
  o.key = i => [...m.keys()][i] ?? null;
  return o;
};
afterEach(() => { vi.useRealTimers(); store.saveStatus.listener = null; });

describe("a save the phone refuses", () => {
  it("is reported (false, saveStatus, the listener), and the next save that works clears it", () => {
    const st = mem({ full: true }), seen = [];
    store.saveStatus.listener = ok => seen.push(ok);
    const S = store.defaultState();
    expect(store.save(S, st)).toBe(false);
    expect(store.saveStatus.failed).toBeGreaterThan(0);
    expect(store.saveStatus.error).toBe("QuotaExceededError");
    st.full = false;
    expect(store.save(S, st)).toBe(true);
    expect(store.saveStatus.failed).toBe(0);
    expect(seen).toEqual([false, true]);
  });

  it("an unreadable save is kept as zad-broken-<time> (one copy) before the fresh state replaces it", () => {
    const st = mem();
    st.setItem("amal-tracker-v1", "{\"days\":{\"2026-");
    st.setItem(store.BROKEN_PREFIX + "1", "older");
    const S = store.load(st, new Date(5000));
    expect(S.profile.onboarded).toBe(false);
    expect(st.getItem(store.BROKEN_PREFIX + "5000")).toBe("{\"days\":{\"2026-");
    expect(st.getItem(store.BROKEN_PREFIX + "1")).toBeNull();
  });
});

describe("saveSoon: fast taps", () => {
  it("many taps in a row write once, at most every 500 ms; flushSave writes at once; a full save covers it", () => {
    vi.useFakeTimers();
    const st = mem(), S = store.defaultState();
    for (let i = 0; i < 40; i++) { S.n = i; store.saveSoon(S, st); }
    expect(st.writes).toBe(0);
    vi.advanceTimersByTime(store.SAVE_EVERY);
    expect(st.writes).toBe(1);
    expect(JSON.parse(st.getItem("amal-tracker-v1")).n).toBe(39);
    S.n = 40; store.saveSoon(S, st);
    expect(store.flushSave()).toBe(true); // the app going to the background
    expect(st.writes).toBe(2);
    expect(JSON.parse(st.getItem("amal-tracker-v1")).n).toBe(40);
    expect(store.flushSave()).toBe(false);
    S.n = 41; store.saveSoon(S, st); store.save(S, st);
    vi.advanceTimersByTime(store.SAVE_EVERY * 2);
    expect(st.writes).toBe(3); // the pending one was covered by the full save
  });
});

describe("widget logs are remembered as merged only once they are saved (finding 14)", () => {
  const DAY = new Date(2026, 10, 5), KEY = "2026-11-05";
  const fresh = () => { const S = store.defaultState(DAY); S.createdKey = "2026-11-01"; S.profile.onboarded = true; S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" }; return S; };
  const plugin = logs => { const p = { logs: logs.slice(), cleared: [], getPending: async () => ({ logs: p.logs }), clearPending: async ({ ids }) => { p.cleared.push(...ids); p.logs = p.logs.filter(e => !ids.includes(e.id)); } }; return p; };

  it("a full storage: not saved as merged, the queue is kept; the next app start merges them again", async () => {
    const S = fresh(), st = mem({ full: true });
    const at = +timesFor(DAY, S.settings).Asr + 60000;
    const pl = plugin([{ id: "w1", date: KEY, prayer: "Asr", status: "ontime", at, src: "widget" }]);
    const commit = () => store.save(S, st); // the app's commit saves the state
    await mergePendingLogs(S, { plugin: pl, commit, refresh: async () => {}, storage: st, now: new Date(at + 1000) });
    expect(S.days[KEY].prayers.Asr).toBe("ontime"); // in memory
    expect(loadSeen(st)).toEqual([]); // not remembered as merged
    expect(pl.cleared).toEqual([]); // and still in the queue
    // the app restarts with the state it could save (without the log): the log is merged again
    const st2 = mem(); for (const [k, v] of st.m) st2.m.set(k, v); // the same storage, a new app session
    const S2 = fresh();
    await mergePendingLogs(S2, { plugin: pl, commit: () => store.save(S2, st2), refresh: async () => {}, storage: st2, now: new Date(at + 2000) });
    expect(S2.days[KEY].prayers.Asr).toBe("ontime");
    expect(pl.cleared).toEqual(["w1"]);
    expect(loadSeen(st2).map(r => r.id)).toEqual(["w1"]);
    // and within the first session, a second merge never applies it twice
    const S3 = fresh(), p3 = plugin(pl.logs.concat([{ id: "w1", date: KEY, prayer: "Asr", status: "ontime", at, src: "widget" }]));
    const r3 = await mergePendingLogs(S3, { plugin: p3, commit: () => {}, refresh: async () => {}, storage: st2, now: new Date(at + 3000) });
    expect(r3.applied).toEqual([]);
  });
});

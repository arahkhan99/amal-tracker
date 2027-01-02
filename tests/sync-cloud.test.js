// The sync review of 1 Jan 2027 through the real sync (src/cloud.js) with an in-memory Firestore that keeps the server's
// own clock (savedAt) and can be offline: the first sign-in on a set-up phone (finding 1), two phones (2), a phone clock
// a day ahead (3), server reads only (5), quiet reader progress (10), the Hijri committee reads (11).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as store from "../src/store.js";

const h = vi.hoisted(() => ({
  S: null, docs: new Map(), reads: 0, writes: 0, log: [], storage: new Map(), commitHooks: [], listeners: {},
  offline: false, offset: 0, queries: [],
}));
const realNow = Date.now.bind(Date);

vi.mock("../src/app.js", () => ({
  get S() { return h.S; },
  A: {},
  onCommit(f) { h.commitHooks.push(f); }, render() {},
  applyState(next) { for (const k of Object.keys(h.S)) delete h.S[k]; Object.assign(h.S, next); },
  commit() { h.S.updatedAt = store.nextStamp(h.S.updatedAt); for (const f of h.commitHooks) f(); },
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false }));
vi.mock("../src/firebase-config.js", () => ({ firebaseConfig: { apiKey: "test" } }));
vi.mock("firebase/app", () => ({ initializeApp: () => ({}) }));
vi.mock("firebase/auth", () => ({
  indexedDBLocalPersistence: {}, browserLocalPersistence: {}, browserPopupRedirectResolver: {},
  initializeAuth: () => ({ currentUser: null }), onAuthStateChanged() {}, async signOut() {},
}));
vi.mock("firebase/firestore", () => {
  const ref = (...parts) => ({ path: parts.slice(1).join("/") });
  const stamp = () => { const t = realNow(); return { toMillis: () => t }; }; // the server's clock, not the phone's
  const write = (path, v, o) => {
    h.writes++; h.log.push("set " + path);
    const prev = o?.merge ? h.docs.get(path) || {} : {};
    const out = { ...prev };
    for (const [k, x] of Object.entries(v)) out[k] = x?.__inc ? (typeof prev[k] === "number" ? prev[k] : 0) + x.__inc : x?.__ts ? stamp() : x;
    h.docs.set(path, out);
  };
  const server = () => { if (h.offline) throw Object.assign(new Error("unavailable"), { code: "unavailable" }); };
  const list = c => [...h.docs.keys()].filter(p => p.startsWith(c.path + "/") && !p.slice(c.path.length + 1).includes("/")).sort()
    .map(p => { const v = h.docs.get(p); return { id: p.split("/").pop(), ref: { path: p }, data: () => v }; });
  const one = r => { const v = h.docs.get(r.path); return { exists: () => v !== undefined, data: () => v }; };
  const many = c => {
    let docs = list(c);
    if (c.from) docs = docs.filter(d => d.id >= c.from);
    if (c.desc) docs = docs.reverse();
    if (c.lim) docs = docs.slice(0, c.lim);
    return { docs, forEach: f => docs.forEach(f) };
  };
  return {
    initializeFirestore: () => ({}), doc: ref, collection: ref,
    documentId: () => "__id__", orderBy: (f, dir) => ({ orderBy: f, dir }), limit: n => ({ limit: n }), where: (f, op, v) => ({ where: [f, op, v] }),
    query: (c, ...parts) => { const q = { ...c }; for (const p of parts) { if (p.dir === "desc") q.desc = true; if (p.limit) q.lim = p.limit; if (p.where) q.from = p.where[2]; } h.queries.push(q); return q; },
    // the cache answers (offline: empty); sync must never take that for the cloud's copy
    async getDoc(r) { h.reads++; return h.offline ? { exists: () => false, data: () => undefined } : one(r); },
    async getDocs(c) { h.reads++; return h.offline ? { docs: [], forEach() {} } : many(c); },
    async getDocFromServer(r) { server(); h.reads++; return one(r); },
    async getDocsFromServer(c) { server(); const r = many(c); h.reads += Math.max(1, r.docs.length); return r; },
    async setDoc(r, v, o) { write(r.path, v, o); },
    async deleteDoc(r) { h.docs.delete(r.path); },
    serverTimestamp: () => ({ __ts: true }), increment: by => ({ __inc: by }),
    writeBatch: () => {
      const ops = [];
      return {
        set(r, v, o) { ops.push([r.path, v, o]); }, delete(r) { ops.push([r.path, null]); },
        async commit() { server(); for (const op of ops) if (op[1]) write(...op); else h.docs.delete(op[0]); },
      };
    },
  };
});

globalThis.window = { addEventListener(t, f) { h.listeners[t] = f; } };
globalThis.document = { addEventListener(t, f) { (h.listeners["doc:" + t] ||= []).push(f); }, hidden: false };
globalThis.localStorage = { getItem: k => h.storage.get(k) ?? null, setItem: (k, v) => h.storage.set(k, String(v)), removeItem: k => h.storage.delete(k) };
Object.defineProperty(globalThis, "navigator", { value: { onLine: true }, configurable: true, writable: true });

/** A phone: its own copy of cloud.js, its state, its storage and its clock (offset from the real time, in ms). */
async function phone(uid = "u1", { S = null, offset = 0 } = {}) {
  vi.resetModules();
  const storage = new Map();
  h.storage = storage;
  const mod = await import("../src/cloud.js");
  const st = S || store.defaultState();
  st.profile.onboarded = true;
  st.profile.consent = { version: mod.TERMS_VERSION, at: "2026-12-01T00:00:00.000Z" };
  st.profile.dataConsent = { version: mod.DATA_CONSENT_VERSION, at: "2026-12-01T00:00:00.000Z", scope: store.DATA_CONSENT_SCOPE };
  const p = { mod, S: st, storage, uid, offset };
  p.use = () => { h.S = p.S; h.storage = p.storage; h.offset = p.offset; p.mod.cloud.user = { uid: p.uid, email: "" }; return p; };
  p.sync = async opts => { p.use(); const r0 = h.reads, w0 = h.writes; await p.mod.sync(opts); return { reads: h.reads - r0, writes: h.writes - w0 }; };
  /** A log through the store, at this phone's clock. */
  p.do = fn => { p.use(); fn(p.S, new Date(Date.now())); p.S.updatedAt = store.nextStamp(p.S.updatedAt); };
  return p;
}
const cloudState = uid => JSON.parse(h.docs.get(`users/${uid}`).state);
const cloudDays = uid => Object.assign({}, ...[...h.docs.keys()].filter(k => k.startsWith(`users/${uid}/years/`)).map(k => JSON.parse(h.docs.get(k).days)));
const K = "2026-12-28";

let nowSpy;
beforeEach(() => {
  h.docs = new Map(); h.reads = 0; h.writes = 0; h.log = []; h.commitHooks.length = 0; h.offline = false; h.offset = 0; h.queries = [];
  h.listeners = {};
  nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + h.offset);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the first sign-in of an account on a phone that is already set up (finding 1)", () => {
  /** The account's backup, made by another phone: 1,200 Fajr to make up, a goal of 30, an own deed, a year of days. */
  async function backup() {
    const old = await phone();
    old.S.qada.Fajr = 1200; old.S.qada.goal = 30; old.S.settings.madhhab = "shafii";
    old.S.amalList.push({ id: "cX", name: "My deed", hint: "", detail: "none" });
    for (let d = 1; d <= 20; d++) old.do((S, now) => store.setPrayer(S, `2026-12-${String(d).padStart(2, "0")}`, "Fajr", "ontime", now));
    await old.sync();
    return old;
  }

  it("a phone just set up (no make-ups) signing in keeps the backup's make-ups, settings and deeds; its own days join", async () => {
    await backup();
    const fresh = await phone();
    fresh.do((S, now) => store.setPrayer(S, K, "Asr", "ontime", now));
    await fresh.sync();
    expect(fresh.mod.cloud.choice).toBeNull();
    expect(fresh.S.qada.Fajr).toBe(1200);
    expect(fresh.S.qada.goal).toBe(30);
    expect(fresh.S.settings.madhhab).toBe("shafii");
    expect(fresh.S.amalList.some(a => a.id === "cX")).toBe(true);
    expect(fresh.S.days[K].prayers.Asr).toBe("ontime");
    expect(Object.keys(fresh.S.days)).toHaveLength(21);
    expect(cloudState("u1").qada.Fajr).toBe(1200);
    expect(cloudDays("u1")[K].prayers.Asr).toBe("ontime");
  });

  it("both have make-ups and they differ: asked once, nothing written first; Keep this phone's / Use the backup", async () => {
    await backup();
    for (const [pick, want] of [["local", 7], ["remote", 1200]]) {
      const w0 = h.writes;
      const p = await phone();
      p.S.qada.Fajr = 7;
      const r = await p.sync();
      expect(r.writes).toBe(0);
      expect(p.mod.cloud.choice).toMatchObject({ kind: "first", here: 7, backup: 1200 });
      expect(h.writes).toBe(w0);
      p.use(); await p.mod.answerChoice(pick);
      expect(p.mod.cloud.choice).toBeNull();
      expect(p.S.qada.Fajr).toBe(want);
      expect(cloudState("u1").qada.Fajr).toBe(want);
      expect(Object.keys(p.S.days)).toHaveLength(20); // the days join either way
      expect((await p.sync()).writes).toBe(0); // and it is not asked again
      expect(p.mod.cloud.choice).toBeNull();
      // put the backup back for the next round
      const s = cloudState("u1"); s.qada.Fajr = 1200; h.docs.set("users/u1", { ...h.docs.get("users/u1"), state: JSON.stringify(s) });
    }
  });

  it("Start fresh from this account (another account's data on this phone): the account's backup replaces it", async () => {
    await backup();
    const shared = await phone("u9");
    shared.do((S, now) => store.setPrayer(S, K, "Isha", "missed", now)); // u9's day
    await shared.sync();
    shared.use(); await shared.mod.signOut();
    shared.uid = "u1";
    await shared.sync();
    expect(shared.mod.cloud.choice).toMatchObject({ kind: "switch", hasBackup: true });
    shared.use(); await shared.mod.answerChoice("fresh");
    expect(shared.S.days[K]).toBeUndefined(); // u9's day didn't go into u1
    expect(cloudDays("u1")[K]).toBeUndefined();
    expect(shared.S.qada.Fajr).toBe(1200);
    expect(store.needsConsent(shared.S.profile, shared.mod.TERMS_VERSION)).toBe(false); // the consent just given stays
  });
});

describe("two phones of one account, through the cloud (finding 2)", () => {
  it("the same day, a prayer on each phone, make-ups on one and a setting on the other: everything stays, on both and in the cloud", async () => {
    const a = await phone(), b = await phone();
    a.S.qada.Fajr = 100; await a.sync(); await b.sync();
    a.do((S, now) => store.setPrayer(S, K, "Fajr", "ontime", now));
    a.do((S, now) => { for (let i = 0; i < 10; i++) store.madeUpPrayer(S, "Fajr", now); });
    b.do((S, now) => store.setPrayer(S, K, "Dhuhr", "congregation", now));
    b.do(S => { S.settings.evening = false; });
    await a.sync(); await b.sync(); await a.sync();
    for (const p of [a, b]) {
      expect(p.S.days[K].prayers).toEqual({ Fajr: "ontime", Dhuhr: "congregation" });
      expect(p.S.qada.Fajr).toBe(90);
      expect(p.S.settings.evening).toBe(false);
    }
    expect(cloudDays("u1")[K].prayers).toEqual({ Fajr: "ontime", Dhuhr: "congregation" });
    expect(cloudState("u1").qada.Fajr).toBe(90);
    expect((await a.sync()).writes).toBe(0);
    expect((await b.sync()).writes).toBe(0);
  });

  it("a prayer marked missed on both phones counts once; unticking a deed on one isn't undone by the other", async () => {
    const a = await phone(), b = await phone();
    a.do((S, now) => store.setAmal(S, K, "quran", true, "", now));
    await a.sync(); await b.sync();
    a.do((S, now) => store.setPrayer(S, K, "Fajr", "missed", now));
    b.do((S, now) => store.setPrayer(S, K, "Fajr", "missed", now));
    b.do((S, now) => store.setAmal(S, K, "quran", false, "", now));
    await a.sync(); await b.sync(); await a.sync();
    for (const p of [a, b]) {
      expect(p.S.qada.Fajr).toBe(1);
      expect(p.S.days[K].amal.quran).toBeUndefined();
    }
  });
});

describe("a phone whose clock is a day ahead (finding 3)", () => {
  it("its old edit doesn't beat a later real one: on the other phone, on itself, and in the cloud", async () => {
    const a = await phone("u1", { offset: 86400e3 }), b = await phone("u1", { offset: 5000 });
    await a.sync(); await b.sync();
    a.do((S, now) => store.setPrayer(S, K, "Fajr", "missed", now)); // stamped a day ahead
    await a.sync(); // its sync measures the clock (the head read back after its write)
    expect(a.mod.clockAhead()).toBeGreaterThan(23 * 3600e3);
    b.do((S, now) => store.setPrayer(S, K, "Fajr", "madeup", now)); // the real correction, later
    await b.sync();
    expect(b.S.days[K].prayers.Fajr).toBe("madeup");
    await a.sync(); await b.sync();
    for (const p of [a, b]) { expect(p.S.days[K].prayers.Fajr).toBe("madeup"); expect(p.S.qada.Fajr).toBe(0); }
    expect(cloudDays("u1")[K].prayers.Fajr).toBe("madeup");
  });

  it("once its clock is put right, a stamp left in the future is brought back to now before the merge", async () => {
    const a = await phone("u1", { offset: 86400e3 });
    a.do((S, now) => store.setPrayer(S, K, "Fajr", "ontime", now));
    await a.sync();
    a.offset = 0;
    await a.sync();
    expect(Math.abs(a.S.days[K].at.Fajr)).toBeLessThanOrEqual(Date.now() + 1000);
    expect(a.S.updatedAt).toBeLessThanOrEqual(Date.now() + 1000);
  });
});

describe("server reads only (finding 5)", () => {
  it("offline, the empty cache never passes for the cloud's copy: nothing is written, nothing signs out", async () => {
    const a = await phone();
    a.do((S, now) => store.setPrayer(S, K, "Fajr", "ontime", now));
    await a.sync();
    const before = JSON.stringify([...h.docs.entries()]);
    h.offline = true;
    a.do((S, now) => store.setPrayer(S, K, "Dhuhr", "ontime", now));
    await a.sync();
    expect(a.mod.cloud.user).not.toBeNull();
    expect(a.mod.cloud.error).toBeTruthy();
    expect(JSON.stringify([...h.docs.entries()])).toBe(before);
    h.offline = false;
    await a.sync();
    expect(cloudDays("u1")[K].prayers).toEqual({ Fajr: "ontime", Dhuhr: "ontime" });
  });
});

describe("reader progress syncs quietly (finding 10)", () => {
  it("a quiet change plans the sync no sooner than 5 min after the last one; hiding the app sends it at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const a = await phone();
    a.use(); await a.mod.initCloud().catch(() => {});
    await a.sync();
    a.use();
    for (const f of h.commitHooks) f({ quiet: true });
    expect(a.mod._syncState().due - Date.now()).toBeGreaterThan(4 * 60e3);
    for (const f of h.commitHooks) f(); // a real log: 3 s
    expect(a.mod._syncState().due - Date.now()).toBeLessThanOrEqual(3000);
    await vi.advanceTimersByTimeAsync(3500);
    for (const f of h.commitHooks) f({ quiet: true });
    globalThis.document.hidden = true;
    for (const f of h.listeners["doc:visibilitychange"] || []) f();
    globalThis.document.hidden = false;
    expect(a.mod._syncState().due - Date.now()).toBeLessThanOrEqual(0);
  });
});

describe("the Hijri committee (finding 11)", () => {
  it("reads only its recent months, keeps older ones cached, and refreshes at most every 12 h", async () => {
    const a = await phone();
    a.use();
    const { storeCommittee, committeeData } = await import("../src/hijri-committees.js"); // the instance cloud.js uses
    const { setHijriSource } = await import("../src/hijri.js");
    h.docs.set("hijriCommittees/chc", { name: "CHC", editors: [] });
    for (const m of ["1447-09", "1447-10", "1448-04", "1448-05", "1448-06", "1448-07"]) h.docs.set(`hijriCommittees/chc/months/${m}`, { startDate: "2026-10-12", note: "" });
    storeCommittee("chc", [{ id: "1447-09", startDate: "2026-02-18" }], () => ({ y: 1, m: 1, d: 1 }), 1);
    // 1 Nov 2026 is 21 Jumādā I 1448 (calculated): from last month on (an ascending id range: no index needed)
    expect(await a.mod.refreshHijriCommittee("chc", +new Date(2026, 10, 1))).toBe(true);
    expect(h.queries.at(-1)).toMatchObject({ from: "1448-04", lim: a.mod.HIJRI_MONTHS });
    expect(h.queries.at(-1).desc).toBeUndefined();
    expect(Object.keys(committeeData("chc").months).sort()).toEqual(["1447-09", "1448-04", "1448-05", "1448-06"]);
    setHijriSource(() => ({ method: "committee", committee: "chc" }));
    const q = h.queries.length;
    await a.mod.refreshHijri(Date.now() + 3600e3); // an hour later: not again
    expect(h.queries.length).toBe(q);
  });
});

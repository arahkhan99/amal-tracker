// Cloud sync cost and safety (src/cloud.js, Dec 2026): the cheap change check (rev + n on the main document), the
// once-a-day full read, backoff after errors, jitter for background syncs, the size guard and split year documents.
// Firestore is an in-memory fake that counts billed reads and writes; nothing here touches a real project.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as store from "../src/store.js";

const h = vi.hoisted(() => ({
  S: null, docs: new Map(), reads: 0, writes: 0, log: [], storage: new Map(), commitHooks: [], listeners: {},
  failGets: 0, beforeCommit: null, beforeGetDoc: null, afterGetDocs: null, batches: [],
}));

vi.mock("../src/app.js", () => ({
  get S() { return h.S; },
  A: {},
  onCommit(f) { h.commitHooks.push(f); }, render() {},
  applyState(next) { for (const k of Object.keys(h.S)) delete h.S[k]; Object.assign(h.S, next); },
  commit() { h.S.updatedAt = Date.now(); for (const f of h.commitHooks) f(); },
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
  const fail = () => { if (h.failGets > 0) { h.failGets--; throw new Error("unavailable"); } };
  const write = (path, v, o) => {
    h.writes++; h.log.push("set " + path);
    const prev = o?.merge ? h.docs.get(path) || {} : {};
    const out = { ...prev, ...v };
    for (const [k, x] of Object.entries(v)) if (x?.__inc) out[k] = (typeof prev[k] === "number" ? prev[k] : 0) + x.__inc;
    h.docs.set(path, out);
  };
  // cloud.js reads from the server only (getDocFromServer / getDocsFromServer): the same fake
  const serverReads = { async getDocFromServer(r) { return this.getDoc(r); }, async getDocsFromServer(c) { return this.getDocs(c); } };
  return {
    ...serverReads,
    initializeFirestore: () => ({}), doc: ref, collection: ref,
    async getDoc(r) { fail(); await h.beforeGetDoc?.(); h.reads++; const v = h.docs.get(r.path); await h.afterGetDoc?.(); return { exists: () => v !== undefined, data: () => v }; },
    async getDocs(c) {
      fail();
      // in document-id order, as Firestore returns them: 2026, 2026-01 ... 2026-12, 2026-2
      const docs = [...h.docs.keys()].filter(p => p.startsWith(c.path + "/") && !p.slice(c.path.length + 1).includes("/")).sort()
        .map(p => { const v = h.docs.get(p); return { id: p.split("/").pop(), ref: { path: p }, data: () => v }; });
      h.reads += Math.max(1, docs.length); // a query is billed one read per document, and one when it finds none
      await h.afterGetDocs?.();
      return { docs, forEach: f => docs.forEach(f) };
    },
    async setDoc(r, v, o) { write(r.path, v, o); },
    serverTimestamp: () => "ts", increment: by => ({ __inc: by }),
    writeBatch: () => {
      const ops = [];
      return {
        set(r, v, o) { ops.push([r.path, v, o]); }, delete(r) { ops.push([r.path, null]); },
        async commit() {
          h.batches.push(ops.map(o => (o[1] ? "" : "delete ") + o[0]));
          await h.beforeCommit?.();
          if (h.failCommits > 0) { h.failCommits--; throw new Error("unavailable"); }
          for (const op of ops) if (op[1]) write(...op); else { h.log.push("delete " + op[0]); h.docs.delete(op[0]); }
        },
      };
    },
  };
});

globalThis.window = { addEventListener(t, f) { h.listeners[t] = f; } };
globalThis.document = { addEventListener(t, f) { h.listeners[t] = f; }, hidden: false };
globalThis.localStorage = { getItem: k => h.storage.get(k) ?? null, setItem: (k, v) => h.storage.set(k, String(v)), removeItem: k => h.storage.delete(k) };
const net = { onLine: true };
Object.defineProperty(globalThis, "navigator", { value: net, configurable: true, writable: true });

/** A phone: its own copy of cloud.js (module state), its state and its localStorage. */
async function phone(uid = "u1", { S = null, storage = new Map() } = {}) {
  vi.resetModules();
  h.storage = storage;
  const mod = await import("../src/cloud.js");
  const st = S || store.defaultState();
  st.profile.onboarded = true;
  st.profile.consent = { version: mod.TERMS_VERSION, at: "2026-12-01T00:00:00.000Z" };
  st.profile.dataConsent = { version: mod.DATA_CONSENT_VERSION, at: "2026-12-01T00:00:00.000Z", scope: store.DATA_CONSENT_SCOPE };
  const p = { mod, S: st, storage, uid };
  p.use = () => { h.S = p.S; h.storage = p.storage; p.mod.cloud.user = { uid: p.uid, email: "" }; return p; };
  p.sync = async opts => { p.use(); const r0 = h.reads, w0 = h.writes; await p.mod.sync(opts); return { reads: h.reads - r0, writes: h.writes - w0 }; };
  p.log = (key, status = "ontime", prayer = "Fajr") => { p.use(); const d = (p.S.days[key] ||= { prayers: {}, amal: {}, note: "" }); d.prayers[prayer] = status; d.u = Date.now(); p.S.updatedAt = Date.now(); };
  return p;
}
/** The cloud copy as a phone would restore it. */
const cloudDays = uid => Object.assign({}, ...[...h.docs.keys()].filter(k => k.startsWith(`users/${uid}/years/`)).map(k => JSON.parse(h.docs.get(k).days)));

beforeEach(() => {
  h.docs = new Map(); h.reads = 0; h.writes = 0; h.log = []; h.commitHooks.length = 0; h.failGets = 0; h.batches = [];
  h.beforeCommit = h.beforeGetDoc = h.afterGetDoc = h.afterGetDocs = null; h.failCommits = 0;
  net.onLine = true;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("cheap change check: reads per sync", () => {
  it("first sync reads everything; then a sync with nothing new costs one read and no write", async () => {
    const a = await phone();
    a.log("2025-12-30"); a.log("2026-12-20");
    // the change-check head and the main document (neither there yet: nothing more to read); main + head + 2 years;
    // then the head once more, read back after the first write of the app session (this phone's clock against the server's)
    expect(await a.sync()).toEqual({ reads: 3, writes: 4 });
    expect(h.docs.get("users/u1/meta/head")).toMatchObject({ rev: h.docs.get("users/u1").rev, n: 1 });
    expect(h.docs.get("users/u1").n).toBe(1);
    expect(typeof h.docs.get("users/u1").rev).toBe("string");
    expect(await a.sync()).toEqual({ reads: 1, writes: 0 });
    expect(await a.sync()).toEqual({ reads: 1, writes: 0 });
  });

  it("a change on this phone: one read, the changed year plus the main document in one batch", async () => {
    const a = await phone();
    a.log("2025-12-30"); a.log("2026-12-20");
    await a.sync();
    a.log("2026-12-21");
    h.log = [];
    expect(await a.sync()).toEqual({ reads: 1, writes: 3 }); // the head only; the year, main and head
    expect(h.log).toEqual(["set users/u1/years/2026", "set users/u1", "set users/u1/meta/head"]);
    expect(h.docs.get("users/u1").n).toBe(2);
  });

  it("an app restart (same storage) with nothing new: one read, no writes (it used to re-upload every document)", async () => {
    const a = await phone();
    a.log("2025-12-30"); a.log("2026-12-20");
    await a.sync();
    const again = await phone("u1", { S: JSON.parse(JSON.stringify(a.S)), storage: a.storage });
    again.use(); await again.mod.initCloud();
    expect(await again.sync()).toEqual({ reads: 1, writes: 0 });
  });

  it("two phones: a change on one is read by the other (main + years), then both are back to one read", async () => {
    const a = await phone(), b = await phone();
    a.log("2026-12-20"); await a.sync();
    await b.sync();
    expect(b.S.days["2026-12-20"].prayers.Fajr).toBe("ontime");
    await a.sync(); await b.sync();
    a.log("2026-12-21", "congregation", "Dhuhr"); await a.sync();
    const r = await b.sync();
    expect(r.reads).toBe(3); // head + main + the one year document
    expect(b.S.days["2026-12-21"].prayers.Dhuhr).toBe("congregation");
    expect((await a.sync()).reads).toBeGreaterThanOrEqual(1);
    expect(await a.sync()).toEqual({ reads: 1, writes: 0 });
    expect(await b.sync()).toEqual({ reads: 1, writes: 0 });
  });

  it("two phones writing at the same moment: n shows each that someone else wrote, and both end with both days", async () => {
    const a = await phone(), b = await phone();
    a.log("2026-12-01"); await a.sync(); await b.sync(); await a.sync();
    a.log("2026-12-10"); b.log("2026-12-11", "missed");
    // b has read the cloud copy; a's write lands before b's
    const n0 = h.docs.get("users/u1").n;
    h.beforeCommit = async () => { h.beforeCommit = null; await a.sync(); b.use(); };
    await b.sync();
    expect(h.docs.get("users/u1").n).toBe(n0 + 2);
    expect(b.mod._syncState().seen.n).toBe(n0 + 1); // what b expects
    // b's year document replaced a's (last write wins, as before), but neither phone trusts its record now:
    // b's own rev is on top yet n is one higher than b expects; a sees b's rev. Both read the years again.
    expect((await b.sync()).reads).toBeGreaterThan(1);
    expect((await a.sync()).reads).toBeGreaterThan(1); // a still has its day and sends it back with b's
    expect(a.S.days["2026-12-11"].prayers.Fajr).toBe("missed");
    expect((await b.sync()).reads).toBeGreaterThan(1);
    expect(b.S.days["2026-12-10"]).toBeTruthy();
    expect(Object.keys(cloudDays("u1")).sort()).toEqual(["2026-12-01", "2026-12-10", "2026-12-11"]);
    expect(await a.sync()).toEqual({ reads: 1, writes: 0 });
    expect(await b.sync()).toEqual({ reads: 1, writes: 0 });
  });

  it("an older app version (no rev or n) replacing the main document is caught by the daily full read, then read every sync", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 20, 8));
    const a = await phone();
    a.log("2026-12-20"); await a.sync();
    // the old app: setDoc without merge, its own year write
    const old = JSON.parse(JSON.stringify(a.S)); old.days["2026-12-22"] = { prayers: { Asr: "ontime" }, amal: {}, note: "", u: Date.now() + 5 };
    const { days, ...rest } = old;
    h.docs.set("users/u1", { state: JSON.stringify(rest), updatedAt: old.updatedAt, savedAt: "ts" });
    h.docs.set("users/u1/years/2026", { days: JSON.stringify(days), savedAt: "ts" });
    // it doesn't touch the head: this phone sees it at its next full read (at least daily), like a year written alone
    expect((await a.sync()).reads).toBe(1);
    vi.setSystemTime(new Date(2026, 11, 21, 8, 1));
    expect((await a.sync()).reads).toBe(4); // head, main (not the head's rev: the head once more), the year
    expect(a.S.days["2026-12-22"].prayers.Asr).toBe("ontime");
    // from then on, for a week, the main document is read every sync (an older version is in use on this account)
    const { days: d2, ...rest2 } = JSON.parse(JSON.stringify(a.S)); rest2.settings.leadMin = 7; rest2.updatedAt = Date.now() + 9;
    h.docs.set("users/u1", { state: JSON.stringify(rest2), updatedAt: rest2.updatedAt, savedAt: "ts" });
    expect((await a.sync()).reads).toBeGreaterThanOrEqual(2);
    expect(a.S.settings.leadMin).toBe(7);
  });

  it("an older version writing a year alone is caught by the daily full read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 20, 8));
    const a = await phone();
    a.log("2026-12-20"); await a.sync();
    const d = cloudDays("u1"); d["2026-12-19"] = { prayers: { Isha: "ontime" }, amal: {}, note: "", u: Date.now() };
    h.docs.set("users/u1/years/2026", { days: JSON.stringify(d) });
    expect((await a.sync()).reads).toBe(1);
    expect(a.S.days["2026-12-19"]).toBeUndefined(); // not seen yet
    vi.setSystemTime(new Date(2026, 11, 21, 8, 1)); // a day later
    expect((await a.sync()).reads).toBe(3); // head, main, the year
    expect(a.S.days["2026-12-19"].prayers.Isha).toBe("ontime");
  });

  it("Sync now in Settings ({ full: true }) always reads every year", async () => {
    const a = await phone();
    a.log("2025-01-01"); a.log("2026-12-20"); await a.sync();
    expect((await a.sync({ full: true })).reads).toBe(4); // head, main, 2 years
  });
});

describe("cheap change check: when this phone can't trust what it knows", () => {
  it("after a restore or reset on this phone (store.markFullSync), the next sync reads the whole cloud copy", async () => {
    const a = await phone();
    a.log("2026-12-01"); a.log("2026-12-02"); await a.sync();
    // restore an older backup file without those days (app.replaceState marks it)
    const backup = store.defaultState(); backup.profile = a.S.profile; backup.updatedAt = Date.now() + 10;
    a.S = backup; store.markFullSync();
    expect(h.storage.get(store.FULL_SYNC_KEY)).toBeTruthy();
    expect((await a.sync()).reads).toBe(3); // head, main, the year
    expect(Object.keys(a.S.days).sort()).toEqual(["2026-12-01", "2026-12-02"]); // the cloud's days come back, as before
    expect(h.storage.has(store.FULL_SYNC_KEY)).toBe(false);
    expect(Object.keys(cloudDays("u1")).sort()).toEqual(["2026-12-01", "2026-12-02"]);
  });

  it("a saved state older than the last sync (the last save failed) reads everything and loses nothing", async () => {
    const a = await phone();
    a.log("2026-12-01"); await a.sync(); a.log("2026-12-02"); await a.sync();
    const stale = JSON.parse(JSON.stringify(a.S)); delete stale.days["2026-12-02"]; stale.updatedAt -= 1000;
    const again = await phone("u1", { S: stale, storage: a.storage });
    again.use(); await again.mod.initCloud();
    expect((await again.sync()).reads).toBe(3);
    expect(again.S.days["2026-12-02"]).toBeTruthy();
    expect(Object.keys(cloudDays("u1"))).toContain("2026-12-02");
  });

  it("fewer days here than in the cloud's year document: reads everything instead of overwriting it", async () => {
    const a = await phone();
    a.log("2026-12-01"); a.log("2026-12-02"); await a.sync();
    delete a.S.days["2026-12-01"]; // dropped by something on this phone, updatedAt unchanged
    expect((await a.sync()).reads).toBe(3);
    expect(a.S.days["2026-12-01"]).toBeTruthy();
    expect(Object.keys(cloudDays("u1"))).toContain("2026-12-01");
  });

  it("sign-out forgets what it knew (but the last copy); another user signing in is asked first, then reads and writes only their documents", async () => {
    const a = await phone();
    a.log("2026-12-01"); await a.sync();
    a.use(); await a.mod.signOut();
    expect(Object.keys(JSON.parse(h.storage.get("zad-cloud-seen"))).sort()).toEqual(["base", "uid"]); // the three-way base only
    expect(h.storage.get("zad-last-uid")).toBe("u1"); // kept on sign-out
    const n1 = h.docs.get("users/u1").n;
    a.uid = "u2"; h.log = [];
    h.docs.set("users/u2", { state: JSON.stringify({ ...store.defaultState(), days: undefined, profile: a.S.profile }), updatedAt: 0 });
    // this phone holds u1's data: read (head, main, years), nothing written until u2 answers
    expect(await a.sync()).toEqual({ reads: 3, writes: 0 });
    expect(a.mod.cloud.choice).toMatchObject({ uid: "u2", kind: "switch", hasBackup: true });
    a.use(); await a.mod.answerChoice("add"); // Add this phone's data
    expect(a.mod.cloud.choice).toBeNull();
    expect(h.log.length).toBeGreaterThan(0);
    expect(h.log.every(l => l.startsWith("set users/u2"))).toBe(true);
    expect(h.docs.get("users/u1").n).toBe(n1);
    expect(JSON.parse(h.storage.get("zad-cloud-seen")).uid).toBe("u2");
  });

  it("a deleted cloud copy (account deleted elsewhere) is never uploaded again: this phone signs out, its data stays", async () => {
    const a = await phone();
    a.log("2025-06-01"); a.log("2026-12-01"); await a.sync();
    for (const k of [...h.docs.keys()]) h.docs.delete(k);
    expect((await a.sync()).writes).toBe(0);
    expect(h.docs.size).toBe(0);
    expect(a.mod.cloud.user).toBeNull();
    expect(a.mod.cloud.note).toBeTruthy();
    expect(Object.keys(a.S.days).sort()).toEqual(["2025-06-01", "2026-12-01"]);
  });

  it("an upload whose last commit failed (no main document yet) is still finished", async () => {
    const a = await phone();
    a.log("2025-06-01"); a.log("2026-12-01");
    h.beforeCommit = async () => { if (h.batches.at(-1).some(x => x.endsWith("users/u1"))) { h.beforeCommit = null; throw new Error("unavailable"); } };
    await a.sync();
    expect(h.docs.has("users/u1")).toBe(false);
    await a.sync();
    expect(h.docs.has("users/u1")).toBe(true);
    expect(Object.keys(cloudDays("u1")).sort()).toEqual(["2025-06-01", "2026-12-01"]);
  });

  it("the merge itself is unchanged: both phones end with the same days and the newer edit of a day", async () => {
    const a = await phone(), b = await phone();
    a.log("2026-12-01"); await a.sync(); await b.sync();
    b.log("2026-12-01", "missed"); await b.sync();
    await a.sync();
    expect(a.S.days["2026-12-01"].prayers.Fajr).toBe("missed");
    expect(store.mergeStates(a.S, b.S).days).toEqual(a.S.days);
  });
});

describe("backoff and jitter", () => {
  it("errors back off 30 s, 1 min, 2 min ... up to 10 min (±20 %), and success resets", async () => {
    vi.useFakeTimers();
    const a = await phone(); a.use();
    const { _syncState, SYNC_TIMING } = a.mod;
    const waits = [];
    for (let i = 0; i < 7; i++) {
      h.failGets = 1;
      const t0 = Date.now();
      await a.mod.sync();
      const s = _syncState();
      waits.push((s.retryAt - t0) / 1000);
      expect(s.due).toBe(s.retryAt);
    }
    const base = [30, 60, 120, 240, 480, 600, 600];
    waits.forEach((w, i) => { expect(w).toBeGreaterThanOrEqual(base[i] * 0.8 - 0.01); expect(w).toBeLessThanOrEqual(base[i] * 1.2 + 0.01); });
    expect(SYNC_TIMING.backoffMax).toBe(600000);
    // the planned retry runs and succeeds: reset
    await vi.advanceTimersByTimeAsync(SYNC_TIMING.backoffMax * 1.3);
    expect(_syncState()).toMatchObject({ fails: 0, retryAt: 0 });
    expect(a.mod.cloud.error).toBe("");
  });

  it("offline: no retry timer (waits for the online event, which syncs after a short random delay)", async () => {
    vi.useFakeTimers();
    const a = await phone(); a.use(); await a.mod.initCloud(); a.use();
    net.onLine = false; h.failGets = 1;
    await a.mod.sync();
    expect(a.mod._syncState()).toMatchObject({ fails: 0, retryAt: 0, due: 0 });
    expect(a.mod.cloud.error).toMatch(/Offline/);
    net.onLine = true;
    const r0 = h.reads;
    h.listeners.online();
    const due = a.mod._syncState().due - Date.now();
    expect(due).toBeGreaterThanOrEqual(0); expect(due).toBeLessThanOrEqual(20000);
    await vi.advanceTimersByTimeAsync(20001);
    expect(h.reads).toBeGreaterThan(r0);
  });

  it("coming to the foreground syncs after 0-20 s; the user's own change still syncs 3 s after the last edit", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.75);
    const a = await phone(); a.use(); await a.mod.initCloud(); a.use();
    await a.mod.sync();
    h.listeners.visibilitychange();
    expect(a.mod._syncState().due - Date.now()).toBe(15000);
    // an edit: the debounce replaces it (3 s), and a later edit restarts it
    a.S.updatedAt = Date.now(); h.commitHooks.forEach(f => f());
    expect(a.mod._syncState().due - Date.now()).toBe(3000);
    await vi.advanceTimersByTimeAsync(2000);
    h.commitHooks.forEach(f => f());
    expect(a.mod._syncState().due - Date.now()).toBe(3000);
    // a foreground event now doesn't postpone it
    h.listeners.visibilitychange();
    expect(a.mod._syncState().due - Date.now()).toBe(3000);
    const r0 = h.reads;
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.reads).toBe(r0 + 1);
  });

  it("while backing off, foreground syncs wait and the user's edits sync at the retry, not before", async () => {
    vi.useFakeTimers();
    const a = await phone(); a.use(); await a.mod.initCloud(); a.use();
    h.failGets = 1; await a.mod.sync();
    const { retryAt } = a.mod._syncState();
    h.listeners.visibilitychange();
    expect(a.mod._syncState().due).toBe(retryAt);
    h.commitHooks.forEach(f => f());
    expect(Math.abs(a.mod._syncState().due - retryAt)).toBeLessThan(5);
  });
});

describe("document size guard", () => {
  it("tooBig: quiet for small documents, warns over 700 KB, refuses over 1,000,000 bytes (UTF-8 counted)", async () => {
    const { tooBig, byteSize, DOC_WARN_BYTES, DOC_MAX_BYTES } = (await phone()).mod;
    expect(tooBig("x", "a".repeat(1000))).toBe(false);
    expect(console.warn).not.toHaveBeenCalled();
    expect(tooBig("x", "a".repeat(DOC_WARN_BYTES + 10))).toBe(false);
    expect(console.warn).toHaveBeenCalledTimes(1);
    const arabic = "ب".repeat(Math.ceil(DOC_MAX_BYTES / 2) + 10); // 2 bytes each in UTF-8
    expect(byteSize(arabic)).toBeGreaterThan(DOC_MAX_BYTES);
    expect(tooBig("x", arabic)).toBe(true);
  });

  it("a year with long notes every day is split into halves (and months) that each fit; it restores whole", async () => {
    const a = await phone();
    const note = "ذکر و دعا, a long reflection. ".repeat(90); // ~2,700 UTF-8 bytes a day
    for (let d = new Date(2026, 0, 1); d.getFullYear() === 2026; d.setDate(d.getDate() + 1)) {
      const k = `2026-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      a.S.days[k] = { prayers: { Fajr: "ontime" }, amal: {}, note, u: 1 };
    }
    a.log("2025-03-01");
    const docs = a.mod.yearDocs(a.S.days);
    expect(docs.map(d => d.id)).toEqual(["2025", "2026", "2026-2"]);
    for (const d of docs) expect(a.mod.byteSize(d.json)).toBeLessThanOrEqual(a.mod.DOC_WARN_BYTES);
    await a.sync();
    expect(Object.keys(cloudDays("u1"))).toHaveLength(366);
    // a fresh phone restores every day; then nothing to do
    const b = await phone();
    await b.sync();
    expect(Object.keys(b.S.days)).toHaveLength(366);
    expect(await a.sync()).toEqual({ reads: 1, writes: 0 });
    // much longer notes: months
    for (const k of Object.keys(a.S.days)) a.S.days[k].note = note.repeat(3);
    expect(a.mod.yearDocs(a.S.days).map(d => d.id).filter(id => id.startsWith("2026"))).toHaveLength(12);
  });

  it("trimTools: reader progress the merge brought back is cut to what the readers keep (adhkar 40, afterSalah 14, read 40, ...)", async () => {
    const a = await phone();
    const { trimTools, TOOL_DAYS } = a.mod;
    const days = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, { morning: { c: { 1: [3] }, done: 1 } }]));
    a.S.tools = { adhkar: days(100), afterSalah: days(50), read: days(100) };
    // a counted reading on the oldest day of the read history: copied into the day log before the trim cuts it
    a.S.tools.read["2026-01-01"].mulk = 1.76e12;
    // the cloud copy has the old days the reader dropped here; the merge joins them back
    const remote = JSON.parse(JSON.stringify(a.S));
    a.S.tools.adhkar = Object.fromEntries(Object.entries(a.S.tools.adhkar).slice(-40));
    const merged = store.mergeStates(a.S, remote);
    expect(Object.keys(merged.tools.adhkar)).toHaveLength(100);
    const mergedJson = JSON.stringify(merged);
    const t = trimTools(merged);
    expect(Object.keys(t.tools.adhkar)).toEqual(Object.keys(merged.tools.adhkar).sort().slice(-TOOL_DAYS.adhkar));
    expect(Object.keys(t.tools.afterSalah)).toHaveLength(14);
    // the read history is cut too (store.backfillReads copied its counted readings into day.reads first)
    expect(Object.keys(t.tools.read)).toEqual(Object.keys(merged.tools.read).sort().slice(-TOOL_DAYS.read));
    expect(t.tools.read["2026-01-01"]).toBeUndefined();
    expect(t.days["2026-01-01"].reads).toEqual({ mulk: true });
    expect(JSON.stringify(merged)).toBe(mergedJson); // the merged state itself is never modified
    expect(trimTools(t)).toBe(t);
    // and through a real sync, the uploaded main document carries the trimmed maps
    await a.sync();
    const up = JSON.parse(h.docs.get("users/u1").state);
    expect(Object.keys(up.tools.adhkar)).toHaveLength(40);
    expect(Object.keys(up.tools.afterSalah)).toHaveLength(14);
    expect(Object.keys(up.tools.read)).toHaveLength(40);
    expect(cloudDays("u1")["2026-01-01"].reads).toEqual({ mulk: true }); // the reading went up in the day log
    expect(a.S.days["2026-01-01"].reads).toEqual({ mulk: true });
  });
});

// Found by an independent review (24 Dec 2026); each test asserts the correct outcome.
describe("review fixes: split years, skips, races, size, restore, clock, commits", () => {
  const NOTE = "ذکر و دعا, a long reflection. ".repeat(90); // ~2.7 KB a day: a 2026 of these is split in halves
  const keyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const fillYear = (S, note, u = 1) => { for (let d = new Date(2026, 0, 1); d <= new Date(2026, 11, 23); d.setDate(d.getDate() + 1)) S.days[keyOf(d)] = { prayers: { Fajr: "ontime" }, amal: {}, note, u }; };
  const set = (p, key, patch, u) => { p.use(); const d = (p.S.days[key] ||= { prayers: {}, amal: {}, note: "" }); Object.assign(d, patch); d.u = u; p.S.updatedAt = Math.max(p.S.updatedAt || 0, u); };
  const yearDoc = id => JSON.parse(h.docs.get(`users/u1/years/${id}`)?.days || "{}");
  const yearIds = () => [...h.docs.keys()].filter(k => k.startsWith("users/u1/years/")).map(k => k.split("/").pop()).sort();
  /** The cloud copy as this version restores it (the newer u of a day wins across documents). */
  const joined = mod => mod.joinDays(yearIds().map(yearDoc));

  it("split year + an older version's full-year write: the newer day wins on read and stays in the cloud", async () => {
    const a = await phone();
    fillYear(a.S, NOTE); a.S.updatedAt = 10;
    expect(a.mod.yearDocs(a.S.days).map(d => d.id)).toEqual(["2026", "2026-2"]);
    await a.sync();
    // an older app version: joins the documents, edits 20 Dec, replaces main (no rev/n) and writes all of 2026 to "2026"
    const old = JSON.parse(JSON.stringify(a.S));
    old.days["2026-12-20"] = { ...old.days["2026-12-20"], prayers: { Fajr: "ontime", Asr: "congregation" }, u: 5000 };
    old.updatedAt = 5000;
    const { days, ...rest } = old;
    h.docs.set("users/u1", { state: JSON.stringify(rest), updatedAt: 5000, savedAt: "ts" });
    h.docs.set("users/u1/years/2026", { days: JSON.stringify(days), savedAt: "ts" });
    await a.sync({ full: true }); // (an older version's write is seen at the next full read: at least daily)
    expect(a.S.days["2026-12-20"].prayers.Asr).toBe("congregation"); // "2026-2" (sorted after "2026") didn't override it
    expect(yearDoc("2026-2")["2026-12-20"].prayers.Asr).toBe("congregation"); // now in the half it belongs to
    expect(Object.keys(yearDoc("2026")).every(k => k < "2026-07")).toBe(true); // and "2026" is Jan-Jun again
    set(a, "2026-03-01", { prayers: { Fajr: "missed" } }, 6000);
    await a.sync();
    expect(joined(a.mod)["2026-12-20"].prayers.Asr).toBe("congregation");
    const b = await phone(); await b.sync(); // a fresh phone restores it too
    expect(b.S.days["2026-12-20"].prayers.Asr).toBe("congregation");
    expect(Object.keys(b.S.days)).toHaveLength(Object.keys(a.S.days).length);
  });

  it("a half that goes to months: the old half is deleted in the same commit, and a restore gets the fresh notes", async () => {
    const a = await phone();
    fillYear(a.S, NOTE); a.S.updatedAt = 10;
    await a.sync();
    expect(yearIds()).toEqual(["2026", "2026-2"]);
    for (const k of Object.keys(a.S.days)) if (k >= "2026-07") { a.S.days[k].note = NOTE.repeat(3); a.S.days[k].u = 1000; }
    a.S.updatedAt = 1000;
    h.batches = [];
    await a.sync();
    expect(yearIds()).toEqual(["2026", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(h.batches).toHaveLength(1);
    expect(h.batches[0]).toContain("delete users/u1/years/2026-2");
    expect(h.batches[0].slice(-2)).toEqual(["users/u1", "users/u1/meta/head"]); // main (rev / n) and the head last
    const b = await phone(); await b.sync();
    expect(b.S.days["2026-08-01"].note).toBe(a.S.days["2026-08-01"].note);
    expect(await a.sync()).toEqual({ reads: 1, writes: 0 });
  });

  it("a stale overwrite of a newer day is repaired on the next read, and both phones end with the newer edit", async () => {
    const a = await phone(), b = await phone();
    set(a, "2026-12-01", { prayers: { Fajr: "ontime" } }, 100); await a.sync(); await b.sync(); await a.sync();
    set(b, "2026-12-10", { prayers: { Fajr: "missed" } }, 200); // B's older edit of the day
    set(a, "2026-12-10", { prayers: { Fajr: "ontime", Dhuhr: "ontime" } }, 300); // A's newer edit
    h.beforeCommit = async () => { h.beforeCommit = null; await a.sync(); b.use(); }; // A lands first, B overwrites
    await b.sync();
    expect(yearDoc("2026")["2026-12-10"].u).toBe(200);
    await a.sync(); await b.sync();
    expect(yearDoc("2026")["2026-12-10"].u).toBe(300);
    expect(b.S.days["2026-12-10"].u).toBe(300);
    expect(await a.sync()).toEqual({ reads: 1, writes: 0 });
    expect(await b.sync()).toEqual({ reads: 1, writes: 0 });
  });

  it("the same day edited on two phones: the newer edit wins on both and in the cloud", async () => {
    const a = await phone(), b = await phone();
    set(a, "2026-12-03", { prayers: { Fajr: "ontime" } }, 100); await a.sync(); await b.sync();
    set(a, "2026-12-03", { prayers: { Fajr: "congregation" } }, 200);
    set(b, "2026-12-03", { prayers: { Fajr: "missed" } }, 300);
    await a.sync(); await b.sync(); await a.sync();
    for (const p of [a, b]) expect(p.S.days["2026-12-03"].prayers.Fajr).toBe("missed");
    expect(yearDoc("2026")["2026-12-03"].prayers.Fajr).toBe("missed");
  });

  it("two phones with the same Qurʾān pages in a different order don't keep overwriting each other", async () => {
    const a = await phone(), b = await phone();
    set(a, "2026-12-04", { quran: { pages: [1, 2] } }, 100); await a.sync();
    set(b, "2026-12-04", { quran: { pages: [3] } }, 100); await b.sync();
    for (let i = 0; i < 3; i++) { await a.sync(); await b.sync(); }
    expect(await a.sync()).toEqual({ reads: 1, writes: 0 });
    expect(await b.sync()).toEqual({ reads: 1, writes: 0 });
    expect([...a.S.days["2026-12-04"].quran.pages].sort()).toEqual([1, 2, 3]);
  });

  it("another phone's write between this phone's main and years reads: recorded as unseen, so it is read again", async () => {
    const a = await phone(), b = await phone();
    set(a, "2026-12-01", { prayers: { Fajr: "ontime" } }, 100); await a.sync(); await b.sync(); await a.sync();
    set(a, "2026-12-05", { prayers: { Fajr: "ontime" } }, 200);
    let reads = 0; // the head first, then the main document
    h.afterGetDoc = async () => { if (++reads < 2) return; h.afterGetDoc = null; await a.sync(); b.use(); }; // lands after B's main read
    await b.sync({ full: true });
    expect(b.S.days["2026-12-05"]).toBeTruthy(); // the years were read after the main document
    expect((await b.sync()).reads).toBeGreaterThan(1); // the rev B recorded is the older one: it looks again
    expect(await b.sync()).toEqual({ reads: 1, writes: 0 });
    set(b, "2026-12-06", { prayers: { Fajr: "missed" } }, 300); await b.sync();
    expect(yearDoc("2026")["2026-12-05"]).toBeTruthy();
  });

  it("a main document over the size limit: years still go with rev / n, the other phone gets them, and an error shows", async () => {
    const a = await phone(), b = await phone();
    set(a, "2026-12-01", { prayers: { Fajr: "ontime" } }, 100); await a.sync(); await b.sync(); await a.sync();
    const lastSync = a.mod.cloud.lastSync;
    a.S.profile.junk = "x".repeat(1_000_100); // stands for a main document grown past 1,000,000 bytes
    set(a, "2026-12-02", { prayers: { Fajr: "ontime" } }, 200);
    const n0 = h.docs.get("users/u1").n;
    await a.sync();
    expect(a.mod.cloud.error).toBe(a.mod.TOO_LARGE);
    expect(a.mod.cloud.lastSync).toBe(lastSync); // not "Synced"
    expect(yearDoc("2026")["2026-12-02"]).toBeTruthy();
    expect(h.docs.get("users/u1").n).toBe(n0 + 1);
    expect(JSON.parse(h.docs.get("users/u1").state).profile.junk).toBeUndefined(); // the old state stays
    await b.sync();
    expect(b.S.days["2026-12-02"]).toBeTruthy();
    // nothing new: no write at all (rev / n alone would only make the other phone read)
    expect((await a.sync()).writes).toBe(0);
    expect(a.mod.cloud.error).toBe(a.mod.TOO_LARGE);
  });

  it("a restore during a sync: that sync writes nothing and a full read follows; the cloud's days come back", async () => {
    vi.useFakeTimers();
    const a = await phone();
    for (let i = 1; i <= 5; i++) set(a, `2026-12-0${i}`, { prayers: { Fajr: "ontime" } }, 100 + i);
    await a.sync(); await a.sync();
    const backup = JSON.parse(JSON.stringify(a.S)); delete backup.days["2026-12-05"]; delete backup.days["2026-12-04"];
    h.beforeGetDoc = async () => { h.beforeGetDoc = null; store.markFullSync(); for (const k of Object.keys(h.S)) delete h.S[k]; Object.assign(h.S, backup); h.S.updatedAt = Date.now(); };
    h.batches = [];
    await a.sync();
    expect(h.batches).toEqual([]); // wrote nothing
    expect(a.mod._syncState().due).toBeGreaterThan(0); // and planned the sync again
    const r0 = h.reads;
    await vi.advanceTimersByTimeAsync(10);
    expect(h.reads - r0).toBe(3); // head + main + years: the full read
    expect(a.S.days["2026-12-05"]).toBeTruthy();
    expect(Object.keys(yearDoc("2026"))).toHaveLength(5);
    expect(h.storage.has(store.FULL_SYNC_KEY)).toBe(false);
  });

  it("a full read while the clock was ahead doesn't switch off the daily full read once the clock is right", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 5, 1, 8)); // wrongly ahead
    const a = await phone();
    set(a, "2026-12-20", { prayers: { Fajr: "ontime" } }, 100); await a.sync();
    vi.setSystemTime(new Date(2026, 11, 20, 8)); // corrected
    const d = yearDoc("2026"); d["2026-12-19"] = { prayers: { Isha: "ontime" }, amal: {}, note: "", u: 500 };
    h.docs.set("users/u1/years/2026", { days: JSON.stringify(d) }); // an older version writes a year alone
    expect((await a.sync()).reads).toBe(3);
    expect(a.S.days["2026-12-19"]).toBeTruthy();
  });

  it("a big upload goes in several commits under 8 MiB with main last; a failed commit is finished on the retry", async () => {
    const { BATCH_BYTES, byteSize } = await import("../src/cloud-docs.js");
    const a = await phone(), b = await phone();
    const note = "ب".repeat(1300); // 2.6 KB a day: every year in halves
    for (let y = 2000; y <= 2026; y++) for (let m = 1; m <= 12; m++) for (let dd = 1; dd <= 28; dd++) a.S.days[`${y}-${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}`] = { prayers: { Fajr: "ontime" }, note, u: 1 };
    a.S.updatedAt = 10;
    h.batches = [];
    h.beforeCommit = async () => { if (h.batches.length === 2) { h.beforeCommit = null; h.failCommits = 1; } };
    await a.sync();
    expect(h.batches).toHaveLength(2); // the second commit failed
    expect(h.docs.get("users/u1")).toBeUndefined(); // main not written: no phone sees a half upload as done
    const size = ops => ops.reduce((t, p) => t + (p.startsWith("delete") ? 0 : byteSize(h.docs.get(p)?.days || "")), 0);
    expect(size(h.batches[0])).toBeLessThanOrEqual(BATCH_BYTES);
    const done = h.batches[0].length;
    h.batches = [];
    await a.sync(); // the retry
    expect(h.batches.at(-1).slice(-2)).toEqual(["users/u1", "users/u1/meta/head"]);
    for (const ops of h.batches) expect(size(ops)).toBeLessThanOrEqual(BATCH_BYTES);
    expect(h.batches.flat().length).toBe(27 * 2 + 2 - done); // only what was missing, plus main and the head
    await b.sync();
    expect(Object.keys(b.S.days)).toHaveLength(Object.keys(a.S.days).length);
  }, 30000);
});

// Second review (24 Dec 2026)
describe("review fixes 2: killed mid-sync, failed re-sends, too big with no cloud copy", () => {
  const set = (p, key, patch, u) => { p.use(); const d = (p.S.days[key] ||= { prayers: {}, amal: {}, note: "" }); Object.assign(d, patch); d.u = u; p.S.updatedAt = Math.max(p.S.updatedAt || 0, u); };
  const yearDoc = id => JSON.parse(h.docs.get(`users/u1/years/${id}`)?.days || "{}");

  it("the app killed during the full read a restore asked for: the request survives, and the restart reads in full", async () => {
    const a = await phone();
    set(a, "2026-12-01", { prayers: { Fajr: "ontime" } }, 100);
    set(a, "2026-12-02", { prayers: { Fajr: "ontime" } }, 200);
    const backup = JSON.parse(JSON.stringify(a.S));
    await a.sync();
    set(a, "2026-12-02", { prayers: { Fajr: "ontime", Dhuhr: "congregation" } }, 300);
    await a.sync();
    // restore the older backup; the sync it starts never gets an answer (the app is killed there)
    for (const k of Object.keys(a.S)) delete a.S[k]; Object.assign(a.S, JSON.parse(JSON.stringify(backup))); a.S.updatedAt = Date.now();
    a.use(); store.markFullSync();
    h.beforeGetDoc = () => new Promise(() => {});
    a.use(); a.mod.sync();
    await new Promise(r => setTimeout(r, 20));
    expect(a.storage.get(store.FULL_SYNC_KEY)).toBeTruthy(); // still asked for
    h.beforeGetDoc = null;
    const a2 = await phone("u1", { S: JSON.parse(JSON.stringify(a.S)), storage: a.storage });
    a2.use(); await a2.mod.initCloud();
    expect((await a2.sync()).reads).toBe(4); // head + main + years, and the head read back after its first write (clock)
    expect(a2.S.days["2026-12-02"].prayers.Dhuhr).toBe("congregation"); // the newer copy came back
    expect(yearDoc("2026")["2026-12-02"].prayers.Dhuhr).toBe("congregation");
    expect(a2.storage.has(store.FULL_SYNC_KEY)).toBe(false);
  });

  it("a restore while a full read is under way: the newer request is kept and done by the next sync", async () => {
    vi.useFakeTimers();
    const a = await phone();
    set(a, "2026-12-01", { prayers: { Fajr: "ontime" } }, 100); await a.sync();
    a.use(); store.markFullSync();
    const first = a.storage.get(store.FULL_SYNC_KEY);
    let second = null;
    h.afterGetDoc = async () => { h.afterGetDoc = null; await new Promise(r => setTimeout(r, 2)); store.markFullSync(); second = a.storage.get(store.FULL_SYNC_KEY); };
    const r0 = h.reads;
    const p = a.sync(); await vi.advanceTimersByTimeAsync(5); await p;
    expect(second).toBeTruthy(); expect(second).not.toBe(first);
    await vi.advanceTimersByTimeAsync(20); // the full sync planned right after
    expect(h.reads - r0).toBe(6); // head + main + years twice: the first sync stopped, the second did it
    expect(a.storage.has(store.FULL_SYNC_KEY)).toBe(false);
  });

  it("a re-send whose commit fails is retried and uploaded; failures don't count as bounces", async () => {
    vi.useFakeTimers();
    const a = await phone(), b = await phone();
    set(a, "2026-12-01", { prayers: { Fajr: "ontime" } }, 100); await a.sync(); await b.sync(); await a.sync();
    set(b, "2026-12-10", { prayers: { Fajr: "missed" } }, 200);
    set(a, "2026-12-10", { prayers: { Fajr: "ontime", Dhuhr: "ontime" } }, 300);
    h.beforeCommit = async () => { h.beforeCommit = null; await a.sync(); b.use(); };
    await b.sync(); // B's older copy overwrites A's newer one
    expect(yearDoc("2026")["2026-12-10"].u).toBe(200);
    // A's re-send fails three times (each retry is a backoff retry without a new read)
    h.failCommits = 3;
    await a.sync();
    for (let i = 0; i < 3; i++) { a.use(); await vi.advanceTimersByTimeAsync(11 * 60e3); }
    expect(h.failCommits).toBe(0);
    expect(yearDoc("2026")["2026-12-10"].u).toBe(300);
    expect(a.mod._syncState().seen.bounce["2026"]).toBe(1);
    await b.sync();
    expect(b.S.days["2026-12-10"].u).toBe(300);
  });

  it("main too big and no cloud copy yet: the years go up with a rev / n main document, and another phone restores them", async () => {
    const a = await phone();
    a.S.profile.junk = "x".repeat(1_000_100); // stands for a main document past 1,000,000 bytes
    set(a, "2026-12-01", { prayers: { Fajr: "ontime" } }, 100);
    set(a, "2025-06-01", { prayers: { Isha: "ontime" } }, 100);
    await a.sync();
    expect(a.mod.cloud.error).toBe(a.mod.TOO_LARGE);
    expect(Object.keys(yearDoc("2026"))).toEqual(["2026-12-01"]);
    expect(Object.keys(yearDoc("2025"))).toEqual(["2025-06-01"]);
    const main = h.docs.get("users/u1");
    expect(main.state).toBeUndefined();
    expect(main.n).toBe(1); expect(typeof main.rev).toBe("string");
    // a new phone gets the days (its own settings stand in for the missing state)
    const b = await phone(); await b.sync();
    expect(Object.keys(b.S.days).sort()).toEqual(["2025-06-01", "2026-12-01"]);
    expect(b.mod.cloud.error).toBe("");
    // this phone, nothing new: no write; still the message
    expect((await a.sync()).writes).toBe(0);
    expect(a.mod.cloud.error).toBe(a.mod.TOO_LARGE);
    // once it fits again, the state goes up
    delete a.S.profile.junk; a.S.updatedAt += 1;
    await a.sync();
    expect(typeof h.docs.get("users/u1").state).toBe("string");
    expect(a.mod.cloud.error).toBe("");
  });
});

// Faster start (1 Jan 2027): the Firebase web SDK (~700 KB) is loaded only when needed (cloud.js "loading Firebase").
// Signed out with the calculated Hijri date: no Firebase at all at start. Signed in: the sign-in part at start (to
// restore the session), the database at the first sync. A followed committee, signed out: the database alone.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({ S: { profile: {} }, storage: new Map(), session: new Map(), auths: 0, stores: 0, authCb: null, docs: new Map(), reads: 0 }));

vi.mock("../src/app.js", () => ({ S: h.S, A: {}, onCommit() {}, render() {}, applyState() {}, commit() {} }));
vi.mock("../src/platform.js", () => ({ isNative: () => false }));
vi.mock("../src/notify.js", () => ({ reschedule() {} }));
vi.mock("../src/firebase-config.js", () => ({ firebaseConfig: { apiKey: "test" } }));
vi.mock("firebase/app", () => ({ initializeApp: () => ({}) }));
vi.mock("firebase/auth", () => ({
  indexedDBLocalPersistence: {}, browserLocalPersistence: {}, browserPopupRedirectResolver: {},
  initializeAuth: () => { h.auths++; return { currentUser: null }; },
  onAuthStateChanged(a, cb) { h.authCb = cb; }, async signOut() {},
}));
vi.mock("firebase/firestore", () => {
  const ref = (...parts) => ({ path: parts.slice(1).join("/") });
  return {
    initializeFirestore: () => { h.stores++; return {}; }, doc: ref, collection: ref,
    documentId: () => "__id__", orderBy: () => ({}), where: () => ({}), limit: () => ({}), query: c => c,
    async getDoc() { h.reads++; return { exists: () => false, data: () => undefined }; },
    async getDocs() { h.reads++; return { docs: [{ id: "1448-09", data: () => ({ startDate: "2027-02-08", note: "" }) }] }; },
  };
});

globalThis.window = { addEventListener() {} };
globalThis.document = { addEventListener() {}, hidden: false };
globalThis.localStorage = {
  getItem: k => h.storage.get(k) ?? null, setItem: (k, v) => h.storage.set(k, String(v)), removeItem: k => h.storage.delete(k),
  get length() { return h.storage.size; }, key: i => [...h.storage.keys()][i] ?? null,
};
globalThis.sessionStorage = { getItem: k => h.session.get(k) ?? null, setItem: (k, v) => h.session.set(k, String(v)), removeItem: k => h.session.delete(k) };
Object.defineProperty(globalThis, "navigator", { value: { onLine: true }, configurable: true, writable: true });

beforeEach(() => {
  h.storage = new Map(); h.session = new Map(); h.auths = 0; h.stores = 0; h.authCb = null; h.reads = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

/** A fresh app start: its own copy of cloud.js, with the Hijri date calculated unless `committee`. */
async function start({ committee = "" } = {}) {
  vi.resetModules();
  const mod = await import("../src/cloud.js");
  const { setHijriSource } = await import("../src/hijri.js");
  setHijriSource(() => (committee ? { method: "committee", committee } : { method: "calc" }));
  await mod.initCloud();
  await new Promise(r => setTimeout(r, 0));
  return mod;
}

describe("Firebase loads only when needed", () => {
  it("signed out, never signed in, calculated date: no Firebase at start; the sign-in state is known at once", async () => {
    const mod = await start();
    expect(h.auths).toBe(0);
    expect(h.stores).toBe(0);
    expect(mod.cloud.available).toBe(true);
    expect(mod.cloud.authKnown).toBe(true);
    expect(mod.cloud.user).toBe(null);
  });

  it("signed in last time: the sign-in part loads at start (session restored), the database waits for the first sync", async () => {
    h.storage.set("zad-signed-in", "1");
    const mod = await start();
    expect(h.auths).toBe(1);
    expect(h.stores).toBe(0);
    expect(typeof h.authCb).toBe("function");
    h.authCb({ uid: "u1", email: "a@b.c", providerData: [{ providerId: "google.com" }] });
    expect(mod.cloud.user?.uid).toBe("u1");
    expect(h.storage.get("zad-signed-in")).toBe("1");
  });

  it("signed out last time: nothing at start", async () => {
    h.storage.set("zad-signed-in", "0");
    h.storage.set("zad-last-uid", "u1"); // kept on sign-out: it doesn't count once the key says signed out
    await start();
    expect(h.auths + h.stores).toBe(0);
  });

  it("an older version (no key) with traces of a sign-in loads it once; the listener then writes the key", async () => {
    h.storage.set("zad-cloud-seen", JSON.stringify({ uid: "u1" }));
    await start();
    expect(h.auths).toBe(1);
    h.authCb(null); // the session was gone
    expect(h.storage.get("zad-signed-in")).toBe("0");
    h.auths = 0;
    await start(); // next start
    expect(h.auths).toBe(0);
  });

  it("the first start after updating (no key yet) on a phone already set up loads the sign-in once", async () => {
    h.S.profile.onboarded = true;
    try {
      await start();
      expect(h.auths).toBe(1);
      h.authCb(null);
      h.auths = 0;
      await start();
      expect(h.auths).toBe(0); // the key says signed out now
    } finally { h.S.profile.onboarded = false; }
  });

  it("a web redirect sign-in coming back loads the sign-in at start", async () => {
    h.storage.set("zad-signed-in", "0");
    h.session.set("zad-consent-pending", "{}");
    await start();
    expect(h.auths).toBe(1);
  });

  it("ticking the consent box (prepareSignIn) loads the sign-in and the database before the tap; the listener attaches", async () => {
    const mod = await start();
    expect(h.auths).toBe(0);
    mod.prepareSignIn();
    await new Promise(r => setTimeout(r, 0));
    expect(h.auths).toBe(1);
    expect(h.stores).toBe(1);
    expect(typeof h.authCb).toBe("function");
    mod.prepareSignIn(); // once only
    await new Promise(r => setTimeout(r, 0));
    expect(h.auths).toBe(1);
  });

  it("a followed committee, signed out: the public months are read with the database alone (no sign-in part)", async () => {
    await start({ committee: "chc" });
    await new Promise(r => setTimeout(r, 0));
    expect(h.stores).toBe(1);
    expect(h.auths).toBe(0);
    expect(h.reads).toBe(1);
  });
});

describe("no static Firebase import anywhere in src (it would put the SDK in the start-up bundle)", () => {
  const files = [];
  const walk = d => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|mjs|ts)$/.test(f)) files.push(p); } };
  walk(new URL("../src", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  // import … from "firebase/…", import "firebase/…", export … from "…": any static form (dynamic import(…) is fine)
  const STATIC = /(^|\n)\s*(import|export)\s[^;()]*?from\s*["'](firebase\/|@firebase\/|@capacitor-firebase\/)|(^|\n)\s*import\s*["'](firebase\/|@firebase\/|@capacitor-firebase\/)/;
  it("finds the source files", () => { expect(files.some(f => f.endsWith("cloud.js"))).toBe(true); });
  it("no file imports firebase/*, @firebase/* or @capacitor-firebase/* statically", () => {
    const bad = files.filter(f => STATIC.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
  it("the pattern does catch a static import", () => {
    expect(STATIC.test('import { initializeApp } from "firebase/app";')).toBe(true);
    expect(STATIC.test('import "@capacitor-firebase/authentication";')).toBe(true);
    expect(STATIC.test('const m = await import("firebase/app");')).toBe(false);
  });
});

// Final merge review (1 Jan 2027), finding 5: a followed moon-sighting committee's month dates are read signed out too
// (the months are public), so the privacy policy says so; and nothing is read while the under-13 age screen stands.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";

const h = vi.hoisted(() => ({ docs: new Map(), reads: 0, storage: new Map(), queries: [] }));

vi.mock("../src/app.js", () => ({ S: {}, A: {}, onCommit() {}, render() {}, applyState() {}, commit() {} }));
vi.mock("../src/platform.js", () => ({ isNative: () => false }));
vi.mock("../src/notify.js", () => ({ reschedule() {} }));
vi.mock("../src/firebase-config.js", () => ({ firebaseConfig: { apiKey: "test" } }));
vi.mock("firebase/app", () => ({ initializeApp: () => ({}) }));
vi.mock("firebase/auth", () => ({
  indexedDBLocalPersistence: {}, browserLocalPersistence: {}, browserPopupRedirectResolver: {},
  initializeAuth: () => ({ currentUser: null }), onAuthStateChanged() {}, async signOut() {},
}));
vi.mock("firebase/firestore", () => {
  const ref = (...parts) => ({ path: parts.slice(1).join("/") });
  const list = c => [...h.docs.keys()].filter(p => p.startsWith(c.path + "/") && !p.slice(c.path.length + 1).includes("/")).sort()
    .map(p => { const v = h.docs.get(p); return { id: p.split("/").pop(), data: () => v }; });
  return {
    initializeFirestore: () => ({}), doc: ref, collection: ref,
    documentId: () => "__id__", orderBy: (f, dir) => ({ orderBy: f, dir }), limit: n => ({ limit: n }), where: (f, op, v) => ({ where: [f, op, v] }),
    query: (c, ...parts) => { const q = { ...c }; for (const p of parts) { if (p.dir === "desc") q.desc = true; if (p.limit) q.lim = p.limit; if (p.where) q.from = p.where[2]; } h.queries.push(q); return q; },
    async getDoc(r) { h.reads++; const v = h.docs.get(r.path); return { exists: () => v !== undefined, data: () => v }; },
    async getDocs(c) { h.reads++; let docs = list(c); if (c.from) docs = docs.filter(d => d.id >= c.from); if (c.desc) docs = docs.reverse(); if (c.lim) docs = docs.slice(0, c.lim); return { docs }; },
  };
});

globalThis.window = { addEventListener() {} };
globalThis.document = { addEventListener() {}, hidden: false };
globalThis.localStorage = { getItem: k => h.storage.get(k) ?? null, setItem: (k, v) => h.storage.set(k, String(v)), removeItem: k => h.storage.delete(k) };
Object.defineProperty(globalThis, "navigator", { value: { onLine: true }, configurable: true, writable: true });

beforeEach(() => {
  h.docs = new Map(); h.reads = 0; h.storage = new Map(); h.queries = [];
  h.docs.set("hijriCommittees/chc", { name: "CHC", editors: [] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

async function load() {
  vi.resetModules();
  const mod = await import("../src/cloud.js");
  h.month = mod.hijriFrom(); // last month (calculated): the first one a refresh reads
  h.docs.set(`hijriCommittees/chc/months/${h.month}`, { startDate: "2027-02-08", note: "" });
  mod.cloud.available = true; // Firebase set up; signed out
  mod.cloud.user = null;
  const { AGE_KEY } = await import("../src/age.js");
  const { setHijriSource } = await import("../src/hijri.js");
  const { committeeData } = await import("../src/hijri-committees.js");
  setHijriSource(() => ({ method: "committee", committee: "chc" }));
  return { mod, AGE_KEY, committeeData };
}

describe("the committee's month dates (finding 5)", () => {
  it("signed out: read (public), at most every 12 hours", async () => {
    const { mod, committeeData } = await load();
    expect(await mod.refreshHijri()).toBe(true);
    expect(h.reads).toBe(1); // the months only: the committee document (editors) is for signed-in users
    expect(committeeData("chc").months[h.month]).toBeTruthy();
    expect(await mod.refreshHijri(Date.now() + 3600e3)).toBe(false);
    expect(h.reads).toBe(1);
  });
  it("while the under-13 age screen stands: nothing is read, from the refresh or from Settings", async () => {
    const { mod, AGE_KEY } = await load();
    h.storage.set(AGE_KEY, JSON.stringify({ range: "under13", at: Date.now() }));
    expect(await mod.refreshHijri()).toBe(false);
    expect(await mod.refreshHijriCommittee("chc")).toBe(false);
    expect(h.reads).toBe(0);
    expect(h.queries).toEqual([]);
    // the screen lifts (13 or over): read again
    h.storage.set(AGE_KEY, JSON.stringify({ range: "13-17", at: Date.now() }));
    expect(await mod.refreshHijri()).toBe(true);
    expect(h.reads).toBe(1);
  });
});

describe("the privacy policy says so", () => {
  const html = readFileSync(new URL("../public/privacy.html", import.meta.url), "utf8");
  const section = id => html.split(`<h2 id="${id}">`)[1].split("<h2 ")[0];
  it("section 8: downloaded from our database whether or not signed in, no records about the person, at most every 12 hours", () => {
    const s = section("hijri");
    expect(s).not.toMatch(/while signed in to cloud backup, Zad downloads/);
    expect(s).toMatch(/whether or not you are signed in/);
    expect(s).toMatch(/Firebase/);
    expect(s).toMatch(/12 hours/);
    expect(s).toMatch(/IP address/);
    expect(s).toMatch(/no records about you|nothing about you|none of your records/i);
  });
  it("section 11: the committee dates aren't listed as \"only while signed in\"", () => {
    const rows = section("services").split("<tr>").filter(r => /moon-sighting/i.test(r));
    expect(rows.length).toBeGreaterThan(0);
    const read = rows.find(r => /committee you follow|followed/i.test(r));
    expect(read).toBeTruthy();
    expect(read).not.toMatch(/Only while signed in/);
    expect(read).toMatch(/signed in or not/i);
  });
  it("section 16: nothing is downloaded from the committee either while the under-13 screen stands", () => {
    expect(section("children")).toMatch(/moon-sighting/i);
  });
});

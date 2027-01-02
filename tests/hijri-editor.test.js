// Owner, 1 Jan 2027: "I am unable to log in the date for the Central Hilal Committee" (the editor's "Update this
// month's start" in Settings → Hijri date did not show). Through the real src/cloud.js with an in-memory Firestore that
// applies the rules: the DEPLOYED ones (git 847bd99: everything signed in only) or the new local ones (months public).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";

const h = vi.hoisted(() => ({
  docs: new Map(), reads: 0, writes: [], queries: [], storage: new Map(), rules: "deployed", uid: null, online: true,
  fail: {}, hold: null,
}));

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
  const denied = () => Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" });
  const TS = { __serverTimestamp: true };
  // hijriCommittees/{id}: read signed in (both rule sets); months: signed in (deployed) or anyone (new)
  const canRead = path => (/\/months(\/|$)/.test(path) && h.rules === "new") || !!h.uid;
  // The months write, as the DEPLOYED rules (git 847bd99) say it; the new rules say the same (checked below)
  const canWrite = (path, d) => {
    const [, committee, , month] = path.split("/");
    const eds = h.docs.get(`hijriCommittees/${committee}`)?.editors;
    const keys = Object.keys(d), note = "note" in d ? d.note : "";
    return !!h.uid && /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month) && Array.isArray(eds) && eds.includes(h.uid)
      && keys.every(k => ["startDate", "updatedBy", "updatedAt", "note"].includes(k))
      && ["startDate", "updatedBy", "updatedAt"].every(k => keys.includes(k))
      && typeof d.startDate === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d.startDate)
      && d.updatedBy === h.uid && d.updatedAt === TS && typeof note === "string" && note.length <= 200;
  };
  const list = c => [...h.docs.keys()].filter(p => p.startsWith(c.path + "/") && !p.slice(c.path.length + 1).includes("/")).sort()
    .map(p => { const v = h.docs.get(p); return { id: p.split("/").pop(), data: () => v }; });
  return {
    initializeFirestore: () => ({}), doc: ref, collection: ref,
    documentId: () => "__name__", orderBy: (f, dir) => ({ orderBy: f, dir }), limit: n => ({ limit: n }), where: (f, op, v) => ({ where: [f, op, v] }),
    query: (c, ...parts) => {
      const q = { ...c };
      for (const p of parts) { if (p.dir === "desc") q.desc = true; if (p.limit) q.lim = p.limit; if (p.where) q.where = p.where; }
      h.queries.push(q);
      return q;
    },
    async getDoc(r) {
      h.reads++;
      if (h.fail.top) throw h.fail.top;
      if (!canRead(r.path)) throw denied();
      const v = h.docs.get(r.path);
      return { exists: () => v !== undefined, data: () => v };
    },
    async getDocs(c) {
      h.reads++;
      if (h.fail.months) throw h.fail.months;
      if (!canRead(c.path)) throw denied();
      // no composite index for __name__ descending in this project (what the query before this fix asked for)
      if (c.desc) throw Object.assign(new Error("The query requires an index."), { code: "failed-precondition" });
      let docs = list(c);
      if (c.where) { const [f, op, v] = c.where; expect([f, op]).toEqual(["__name__", ">="]); docs = docs.filter(d => d.id >= v); }
      if (c.lim) docs = docs.slice(0, c.lim);
      return { docs };
    },
    async setDoc(r, v) {
      if (h.hold) await h.hold.promise;
      if (!canWrite(r.path, v)) throw denied();
      h.writes.push([r.path, v]);
      h.docs.set(r.path, v);
    },
    serverTimestamp: () => TS,
  };
});

globalThis.window = { addEventListener() {} };
globalThis.document = { addEventListener() {}, hidden: false };
globalThis.localStorage = { getItem: k => h.storage.get(k) ?? null, setItem: (k, v) => h.storage.set(k, String(v)), removeItem: k => h.storage.delete(k) };
Object.defineProperty(globalThis, "navigator", { get: () => ({ onLine: h.online }), configurable: true });

const NOV = +new Date(2026, 10, 20); // 10 Jumādā II 1448 (calculated): last month is 1448-05
const ID = "chc-na";

beforeEach(() => {
  Object.assign(h, { docs: new Map(), reads: 0, writes: [], queries: [], storage: new Map(), rules: "deployed", uid: null, online: true, fail: {}, hold: null });
  h.docs.set(`hijriCommittees/${ID}`, { name: "Central Hilal Committee of North America", editors: ["owner"] });
  h.docs.set(`hijriCommittees/${ID}/months/1448-04`, { startDate: "2026-09-23", updatedBy: "owner", updatedAt: 1, note: "" });
  h.docs.set(`hijriCommittees/${ID}/months/1448-05`, { startDate: "2026-10-23", updatedBy: "owner", updatedAt: 1, note: "" });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

async function load(uid = "owner") {
  vi.resetModules();
  const mod = await import("../src/cloud.js");
  const com = await import("../src/hijri-committees.js");
  const { setHijriSource } = await import("../src/hijri.js");
  setHijriSource(() => ({ method: "committee", committee: ID }));
  mod.cloud.available = true;
  signIn(mod, uid);
  return { mod, com };
}
function signIn(mod, uid) { h.uid = uid; mod.cloud.user = uid ? { uid } : null; }

describe("who may edit: learnt every time the Hijri sheet opens", () => {
  it("a new session inside the 12 h limit: the start reads nothing, the sheet's check finds the editor", async () => {
    const { mod, com } = await load();
    com.storeCommittee(ID, [], () => ({ y: 1448, m: 5, d: 1 }), Date.now() - 3600e3); // fetched an hour ago (an earlier session)
    expect(await mod.refreshHijri()).toBe(false); // the start (onAuthStateChanged): the 12 h limit
    expect(h.reads).toBe(0);
    expect(mod.isHijriEditor(ID)).toBe(false); // so before the fix the button could never show from here
    expect(await mod.refreshHijriCommittee(ID, NOV)).toBe(true); // Settings → Hijri date
    expect(mod.isHijriEditor(ID)).toBe(true);
    expect(mod.cloud.hijriCheck[ID]).toEqual({ uid: "owner", ok: true });
  });
  it("the months read failing (an index the project lacks, a refusal) never loses the editor check", async () => {
    const { mod } = await load();
    h.fail.months = Object.assign(new Error("The query requires an index."), { code: "failed-precondition" });
    expect(await mod.refreshHijriCommittee(ID, NOV)).toBe(true);
    expect(mod.isHijriEditor(ID)).toBe(true);
  });
  it("the months query is an ascending id range from last month: no descending order, no index, allowed by both rule sets", async () => {
    const { mod, com } = await load();
    expect(mod.hijriFrom(NOV)).toBe("1448-05");
    expect(await mod.refreshHijriCommittee(ID, NOV)).toBe(true);
    const q = h.queries.at(-1);
    expect(q.desc).toBeUndefined();
    expect(q.where).toEqual(["__name__", ">=", "1448-05"]);
    expect(q.lim).toBe(mod.HIJRI_MONTHS);
    expect(Object.keys(com.committeeData(ID).months)).toEqual(["1448-05"]);
  });
  it("not an editor: no button; and rights are per account (another account signed in later is never an editor)", async () => {
    const { mod } = await load();
    await mod.refreshHijriCommittee(ID, NOV);
    expect(mod.isHijriEditor(ID)).toBe(true);
    signIn(mod, "bob"); // the same phone, another account
    expect(mod.isHijriEditor(ID)).toBe(false);
    await mod.refreshHijriCommittee(ID, NOV);
    expect(mod.isHijriEditor(ID)).toBe(false);
    expect(mod.hijriEditors[ID]).toBeUndefined();
  });
  it("the committee document can't be read (no connection): the check is marked failed, so the sheet says so", async () => {
    const { mod } = await load();
    h.fail.top = Object.assign(new Error("Failed to get document because the client is offline."), { code: "unavailable" });
    h.fail.months = h.fail.top;
    expect(await mod.refreshHijriCommittee(ID, NOV)).toBe(false);
    expect(mod.cloud.hijriCheck[ID]).toEqual({ uid: "owner", ok: false });
    expect(mod.isHijriEditor(ID)).toBe(false);
  });
  it("signed out: the deployed rules refuse the months (quietly; the cache stays), the new ones allow them; no editor check", async () => {
    const { mod, com } = await load(null);
    com.storeCommittee(ID, [{ id: "1448-03", startDate: "2026-08-24" }], () => ({ y: 1448, m: 3, d: 1 }), 1);
    expect(await mod.refreshHijriCommittee(ID, NOV)).toBe(false);
    expect(Object.keys(com.committeeData(ID).months)).toEqual(["1448-03"]);
    h.rules = "new";
    expect(await mod.refreshHijriCommittee(ID, NOV)).toBe(true);
    expect(Object.keys(com.committeeData(ID).months).sort()).toEqual(["1448-03", "1448-05"]);
    expect(h.reads).toBe(2); // the months only, each time
  });
});

describe("saving a month start", () => {
  for (const rules of ["deployed", "new"]) {
    it(`${rules} rules: the editor's save is accepted as written, and cached here`, async () => {
      const { mod, com } = await load();
      h.rules = rules;
      await mod.refreshHijriCommittee(ID, NOV);
      await mod.saveCommitteeMonth(ID, 1448, 6, "2026-11-11", "Sighted in Chicago");
      expect(h.writes).toHaveLength(1);
      const [path, d] = h.writes[0];
      expect(path).toBe(`hijriCommittees/${ID}/months/1448-06`);
      expect(Object.keys(d).sort()).toEqual(["note", "startDate", "updatedAt", "updatedBy"]);
      expect(d).toMatchObject({ startDate: "2026-11-11", updatedBy: "owner", note: "Sighted in Chicago" });
      expect(com.committeeData(ID).months["1448-06"].startDate).toBe("2026-11-11");
    });
  }
  it("a long note is cut to the rules' 200 characters", async () => {
    const { mod } = await load();
    await mod.saveCommitteeMonth(ID, 1448, 6, "2026-11-11", "x".repeat(300));
    expect(h.writes[0][1].note).toHaveLength(200);
  });
  it("errors carry a code the sheet shows: refused (not an editor), signed out, offline (nothing sent)", async () => {
    const { mod } = await load("bob");
    await expect(mod.saveCommitteeMonth(ID, 1448, 6, "2026-11-11")).rejects.toMatchObject({ code: "permission-denied" });
    signIn(mod, null);
    await expect(mod.saveCommitteeMonth(ID, 1448, 6, "2026-11-11")).rejects.toMatchObject({ code: "unauthenticated" });
    signIn(mod, "owner"); h.online = false;
    await expect(mod.saveCommitteeMonth(ID, 1448, 6, "2026-11-11")).rejects.toMatchObject({ code: "offline" });
    expect(h.writes).toHaveLength(0);
  });
  it("no answer in time: \"timeout\" (the save never hangs); the month is stored once the write lands", async () => {
    const { mod, com } = await load();
    let open; h.hold = { promise: new Promise(r => { open = r; }) };
    await expect(mod.saveCommitteeMonth(ID, 1448, 6, "2026-11-11", "", { timeout: 20 })).rejects.toMatchObject({ code: "timeout" });
    expect(com.committeeData(ID).months["1448-06"]).toBeUndefined();
    open(); await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
    expect(h.writes).toHaveLength(1);
    expect(com.committeeData(ID).months["1448-06"].startDate).toBe("2026-11-11");
  });
});

describe("the two rule sets agree on the month write (the app's document fits both)", () => {
  it("firestore.rules (local, new) has the deployed rules' month write conditions, unchanged", () => {
    const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8").replace(/\s+/g, " ");
    // the deployed rules (git 847bd99), word for word
    for (const line of [
      "allow create, update: if request.auth != null && monthId.matches('^[0-9]{4}-(0[1-9]|1[0-2])$')",
      "&& request.auth.uid in get(/databases/$(database)/documents/hijriCommittees/$(committeeId)).data.editors",
      "&& request.resource.data.keys().hasOnly(['startDate', 'updatedBy', 'updatedAt', 'note'])",
      "&& request.resource.data.keys().hasAll(['startDate', 'updatedBy', 'updatedAt'])",
      "&& request.resource.data.startDate.matches('^[0-9]{4}-[0-9]{2}-[0-9]{2}$')",
      "&& request.resource.data.updatedBy == request.auth.uid && request.resource.data.updatedAt == request.time",
      "&& request.resource.data.get('note', '').size() <= 200;",
    ]) expect(rules).toContain(line);
  });
});

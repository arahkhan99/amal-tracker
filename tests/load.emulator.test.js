// Sync load against the Firestore emulator, with the real firestore.rules: N users syncing in the same minute
// (Fajr), the way src/cloud.js does it since Dec 2026 (main document first, years only when it changed, one batch
// with merge + increment). Also checks the Firestore behaviour the cheap change check relies on.
// Run: npm run test:load   (LOAD_USERS=2000 npm run test:load for more). Skipped in the normal `npm test` run.
// Project "demo-zad": the emulator never talks to a real Firebase project.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, collection, writeBatch, increment, serverTimestamp } from "firebase/firestore";

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const N = Number(process.env.LOAD_USERS || 300);

describe.skipIf(!emulator)("sync load (Firestore emulator)", () => {
  let env;
  beforeAll(async () => {
    const [host, port] = emulator.split(":");
    env = await initializeTestEnvironment({
      projectId: "demo-zad",
      firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host, port: Number(port) },
    });
    await env.clearFirestore();
  }, 60000);
  afterAll(async () => { await env?.cleanup(); });

  /** One sync as cloud.js does it. known: { rev, n } this phone last saw, or null. Returns what it cost. */
  async function syncOnce(db, uid, known, change) {
    let reads = 0, writes = 0;
    const mainRef = doc(db, "users", uid);
    const snap = await getDoc(mainRef); reads++;
    const m = snap.exists() ? snap.data() : null;
    const same = known && m && m.rev === known.rev && m.n === known.n;
    if (m && !same) { const ys = await getDocs(collection(db, "users", uid, "years")); reads += Math.max(1, ys.size); }
    if (!m || change) {
      const rev = Math.random().toString(36).slice(2), b = writeBatch(db);
      b.set(doc(db, "users", uid, "years", "2026"), { days: JSON.stringify({ "2026-12-24": { prayers: { Fajr: "ontime" }, u: Date.now() } }), savedAt: serverTimestamp() });
      b.set(mainRef, { state: JSON.stringify({ profile: { onboarded: true }, updatedAt: Date.now() }), updatedAt: Date.now(), savedAt: serverTimestamp(), rev, n: increment(1) }, { merge: true });
      await b.commit(); writes += 2;
      return { reads, writes, seen: { rev, n: (typeof m?.n === "number" ? m.n : 0) + 1 } };
    }
    return { reads, writes, seen: { rev: m.rev, n: m.n } };
  }

  it("merge set + increment: n counts every write, even two at once; an old-style full set drops rev and n", async () => {
    const db = env.authenticatedContext("alice").firestore();
    const a = await syncOnce(db, "alice", null, true);
    expect(a.seen.n).toBe(1);
    // two phones writing at the same moment: both increments land
    await Promise.all([syncOnce(db, "alice", a.seen, true), syncOnce(db, "alice", a.seen, true)]);
    expect((await getDoc(doc(db, "users", "alice"))).data().n).toBe(3);
    // the old app's setDoc without merge replaces the document: no rev, no n, so new phones see a change
    const { setDoc } = await import("firebase/firestore");
    await setDoc(doc(db, "users", "alice"), { state: "{}", updatedAt: 1, savedAt: serverTimestamp() });
    const d = (await getDoc(doc(db, "users", "alice"))).data();
    expect(d.n).toBeUndefined(); expect(d.rev).toBeUndefined();
    // the next new-style write starts n again at 1 with a new rev
    const again = await syncOnce(db, "alice", a.seen, true);
    expect((await getDoc(doc(db, "users", "alice"))).data().n).toBe(1);
    expect(again.seen.rev).not.toBe(a.seen.rev);
  });

  it(`${N} users syncing in the same minute: first sync, a log, then an idle open`, async () => {
    const users = Array.from({ length: N }, (_, i) => ({ uid: `load${i}`, db: env.authenticatedContext(`load${i}`).firestore(), seen: null }));
    const round = async (label, change) => {
      const t0 = Date.now(), lat = [];
      let reads = 0, writes = 0, errors = 0;
      await Promise.all(users.map(async u => {
        const s = Date.now();
        try { const r = await syncOnce(u.db, u.uid, u.seen, change); u.seen = r.seen; reads += r.reads; writes += r.writes; }
        catch (e) { errors++; }
        lat.push(Date.now() - s);
      }));
      lat.sort((a, b) => a - b);
      const out = { label, users: N, ms: Date.now() - t0, p50: lat[Math.floor(N * 0.5)], p95: lat[Math.floor(N * 0.95)], reads, writes, errors };
      console.log(`[load] ${JSON.stringify(out)}`);
      return out;
    };
    const first = await round("first sync", false);
    const log = await round("after a log", true);
    const idle = await round("idle open", false);
    expect(first.errors + log.errors + idle.errors).toBe(0);
    expect(idle.reads).toBe(N); // one read each, no writes
    expect(idle.writes).toBe(0);
    expect(log.writes).toBe(2 * N);
  }, 600000);
});

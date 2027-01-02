// Firestore security rules (firestore.rules), checked against the Firestore emulator.
// Run with `npm run test:rules`. In the normal `npm test` run there is no emulator,
// so this whole file is skipped.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, serverTimestamp, query, where, writeBatch, increment, Timestamp } from "firebase/firestore";

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const MERGE = { merge: true };

describe.skipIf(!emulator)("firestore.rules", () => {
  let env;
  const alice = () => env.authenticatedContext("alice").firestore();
  const bob = () => env.authenticatedContext("bob").firestore();
  const anon = () => env.unauthenticatedContext().firestore();
  // The shapes src/cloud.js writes. Legacy (Sep-Nov 2026 versions): the main document replaced whole, no rev or n.
  const main = { state: "{}", updatedAt: 1, savedAt: serverTimestamp() };
  // Current: set with merge, a new rev and n + 1 every write; too big to save: only savedAt, rev and n.
  const current = (rev = "m1a2b3c4d5e6f7", extra = {}) => ({ state: "{}", updatedAt: Date.now(), savedAt: serverTimestamp(), rev, n: increment(1), ...extra });
  const tooBig = (rev = "m1a2b3c4d5e6f7") => ({ savedAt: serverTimestamp(), rev, n: increment(1) });
  const year = { days: "{}", savedAt: serverTimestamp() };
  const head = (rev = "m1a2b3c4d5e6f7", extra = {}) => ({ rev, n: increment(1), savedAt: serverTimestamp(), ...extra });

  beforeAll(async () => {
    const [host, port] = emulator.split(":");
    env = await initializeTestEnvironment({
      projectId: "demo-zad",
      firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host, port: Number(port) },
    });
  });
  afterAll(async () => { await env?.cleanup(); });

  // Seed Alice's data (rules bypassed) so reads have something to find
  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db, "users/alice"), main);
      await setDoc(doc(db, "users/alice/years/2026"), year);
      await setDoc(doc(db, "other/thing"), { x: 1 });
      await setDoc(doc(db, "hijriCommittees/chc-na"), { name: "CHC", editors: ["alice"] });
      await setDoc(doc(db, "hijriCommittees/chc-na/months/1448-05"), { startDate: "2026-10-12", updatedBy: "alice", updatedAt: 1, note: "" });
    });
  });

  describe("owner", () => {
    it("can read and write users/{uid}", async () => {
      await assertSucceeds(getDoc(doc(alice(), "users/alice")));
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), { ...main, updatedAt: 2 }));
      await assertSucceeds(updateDoc(doc(alice(), "users/alice"), { updatedAt: 3 }));
    });
    it("can create users/{uid} the first time", async () => {
      await env.withSecurityRulesDisabled(ctx => deleteDoc(doc(ctx.firestore(), "users/alice")));
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), main));
    });
    it("can read, list and write users/{uid}/years/{yyyy}", async () => {
      await assertSucceeds(getDoc(doc(alice(), "users/alice/years/2026")));
      await assertSucceeds(getDocs(collection(alice(), "users/alice/years")));
      await assertSucceeds(setDoc(doc(alice(), "users/alice/years/2027"), year));
    });
    it("can save tool progress (S.tools) inside the main state document", async () => {
      const state = JSON.stringify({ settings: {}, tools: { quran: { mushaf: "indopak15", pages: { indopak15: 42 } }, hizb: { weeks: {}, khatms: 1 } } });
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), { ...main, state, updatedAt: 4 }));
      await assertFails(setDoc(doc(bob(), "users/alice"), { ...main, state, updatedAt: 5 }));
    });
    it("can delete their own documents", async () => {
      await assertSucceeds(deleteDoc(doc(alice(), "users/alice/years/2026")));
      await assertSucceeds(deleteDoc(doc(alice(), "users/alice")));
    });
    it("can delete everything in their space: years, meta/head, the main document, and anything stored before the rules were tightened", async () => {
      await env.withSecurityRulesDisabled(async ctx => {
        const db = ctx.firestore();
        await setDoc(doc(db, "users/alice/years/2026-2"), year);
        await setDoc(doc(db, "users/alice/years/2025-07"), year);
        await setDoc(doc(db, "users/alice/meta/head"), { rev: "r", n: 3, savedAt: serverTimestamp() });
        await setDoc(doc(db, "users/alice/other/x"), { junk: 1 });
      });
      await assertSucceeds(getDoc(doc(alice(), "users/alice/other/x"))); // the owner may see it (and so remove it)
      await assertFails(deleteDoc(doc(bob(), "users/alice/other/x")));
      await assertFails(deleteDoc(doc(bob(), "users/alice/meta/head")));
      for (const p of ["users/alice/years/2026", "users/alice/years/2026-2", "users/alice/years/2025-07", "users/alice/meta/head", "users/alice/other/x", "users/alice"]) {
        await assertSucceeds(deleteDoc(doc(alice(), p)));
      }
      // as account deletion and the re-split do it: a batch of deletes
      const db = alice(), b = writeBatch(db);
      b.delete(doc(db, "users/alice/years/2027")); b.delete(doc(db, "users/alice/meta/head")); b.delete(doc(db, "users/alice"));
      await assertSucceeds(b.commit());
    });
  });

  describe("users/{uid}: the main document's shapes", () => {
    const read = async () => (await getDoc(doc(alice(), "users/alice"))).data();
    it("accepts the current sync: one batch with a year, the main document (merge, new rev, n + 1) and meta/head", async () => {
      const commit = async rev => {
        const db = alice(), b = writeBatch(db);
        b.set(doc(db, "users/alice/years/2026"), { days: JSON.stringify({ "2026-12-24": { prayers: { Fajr: "ontime" } } }), savedAt: serverTimestamp() });
        b.set(doc(db, "users/alice"), current(rev), MERGE);
        b.set(doc(db, "users/alice/meta/head"), head(rev), MERGE);
        await assertSucceeds(b.commit());
      };
      await commit("rev1");
      let m = await read();
      expect(m.rev).toBe("rev1"); expect(m.n).toBe(1); expect(m.savedAt).toBeInstanceOf(Timestamp);
      await commit("rev2");
      m = await read();
      expect(m.n).toBe(2);
      expect((await getDoc(doc(alice(), "users/alice/meta/head"))).data()).toMatchObject({ rev: "rev2", n: 2 });
    });
    it("accepts the current shape as the very first write (no document yet)", async () => {
      await env.withSecurityRulesDisabled(ctx => deleteDoc(doc(ctx.firestore(), "users/alice")));
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), current(), MERGE));
    });
    it("accepts the older versions' full replace without rev and n, on top of a current document and on a new one", async () => {
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), current(), MERGE));
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), { state: "{}", updatedAt: 1763200000000, savedAt: serverTimestamp() }));
      const m = await read();
      expect(m.rev).toBeUndefined(); expect(m.n).toBeUndefined();
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), { ...main, updatedAt: 1763200000000.5 })); // a float is a number too
      await env.withSecurityRulesDisabled(ctx => deleteDoc(doc(ctx.firestore(), "users/alice")));
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), main));
    });
    it("accepts the too-big shape { savedAt, rev, n } alone, on an existing document and as the first write", async () => {
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), tooBig("big1"), MERGE));
      const m = await read();
      expect(m).toMatchObject({ state: "{}", rev: "big1", n: 1 }); // the state already there stays
      await env.withSecurityRulesDisabled(ctx => deleteDoc(doc(ctx.firestore(), "users/alice")));
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), tooBig("big2"), MERGE));
    });
    it("refuses any other key, whether set with merge, replaced whole or updated", async () => {
      await assertFails(setDoc(doc(alice(), "users/alice"), current("r", { extra: 1 }), MERGE));
      await assertFails(setDoc(doc(alice(), "users/alice"), { ...main, days: "{}" }));
      await assertFails(setDoc(doc(alice(), "users/alice"), { ...main, version: 3 }));
      await assertFails(updateDoc(doc(alice(), "users/alice"), { photo: "data:..." }));
      await assertFails(setDoc(doc(alice(), "users/alice"), { note: "x" }, MERGE));
    });
    it("refuses a state over 1,000,000 characters (and accepts exactly 1,000,000)", async () => {
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), { ...main, state: "x".repeat(1_000_000) }));
      await assertFails(setDoc(doc(alice(), "users/alice"), { ...main, state: "x".repeat(1_000_001) }));
      await assertFails(setDoc(doc(alice(), "users/alice"), current("r", { state: "y".repeat(1_000_001) }), MERGE));
    });
    it("refuses wrong types", async () => {
      const bad = [
        { state: 5 }, { state: { a: 1 } }, { state: null },
        { updatedAt: "1" }, { updatedAt: null },
        { savedAt: 5 }, { savedAt: "now" },
        { rev: 5 }, { rev: "x".repeat(65) },
        { n: -1 }, { n: 1.5 }, { n: "1" },
      ];
      for (const b of bad) await assertFails(setDoc(doc(alice(), "users/alice"), current("r", b), MERGE));
      await assertFails(setDoc(doc(alice(), "users/alice"), { ...main, state: 5 }));
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), current("x".repeat(64)), MERGE));
    });
    it("a value stored before these rules never blocks a later write; a write changing it is still checked", async () => {
      // e.g. an older version's state over the limit (it had no size check): the too-big write must still go through
      await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), "users/alice"), { state: "x".repeat(1_000_001), updatedAt: 1, savedAt: 1 }));
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), tooBig(), MERGE));
      await assertSucceeds(updateDoc(doc(alice(), "users/alice"), { updatedAt: 2 }));
      await assertFails(setDoc(doc(alice(), "users/alice"), current("r", { state: "z".repeat(1_000_001) }), MERGE));
      await assertSucceeds(setDoc(doc(alice(), "users/alice"), current("r"), MERGE)); // a state back under the limit
    });
  });

  describe("users/{uid}/years/{id}", () => {
    it("accepts a year, its halves and its months", async () => {
      for (const id of ["2026", "2026-2", "2026-01", "2026-06", "2026-10", "2026-12", "1999"]) {
        await assertSucceeds(setDoc(doc(alice(), `users/alice/years/${id}`), year));
      }
      await assertSucceeds(setDoc(doc(alice(), "users/alice/years/2026"), { days: "{}" })); // savedAt is optional
    });
    it("refuses any other id", async () => {
      for (const id of ["2026-13", "2026-3", "2026-1", "2026-00", "2026-02-01", "abc", "20261", "226", "2026-", "2026-2x", "x2026"]) {
        await assertFails(setDoc(doc(alice(), `users/alice/years/${id}`), year));
      }
    });
    it("refuses another key, no days, days that is not a string or over 1,000,000 characters, and a savedAt that is not a timestamp", async () => {
      await assertFails(setDoc(doc(alice(), "users/alice/years/2026"), { ...year, extra: 1 }));
      await assertFails(setDoc(doc(alice(), "users/alice/years/2026"), { ...year, state: "{}" }));
      await assertFails(setDoc(doc(alice(), "users/alice/years/2026"), { savedAt: serverTimestamp() }));
      await assertFails(setDoc(doc(alice(), "users/alice/years/2026"), { days: { "2026-01-01": {} }, savedAt: serverTimestamp() }));
      await assertFails(setDoc(doc(alice(), "users/alice/years/2026"), { days: "x".repeat(1_000_001), savedAt: serverTimestamp() }));
      await assertSucceeds(setDoc(doc(alice(), "users/alice/years/2026"), { days: "x".repeat(1_000_000), savedAt: serverTimestamp() }));
      await assertFails(setDoc(doc(alice(), "users/alice/years/2026"), { days: "{}", savedAt: 5 }));
      await assertFails(updateDoc(doc(alice(), "users/alice/years/2026"), { extra: 1 }));
    });
  });

  describe("users/{uid}/meta/head and everything else under users/{uid}", () => {
    it("meta/head: { rev, n: increment(1), savedAt } with merge, read back by the owner", async () => {
      await assertSucceeds(setDoc(doc(alice(), "users/alice/meta/head"), head("a1"), MERGE));
      await assertSucceeds(setDoc(doc(alice(), "users/alice/meta/head"), head("a2"), MERGE));
      const h = await getDoc(doc(alice(), "users/alice/meta/head"));
      expect(h.data()).toMatchObject({ rev: "a2", n: 2 });
      await assertFails(getDoc(doc(bob(), "users/alice/meta/head")));
      await assertFails(setDoc(doc(bob(), "users/alice/meta/head"), head("b"), MERGE));
      await assertFails(getDoc(doc(anon(), "users/alice/meta/head")));
    });
    it("meta/head: refuses other keys, missing rev or n, and wrong types", async () => {
      const ref = doc(alice(), "users/alice/meta/head");
      await assertFails(setDoc(ref, head("r", { state: "{}" }), MERGE));
      await assertFails(setDoc(ref, { n: increment(1), savedAt: serverTimestamp() }, MERGE));
      await assertFails(setDoc(ref, { rev: "r", savedAt: serverTimestamp() }, MERGE));
      await assertFails(setDoc(ref, head("x".repeat(65)), MERGE));
      await assertFails(setDoc(ref, head(5), MERGE));
      await assertFails(setDoc(ref, head("r", { n: "1" }), MERGE));
      await assertFails(setDoc(ref, head("r", { n: -1 }), MERGE));
      await assertFails(setDoc(ref, head("r", { savedAt: 5 }), MERGE));
    });
    it("refuses any other meta document, subcollection or deeper document", async () => {
      await assertFails(setDoc(doc(alice(), "users/alice/meta/tail"), head(), MERGE));
      await assertFails(setDoc(doc(alice(), "users/alice/meta/head2"), head()));
      await assertFails(setDoc(doc(alice(), "users/alice/other/x"), { x: 1 }));
      await assertFails(setDoc(doc(alice(), "users/alice/other/x"), { x: 1 }, MERGE));
      await assertFails(setDoc(doc(alice(), "users/alice/days/2026-01-01"), { prayers: {} }));
      await assertFails(setDoc(doc(alice(), "users/alice/years/2026/deep/x"), { x: 1 }));
      await assertFails(setDoc(doc(alice(), "users/alice/meta/head/deep/x"), { x: 1 }));
      await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), "users/alice/other/x"), { junk: 1 }));
      await assertFails(updateDoc(doc(alice(), "users/alice/other/x"), { junk: 2 })); // nor change what is there
    });
  });

  describe("another signed-in user", () => {
    it("cannot read someone else's documents", async () => {
      await assertFails(getDoc(doc(bob(), "users/alice")));
      await assertFails(getDoc(doc(bob(), "users/alice/years/2026")));
      await assertFails(getDocs(collection(bob(), "users/alice/years")));
    });
    it("cannot write, overwrite or delete them", async () => {
      await assertFails(setDoc(doc(bob(), "users/alice"), main));
      await assertFails(updateDoc(doc(bob(), "users/alice"), { updatedAt: 9 }));
      await assertFails(setDoc(doc(bob(), "users/alice/years/2027"), year));
      await assertFails(deleteDoc(doc(bob(), "users/alice")));
      await assertFails(deleteDoc(doc(bob(), "users/alice/years/2026")));
    });
    it("cannot list all users", async () => {
      await assertFails(getDocs(collection(bob(), "users")));
    });
  });

  describe("signed out", () => {
    it("cannot read or write any user's data", async () => {
      await assertFails(getDoc(doc(anon(), "users/alice")));
      await assertFails(getDoc(doc(anon(), "users/alice/years/2026")));
      await assertFails(getDocs(collection(anon(), "users")));
      await assertFails(setDoc(doc(anon(), "users/alice"), main));
      await assertFails(setDoc(doc(anon(), "users/alice/years/2027"), year));
      await assertFails(setDoc(doc(anon(), "users/nobody"), main));
    });
  });

  describe("hijriCommittees", () => {
    const month = (uid, extra = {}) => ({ startDate: "2026-11-11", updatedBy: uid, updatedAt: serverTimestamp(), note: "sighted", ...extra });
    it("any signed-in user can read a committee and its months", async () => {
      await assertSucceeds(getDoc(doc(bob(), "hijriCommittees/chc-na")));
      await assertSucceeds(getDoc(doc(bob(), "hijriCommittees/chc-na/months/1448-05")));
      await assertSucceeds(getDocs(collection(bob(), "hijriCommittees/chc-na/months")));
    });
    it("signed-out users can read the months (public) but not the committee document (its editors)", async () => {
      await assertFails(getDoc(doc(anon(), "hijriCommittees/chc-na")));
      await assertSucceeds(getDocs(collection(anon(), "hijriCommittees/chc-na/months")));
    });
    it("an editor can add and change a month", async () => {
      await assertSucceeds(setDoc(doc(alice(), "hijriCommittees/chc-na/months/1448-06"), month("alice")));
      await assertSucceeds(setDoc(doc(alice(), "hijriCommittees/chc-na/months/1448-05"), month("alice", { startDate: "2026-10-13" })));
    });
    it("a non-editor cannot write a month", async () => {
      await assertFails(setDoc(doc(bob(), "hijriCommittees/chc-na/months/1448-06"), month("bob")));
      await assertFails(setDoc(doc(bob(), "hijriCommittees/chc-na/months/1448-05"), month("bob")));
      await assertFails(deleteDoc(doc(bob(), "hijriCommittees/chc-na/months/1448-05")));
    });
    it("signed-out users cannot write a month", async () => {
      await assertFails(setDoc(doc(anon(), "hijriCommittees/chc-na/months/1448-06"), month("alice")));
    });
    it("nobody can edit the committee document or its editors list from the app", async () => {
      await assertFails(setDoc(doc(alice(), "hijriCommittees/chc-na"), { name: "CHC", editors: ["alice", "bob"] }));
      await assertFails(setDoc(doc(bob(), "hijriCommittees/chc-na"), { name: "CHC", editors: ["bob"] }));
    });
    it("a committee with no editors list, or that does not exist, accepts no writes", async () => {
      await assertFails(setDoc(doc(alice(), "hijriCommittees/ghost/months/1448-06"), month("alice")));
    });
    it("rejects malformed months even from an editor", async () => {
      await assertFails(setDoc(doc(alice(), "hijriCommittees/chc-na/months/1448-13"), month("alice")));
      await assertFails(setDoc(doc(alice(), "hijriCommittees/chc-na/months/1448-06"), month("alice", { startDate: "tomorrow" })));
      await assertFails(setDoc(doc(alice(), "hijriCommittees/chc-na/months/1448-06"), month("alice", { updatedBy: "bob" })));
      await assertFails(setDoc(doc(alice(), "hijriCommittees/chc-na/months/1448-06"), month("alice", { extra: 1 })));
    });
  });

  describe("feedback", () => {
    const fb = (uid, extra = {}) => ({ type: "content", message: "The page number looks wrong.", itemId: "hadith:H45", itemTitle: "Hadith H45 · More pleased than the traveller",
      parts: ["source"], email: "a@b.co", appVersion: "2026.11.15", platform: "android", device: "Android 15 · Pixel 8", createdAt: serverTimestamp(), uid, ...extra });
    const seed = () => env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), "feedback/a1"), { type: "idea", message: "hi", createdAt: 1, uid: "alice" });
      await setDoc(doc(ctx.firestore(), "feedback/b1"), { type: "idea", message: "hi", createdAt: 1, uid: "bob" });
    });
    it("a signed-in user can send feedback as themselves, with or without the optional fields", async () => {
      await assertSucceeds(setDoc(doc(alice(), "feedback/n1"), fb("alice")));
      await assertSucceeds(setDoc(doc(alice(), "feedback/n2"), { type: "idea", message: "x", createdAt: serverTimestamp(), uid: "alice" }));
    });
    it("signed-out users cannot send (they use the email app)", async () => {
      await assertFails(setDoc(doc(anon(), "feedback/n1"), fb("alice")));
    });
    it("rejects another uid, unknown fields, bad types and oversized values", async () => {
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("bob")));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { extra: 1 })));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { type: "spam" })));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { message: "" })));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { message: "x".repeat(2001) })));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { itemId: "H45" })));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { itemTitle: "x".repeat(161) })));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { parts: ["log"] })));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { platform: "windows" })));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { device: "x".repeat(81) })));
      await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", { createdAt: 5 })));
    });
    it("rejects shapes the app never sends", async () => {
      const bad = [
        { parts: ["source", "source"] },                                              // a part twice
        { parts: ["arabic", "qtext", "translit", "translation", "source", "text", "layout"] }, // more than 6
        { parts: "source" },
        { itemId: "hadith:" }, { itemId: "hadith:" + "x".repeat(33) }, { itemId: 45 },
        { email: "not-an-email" }, { email: "a b@c.co" }, { email: "a@b" }, { email: 5 }, { email: "" },
        { appVersion: "x".repeat(21) }, { appVersion: 2026 },
        { platform: 5 }, { platform: "" },
        { device: 5 }, { itemTitle: 5 }, { message: 5 }, { uid: null },
      ];
      for (const b of bad) await assertFails(setDoc(doc(alice(), "feedback/n1"), fb("alice", b)));
      // the item's title and parts come only with the item
      const { itemId: _i, ...noItem } = fb("alice");
      await assertFails(setDoc(doc(alice(), "feedback/n1"), noItem));
      const { itemId: _j, itemTitle: _t, ...partsOnly } = fb("alice");
      await assertFails(setDoc(doc(alice(), "feedback/n1"), partsOnly));
      const { itemId: _k, parts: _p, ...titleOnly } = fb("alice");
      await assertFails(setDoc(doc(alice(), "feedback/n1"), titleOnly));
      const { itemId: _l, itemTitle: _u, parts: _q, ...neither } = fb("alice");
      await assertSucceeds(setDoc(doc(alice(), "feedback/n1"), neither));
    });
    it("counts characters, not bytes: a 2,000-character Arabic message and a full row of emoji are accepted", async () => {
      await assertSucceeds(setDoc(doc(alice(), "feedback/n1"), fb("alice", { message: "ب".repeat(2000), itemTitle: "ح".repeat(160) })));
      await assertSucceeds(setDoc(doc(alice(), "feedback/n2"), fb("alice", { message: "😀".repeat(1000) }))); // 2000 UTF-16 units, like feedback.js clip
      await assertSucceeds(setDoc(doc(alice(), "feedback/n3"), fb("alice", { parts: ["arabic", "qtext", "translit", "translation", "source", "text"] })));
    });
    it("an attached screenshot: a JPEG data URL within the cap (Report a problem)", async () => {
      const shot = n => "data:image/jpeg;base64," + "A".repeat(n);
      await assertSucceeds(setDoc(doc(alice(), "feedback/s1"), fb("alice", { screenshot: shot(1000) + "==" })));
      await assertSucceeds(setDoc(doc(alice(), "feedback/s2"), fb("alice", { screenshot: shot(350000 - 23) }))); // the whole cap
      await assertSucceeds(setDoc(doc(alice(), "feedback/s3"), fb("alice", { itemId: "screen:tools.quran", itemTitle: "Read → Qurʾān", parts: [], type: "bug", screenshot: shot(400) })));
      for (const bad of [shot(350000 - 22), "data:image/png;base64,AAAA", "AAAA", "data:image/jpeg;base64,AA AA", "data:image/jpeg;base64,", 5, null])
        await assertFails(setDoc(doc(alice(), "feedback/s9"), fb("alice", { screenshot: bad })));
    });
    it("nobody can change feedback once sent", async () => {
      await seed();
      await assertFails(updateDoc(doc(alice(), "feedback/a1"), { message: "changed" }));
      await assertFails(setDoc(doc(alice(), "feedback/a1"), fb("alice")));
    });
    it("the sender can read and delete only their own (for Delete account)", async () => {
      await seed();
      await assertSucceeds(getDocs(query(collection(alice(), "feedback"), where("uid", "==", "alice"))));
      await assertFails(getDocs(collection(alice(), "feedback")));
      await assertFails(getDoc(doc(alice(), "feedback/b1")));
      await assertFails(deleteDoc(doc(alice(), "feedback/b1")));
      await assertFails(getDoc(doc(anon(), "feedback/a1")));
      await assertSucceeds(deleteDoc(doc(alice(), "feedback/a1")));
    });
  });

  describe("everything else", () => {
    it("is closed, even to signed-in users", async () => {
      await assertFails(getDoc(doc(alice(), "other/thing")));
      await assertFails(setDoc(doc(alice(), "other/new"), { x: 1 }));
      await assertFails(getDocs(collection(alice(), "other")));
      await assertFails(setDoc(doc(alice(), "alice/data"), { x: 1 }));
      await assertFails(getDoc(doc(anon(), "other/thing")));
    });
  });
});

// Cloud Functions: deleting a user's cloud data (functions/lib.js) against an in-memory Firestore and Auth.
// functions/lib.js imports nothing from Firebase, so this runs without functions/node_modules.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { deleteUserData, sweepOrphans, validUid, FEEDBACK_BATCH, MIN_FOR_SHARE } from "../functions/lib.js";

/* ---------- fakes: only what lib.js uses of the Admin SDK ---------- */
function fakeDb(seed = {}) {
  const docs = new Map(Object.entries(seed)); // "users/u1/years/2026" -> data
  const commits = []; // size of each committed batch
  const depth = p => p.split("/").length;
  const doc = path => ({
    id: path.split("/").pop(), path,
    collection: name => collection(`${path}/${name}`),
  });
  const query = (path, filters, max) => ({
    where: (field, op, value) => { if (op !== "==") throw new Error("fake: only =="); return query(path, [...filters, [field, value]], max); },
    limit: n => query(path, filters, n),
    async get() {
      const hits = [...docs.keys()]
        .filter(p => p.startsWith(path + "/") && depth(p) === depth(path) + 1)
        .filter(p => filters.every(([f, v]) => docs.get(p)[f] === v))
        .slice(0, max ?? Infinity)
        .map(p => ({ id: doc(p).id, ref: doc(p), data: () => docs.get(p) }));
      return { empty: hits.length === 0, size: hits.length, docs: hits };
    },
  });
  const collection = path => ({
    ...query(path, [], undefined),
    doc: id => doc(`${path}/${id}`),
    // Like the Admin SDK: also lists "missing" documents that only have subcollections
    async listDocuments() {
      const ids = new Set();
      for (const p of docs.keys()) if (p.startsWith(path + "/")) ids.add(p.slice(path.length + 1).split("/")[0]);
      return [...ids].map(id => doc(`${path}/${id}`));
    },
  });
  const db = {
    docs, commits,
    collection,
    async recursiveDelete(ref) {
      for (const p of [...docs.keys()]) if (p === ref.path || p.startsWith(ref.path + "/")) docs.delete(p);
    },
    batch() {
      const dels = [];
      return {
        delete: ref => { dels.push(ref.path); },
        async commit() {
          if (dels.length > 500) throw new Error("fake: a batch takes at most 500 writes");
          for (const p of dels) docs.delete(p);
          commits.push(dels.length);
        },
      };
    },
  };
  return db;
}

function fakeAuth(uids, { getUsersLies = [] } = {}) {
  const users = new Set(uids);
  const calls = [];
  return {
    calls,
    async getUsers(ids) {
      if (ids.length > 100) throw new Error("fake: at most 100 identifiers");
      calls.push(ids.length);
      return {
        users: ids.filter(i => users.has(i.uid) && !getUsersLies.includes(i.uid)).map(i => ({ uid: i.uid })),
        notFound: ids.filter(i => !users.has(i.uid) || getUsersLies.includes(i.uid)),
      };
    },
    async getUser(uid) {
      if (users.has(uid)) return { uid };
      throw Object.assign(new Error("no user"), { code: "auth/user-not-found" });
    },
  };
}

/** One user's data as the app stores it (src/cloud.js), plus `feedback` feedback documents. */
function userData(uid, { main = true, feedback = 1 } = {}) {
  const d = {};
  if (main) d[`users/${uid}`] = { state: "{}", updatedAt: 1, rev: "r", n: 3 };
  d[`users/${uid}/years/2026`] = { days: "{}" };
  d[`users/${uid}/years/2027-01`] = { days: "{}" };
  d[`users/${uid}/meta/head`] = { rev: "r", n: 3 };
  for (let i = 0; i < feedback; i++) d[`feedback/${uid}-fb${i}`] = { uid, type: "idea", message: "salam" };
  return d;
}
const paths = db => [...db.docs.keys()].sort();
const has = (db, uid) => paths(db).some(p => p.startsWith(`users/${uid}/`) || p === `users/${uid}` || db.docs.get(p).uid === uid);

describe("functions/lib.js", () => {
  it("imports nothing from Firebase", () => {
    const src = readFileSync(new URL("../functions/lib.js", import.meta.url), "utf8");
    expect(src).not.toMatch(/\bimport\b[^;]*["']firebase/);
    expect(src).not.toMatch(/require\(/);
  });
});

describe("deleteUserData", () => {
  it("deletes users/{uid} with years and meta/head, and only that uid's feedback", async () => {
    const db = fakeDb({ ...userData("u1", { feedback: 3 }), ...userData("u2", { feedback: 2 }), "hijriCommittees/chc": { editors: [] } });
    const res = await deleteUserData(db, "u1");
    expect(res).toEqual({ feedback: 3 });
    expect(has(db, "u1")).toBe(false);
    expect(paths(db)).toEqual(Object.keys({ ...userData("u2", { feedback: 2 }), "hijriCommittees/chc": 0 }).sort());
  });

  it("deletes a main document that is missing (only subcollections left)", async () => {
    const db = fakeDb({ ...userData("u1", { main: false, feedback: 0 }), ...userData("u2") });
    await deleteUserData(db, "u1");
    expect(has(db, "u1")).toBe(false);
    expect(has(db, "u2")).toBe(true);
  });

  it(`deletes more than ${FEEDBACK_BATCH} feedback documents in batches of at most ${FEEDBACK_BATCH}`, async () => {
    const db = fakeDb({ ...userData("u1", { feedback: 950 }), ...userData("u2", { feedback: 5 }) });
    const res = await deleteUserData(db, "u1");
    expect(res.feedback).toBe(950);
    expect(db.commits).toEqual([400, 400, 150]);
    expect(has(db, "u1")).toBe(false);
    expect(paths(db).filter(p => p.startsWith("feedback/"))).toHaveLength(5);
  });

  it("stops after exactly a full batch once nothing is left", async () => {
    const db = fakeDb(userData("u1", { feedback: FEEDBACK_BATCH }));
    expect((await deleteUserData(db, "u1")).feedback).toBe(FEEDBACK_BATCH);
    expect(db.commits).toEqual([FEEDBACK_BATCH]);
  });

  it("is harmless to run again or for a uid with nothing stored", async () => {
    const db = fakeDb(userData("u2"));
    expect(await deleteUserData(db, "nobody")).toEqual({ feedback: 0 });
    expect(await deleteUserData(db, "nobody")).toEqual({ feedback: 0 });
    expect(has(db, "u2")).toBe(true);
  });

  it("refuses ids that are not a single document id, deleting nothing", async () => {
    const db = fakeDb({ ...userData("u1"), "users/u1/years/x": { days: "{}" } });
    const before = paths(db);
    for (const bad of ["", "u1/years", ".", "..", "__x__", "x".repeat(129), null, undefined, 42]) {
      await expect(deleteUserData(db, bad)).rejects.toThrow(/valid uid/);
    }
    expect(paths(db)).toEqual(before);
    expect(validUid("u1")).toBe(true);
    expect(validUid("x".repeat(128))).toBe(true);
  });

  it("still deletes the feedback when the user documents fail, then rejects without naming paths", async () => {
    const db = fakeDb(userData("u1", { feedback: 2 }));
    db.recursiveDelete = async () => { throw Object.assign(new Error("failed at users/u1/years/2026"), { code: 14 }); };
    const err = await deleteUserData(db, "u1").catch(e => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe(14);
    expect(err.message).not.toContain("u1");
    expect(paths(db).filter(p => p.startsWith("feedback/"))).toEqual([]);
  });

  it("logs counts only", async () => {
    const db = fakeDb(userData("secret-uid", { feedback: 2 }));
    const logs = [];
    await deleteUserData(db, "secret-uid", { log: (...a) => logs.push(a) });
    expect(logs).toEqual([["user data deleted", { feedback: 2 }]]);
  });
});

describe("sweepOrphans", () => {
  it("deletes only the data of uids Auth no longer has, including missing main documents", async () => {
    const db = fakeDb({
      ...userData("live1"), ...userData("gone1", { feedback: 2 }), ...userData("gone2", { main: false }),
      ...userData("live2", { main: false }), "feedback/x": { uid: "live1", message: "hi" },
    });
    const auth = fakeAuth(["live1", "live2", "someoneElse"]);
    const stats = await sweepOrphans(db, auth, { pageSize: 2 });
    expect(stats).toMatchObject({ listed: 4, checked: 4, missing: 2, deleted: 2, kept: 0, failed: 0, capped: false, stopped: false });
    expect(has(db, "gone1")).toBe(false);
    expect(has(db, "gone2")).toBe(false);
    expect(has(db, "live1")).toBe(true);
    expect(has(db, "live2")).toBe(true);
    expect(db.docs.has("feedback/x")).toBe(true);
    expect(auth.calls).toEqual([2, 2]); // pageSize respected
  });

  it("checks Auth in batches of at most 100", async () => {
    const seed = {};
    for (let i = 0; i < 250; i++) seed[`users/u${i}`] = { state: "{}" };
    const auth = fakeAuth(Object.keys(seed).map(p => p.split("/")[1]));
    const stats = await sweepOrphans(fakeDb(seed), auth, { pageSize: 500 });
    expect(auth.calls).toEqual([100, 100, 50]);
    expect(stats).toMatchObject({ checked: 250, missing: 0, deleted: 0 });
  });

  it("never deletes a uid that Auth still has, even if getUsers reports it not found", async () => {
    const db = fakeDb({ ...userData("live1"), ...userData("gone1") });
    const stats = await sweepOrphans(db, fakeAuth(["live1"], { getUsersLies: ["live1"] }));
    expect(stats).toMatchObject({ missing: 2, deleted: 1, kept: 1 });
    expect(has(db, "live1")).toBe(true);
    expect(has(db, "gone1")).toBe(false);
  });

  it("keeps the data when Auth answers with any other error", async () => {
    const db = fakeDb(userData("gone1"));
    const auth = fakeAuth([]);
    auth.getUser = async () => { throw Object.assign(new Error("quota"), { code: "auth/internal-error" }); };
    expect(await sweepOrphans(db, auth)).toMatchObject({ missing: 1, deleted: 0, kept: 1 });
    expect(has(db, "gone1")).toBe(true);
  });

  it("deletes nothing when Auth itself fails", async () => {
    const db = fakeDb(userData("gone1"));
    const auth = fakeAuth([]);
    auth.getUsers = async () => { throw new Error("unavailable"); };
    await expect(sweepOrphans(db, auth)).rejects.toThrow("unavailable");
    expect(has(db, "gone1")).toBe(true);
  });

  it("deletes nothing when most of the users are missing from Auth (wrong project?)", async () => {
    const seed = {};
    for (let i = 0; i < MIN_FOR_SHARE + 10; i++) seed[`users/u${i}`] = { state: "{}" };
    const db = fakeDb(seed);
    const stats = await sweepOrphans(db, fakeAuth(["u0", "u1", "u2"]));
    expect(stats).toMatchObject({ stopped: true, deleted: 0, missing: MIN_FOR_SHARE + 7 });
    expect(db.docs.size).toBe(MIN_FOR_SHARE + 10);
  });

  it("deletes at most maxDeletes users per run", async () => {
    const seed = {};
    for (let i = 0; i < 10; i++) Object.assign(seed, userData(`gone${i}`, { feedback: 0 }));
    const db = fakeDb(seed);
    const stats = await sweepOrphans(db, fakeAuth([]), { maxDeletes: 3 });
    expect(stats).toMatchObject({ missing: 10, deleted: 3, capped: true, stopped: false });
    expect(new Set(paths(db).map(p => p.split("/")[1])).size).toBe(7);
  });

  it("counts a failed delete and goes on with the others", async () => {
    const db = fakeDb({ ...userData("gone1"), ...userData("gone2") });
    const real = db.recursiveDelete;
    db.recursiveDelete = async ref => { if (ref.id === "gone1") throw new Error("boom"); return real(ref); };
    const stats = await sweepOrphans(db, fakeAuth([]));
    expect(stats).toMatchObject({ deleted: 1, failed: 1 });
    expect(has(db, "gone2")).toBe(false);
  });

  it("skips ids that are not valid uids and logs counts only, never a uid", async () => {
    const db = fakeDb({ ...userData("gone-secret"), ...userData("live-secret"), ["users/__x__"]: { state: "{}" } });
    const logs = [];
    const stats = await sweepOrphans(db, fakeAuth(["live-secret"]), { log: (...a) => logs.push(a) });
    expect(stats).toMatchObject({ listed: 3, skipped: 1, checked: 2, deleted: 1 });
    expect(db.docs.has("users/__x__")).toBe(true);
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toMatch(/secret|__x__/);
  });
});

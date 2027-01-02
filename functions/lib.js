/*
 * What the Cloud Functions do (index.js wires them up), kept free of any Firebase import so the tests
 * (tests/functions-delete.test.js) run it against in-memory fakes. `db` is an Admin SDK Firestore, `auth` an Admin SDK Auth.
 *
 * What Zad stores for a user (src/cloud.js):
 *   users/{uid}               main document
 *   users/{uid}/years/{id}    the daily logs
 *   users/{uid}/meta/head     the change check { rev, n, savedAt }
 *   feedback/{autoId}         feedback they sent, with uid == theirs
 *
 * Logging: counts only. Never a uid, name, email or anything from the tracker.
 */

/** Feedback documents deleted per batch (a batch takes up to 500 writes). */
export const FEEDBACK_BATCH = 400;
/** auth.getUsers takes at most 100 identifiers. */
export const AUTH_BATCH = 100;
/** sweepOrphans: at most this many users' data deleted per run. */
export const MAX_DELETES = 100;
/** sweepOrphans deletes nothing when more than this share of the uids it checked is missing from Auth (once it
 *  checked at least MIN_FOR_SHARE): that looks like the wrong project or Auth instance, not deleted accounts. */
export const MAX_MISSING_SHARE = 0.5;
export const MIN_FOR_SHARE = 20;

const noop = () => {};

/** A Firebase Auth uid that is also a safe single document id (uids are 1-128 characters; no "/" so the path can't
 *  reach another document, no "." / ".." / "__x__" which Firestore reserves). */
export function validUid(uid) {
  return typeof uid === "string" && uid.length > 0 && uid.length <= 128 && !uid.includes("/")
    && uid !== "." && uid !== ".." && !/^__.*__$/.test(uid);
}

/** The error to throw: its code and the step only, because Firestore's own messages can name document paths. */
function cleanError(step, e) {
  const code = e?.code != null ? ` (${e.code})` : "";
  return Object.assign(new Error(`deleteUserData: ${step} failed${code}`), { code: e?.code });
}

/**
 * Delete everything Zad stores for `uid`: users/{uid} with all its subcollections (years, meta and anything else),
 * and every feedback document with that uid. Safe to run again, and for a uid with nothing stored. Both parts are
 * always tried; if either fails it rejects afterwards (so a retry finishes the job). Resolves to { feedback } (the
 * number of feedback documents deleted).
 */
export async function deleteUserData(db, uid, { log = noop } = {}) {
  if (!validUid(uid)) throw new Error("deleteUserData: not a valid uid");
  const [user, fb] = await Promise.allSettled([
    // Also deletes a "missing" users/{uid} (no main document, only subcollections)
    db.recursiveDelete(db.collection("users").doc(uid)),
    deleteFeedback(db, uid),
  ]);
  if (user.status === "rejected") throw cleanError("users", user.reason);
  if (fb.status === "rejected") throw cleanError("feedback", fb.reason);
  log("user data deleted", { feedback: fb.value });
  return { feedback: fb.value };
}

/** Delete feedback/* where uid == uid, FEEDBACK_BATCH at a time until none is left. Resolves to the count. */
async function deleteFeedback(db, uid) {
  let count = 0;
  for (;;) {
    const snap = await db.collection("feedback").where("uid", "==", uid).limit(FEEDBACK_BATCH).get();
    if (snap.empty) return count;
    const batch = db.batch();
    for (const d of snap.docs) batch.delete(d.ref);
    await batch.commit();
    count += snap.size;
    if (snap.size < FEEDBACK_BATCH) return count;
  }
}

/** True only when Auth says this uid doesn't exist. Any other answer (the user, another error) keeps the data. */
async function goneFromAuth(auth, uid) {
  try { await auth.getUser(uid); return false; }
  catch (e) { return e?.code === "auth/user-not-found"; }
}

/**
 * The backstop for the delete trigger: find users/{uid} (including "missing" main documents that only have
 * subcollections) whose uid no longer exists in Firebase Auth, and delete that data with deleteUserData.
 * This covers a trigger that failed for good, data re-uploaded by another phone after the account was deleted
 * (its sign-in token stays valid for up to an hour), and accounts deleted before the trigger was deployed.
 * Safe by design: a uid is deleted only when auth.getUsers listed it as not found AND auth.getUser then fails with
 * auth/user-not-found. At most `maxDeletes` users per run; nothing at all when too many are missing (see
 * MAX_MISSING_SHARE). Resolves to counts: { listed, checked, skipped, missing, deleted, kept, failed, capped, stopped }.
 */
export async function sweepOrphans(db, auth, {
  log = noop, pageSize = AUTH_BATCH, maxDeletes = MAX_DELETES, maxMissingShare = MAX_MISSING_SHARE,
} = {}) {
  const size = Math.max(1, Math.min(AUTH_BATCH, Math.floor(pageSize) || AUTH_BATCH));
  const refs = await db.collection("users").listDocuments();
  const uids = [...new Set(refs.map(r => r.id))];
  const valid = uids.filter(validUid);
  const stats = { listed: refs.length, checked: 0, skipped: uids.length - valid.length, missing: 0, deleted: 0,
    kept: 0, failed: 0, capped: false, stopped: false };

  const missing = [];
  for (let i = 0; i < valid.length; i += size) {
    const chunk = valid.slice(i, i + size);
    const asked = new Set(chunk);
    const res = await auth.getUsers(chunk.map(uid => ({ uid })));
    for (const id of res?.notFound || []) if (asked.has(id?.uid)) { missing.push(id.uid); asked.delete(id.uid); }
    stats.checked += chunk.length;
  }
  stats.missing = missing.length;

  if (stats.checked >= MIN_FOR_SHARE && missing.length > stats.checked * maxMissingShare) {
    stats.stopped = true;
    log("sweep stopped, nothing deleted: too many users missing from Auth", stats);
    return stats;
  }

  const todo = missing.slice(0, Math.max(0, maxDeletes));
  stats.capped = missing.length > todo.length;
  for (const uid of todo) {
    if (!(await goneFromAuth(auth, uid))) { stats.kept++; continue; }
    try { await deleteUserData(db, uid); stats.deleted++; }
    catch (e) { stats.failed++; }
  }
  log("sweep done", stats);
  return stats;
}

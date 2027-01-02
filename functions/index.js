/*
 * Zad's Cloud Functions (what they do and how to deploy them: README.md; the logic is in lib.js).
 *
 *  deleteUserDataOnAuthDelete  When a Firebase Auth account is deleted (in the app, in the Firebase console or with
 *                              the Admin SDK), deletes users/{uid} with all its subcollections and the feedback that
 *                              uid sent. Also finishes an in-app deletion (src/cloud.js deleteAccount) that stopped
 *                              halfway. Retried on failure (deleting again is harmless).
 *  sweepDeletedUsers           Weekly backstop: deletes data under users/ whose uid no longer exists in Auth.
 *
 * The delete trigger is 1st gen (firebase-functions/v1 auth.user().onDelete), the generally available one. The 2nd gen
 * onUserDeleted (firebase-functions/v2/identity) exists but is still a Preview (no SLA) as of firebase-functions 7.4.1.
 * 1st gen runs Node.js 22 at most, so this whole codebase stays on Node.js 22 (package.json engines).
 */
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import * as logger from "firebase-functions/logger";
import * as v1 from "firebase-functions/v1";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { deleteUserData, sweepOrphans, validUid } from "./lib.js";

// The Firestore database is in nam5 (United States multi-region, docs/privacy-answers.md); us-central1 is in it.
const REGION = "us-central1";

/** Admin SDK instances, created on first use (so loading this file needs no credentials). */
function admin() {
  const app = getApps()[0] ?? initializeApp();
  return { db: getFirestore(app), auth: getAuth(app) };
}

const log = (message, counts) => logger.info(message, counts);

export const deleteUserDataOnAuthDelete = v1
  .region(REGION)
  .runWith({ timeoutSeconds: 300, memory: "256MB", failurePolicy: true })
  .auth.user()
  .onDelete(async user => {
    // Not a possible document id (the app's sign-ins never make one), so nothing can be stored under it; retrying
    // would only fail again
    if (!validUid(user.uid)) { logger.warn("user data delete skipped: uid is not a document id"); return; }
    const { db } = admin();
    try {
      await deleteUserData(db, user.uid, { log });
    } catch (e) {
      logger.error("user data delete failed, will retry", { code: e?.code ?? null });
      throw e; // lib.js errors carry no paths or uids; throwing makes Cloud Functions retry
    }
  });

export const sweepDeletedUsers = onSchedule({
  schedule: "30 3 * * 1", // Mondays 03:30 UTC
  timeZone: "Etc/UTC",
  region: REGION,
  memory: "256MiB",
  timeoutSeconds: 540,
  retryCount: 0, // the next run tries again
  maxInstances: 1,
}, async () => {
  const { db, auth } = admin();
  const stats = await sweepOrphans(db, auth, { log });
  if (stats.failed || stats.stopped || stats.capped) logger.warn("sweep needs a look", stats);
});

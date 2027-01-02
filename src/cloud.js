/*
 * Cloud backup & sync (Android app and the web version): Google or Apple sign-in (after explicit consent), then the whole tracker is stored in the
 * user's own Firestore space:
 *   users/{uid}             everything except daily logs (profile, settings, amal list, qada)
 *   users/{uid}/years/{yyyy} that year's daily logs
 * Splitting by year keeps every document far below Firestore's 1 MB limit.
 * Sync = pull, merge (store.mergeStates), apply locally, push what changed.
 *
 * Cheap change check (Dec 2026): every write of this app version goes out as one batch with the main document, which
 * gets a fresh random `rev` and a server-side counter `n` (increment). This phone remembers the rev and n it last saw
 * (SEEN_KEY). A sync reads the main document first and reads the year documents only when rev or n differ, so a
 * sync where nothing changed elsewhere costs one read. n catches two phones writing at the same moment (each one's
 * own rev is then followed by a higher n than it expects). An older app version replaces the main document without
 * rev and n, which always counts as a change. What the check can't see (an older version writing a year alone) is
 * caught by a full read at least once a day, after a restore or reset on this phone (store.markFullSync), when this
 * phone's saved state is older than what it last synced, and when a year has fewer days here than in the cloud.
 * Main is always read before the years, so a write landing in between only costs another read. A restore or reset
 * during a sync stops that sync before it writes and starts a full one. Writes go in commits under 8 MiB with the
 * main document last. Not covered (needs an older version's write racing two new phones): an older version clearing
 * n between this phone's read and write so that n comes out as expected; the daily full read catches it.
 * Errors back off exponentially (30 s up to 10 min); syncs nobody asked for (app start, foreground, back online)
 * wait a random 0-20 s so the five daily prayer-time peaks spread out. The user's own change still syncs 3 s after
 * the last edit.
 */
import { S, A, onCommit, applyState, render, commit } from "./app.js";
import * as store from "./store.js";
import { isNative } from "./platform.js";
import { firebaseConfig } from "./firebase-config.js";
import { currentHijri, calcParts, CALENDARS } from "./hijri.js";
import { storeCommittee, putMonth, monthId } from "./hijri-committees.js";
import { reschedule } from "./notify.js";
import { CONSENT } from "./strings.js";
import { uploadsBlocked } from "./age.js";
import { hash, hashDays, joinDays, packBatches, byteSize, newRev, tooBig, yearDocs, trimTools } from "./cloud-docs.js";
export { hash, hashDays, joinDays, packBatches, byteSize, tooBig, yearDocs, trimTools, TOOL_DAYS, DOC_WARN_BYTES, DOC_MAX_BYTES } from "./cloud-docs.js";

/** Version (date) of the Terms of use and Privacy policy. Bump it when either changes; signed-in users are asked to agree again. */
export const TERMS_VERSION = "2026-11-15";
/** Version of the explicit consent to back up religious and health data (profile.dataConsent, privacy audit A1).
 *  Bump it when what is stored, or where, changes. */
export const DATA_CONSENT_VERSION = TERMS_VERSION;

// deletePending: uid whose account deletion started but didn't finish; sync stays paused for it so nothing is re-uploaded
// consentNeeded: signed in, but this phone has no current consent yet; nothing is uploaded until A.consentSheet's Continue
export const cloud = { available: false, user: null, syncing: false, lastSync: 0, error: "", deletePending: "", consentNeeded: false };

const META_KEY = "amal-cloud-meta";
const SEEN_KEY = "zad-cloud-seen"; // what this phone last saw of (and wrote to) the cloud copy, see the header
export const SYNC_TIMING = {
  debounce: 3000, // after the user's own change
  jitter: 20000, // up to this much random delay for background syncs (start, foreground, online)
  backoffMin: 30e3, backoffMax: 10 * 60e3, // retry delays after errors (doubling)
  fullReadEvery: 24 * 3600e3, // read every year document at least this often
};
const CONSENT_PENDING_KEY = "zad-consent-pending"; // agreed before a redirect sign-in (web), recorded once it returns
const APPLE = "apple.com";
const RELAY = /@privaterelay\.appleid\.com$/i; // "Hide my email" addresses from Sign in with Apple
let fb = null; // lazily loaded Firebase modules + instances
let seen = null; // { uid, rev, n, fullAt, localAt, pushed: { main, [yyyy] }, remote: { [yyyy]: [hash, days] } }, SEEN_KEY
let syncTimer = null, syncDue = 0; // the next planned sync (debounce, background jitter or retry)
let fails = 0, retryAt = 0; // consecutive failed syncs, and until when background syncs wait
let signingIn = false; // consent is recorded by signIn itself
let consentAsked = false; // ask about updated terms at most once per app start
let reauthFirst = false; // the last deletion attempt needed a fresh sign-in

function loadMeta() { try { Object.assign(cloud, JSON.parse(localStorage.getItem(META_KEY) || "{}")); } catch (e) { /* none yet */ } }
function saveMeta() { try { localStorage.setItem(META_KEY, JSON.stringify({ lastSync: cloud.lastSync, deletePending: cloud.deletePending })); } catch (e) { /* ignore */ } }
function loadSeen() { try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || "null"); } catch (e) { seen = null; } }
function saveSeen() { try { if (seen) localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); else localStorage.removeItem(SEEN_KEY); } catch (e) { /* ignore */ } }
/** Forget what this phone knew of the cloud copy (sign-out, deleted account): the next sync reads and writes everything. */
function forgetSeen() { seen = null; fails = 0; retryAt = 0; saveSeen(); }

/** True while this phone has no record of the current terms and data consent. */
export const needsAnyConsent = () => store.needsDataConsent(S.profile, DATA_CONSENT_VERSION) || store.needsConsent(S.profile, TERMS_VERSION);
/** Sync is paused while this user's account deletion is under way or unfinished, while consent is missing, and while
 *  the store says this phone's user is under 13 (age.js: nothing is uploaded then; the data stays on the phone). */
const paused = () => !cloud.user || cloud.deletePending === cloud.user.uid || needsAnyConsent() || uploadsBlocked();

/** True if the user signed in with Apple. */
export const isAppleUser = user => !!user?.providerData?.some(p => p?.providerId === APPLE);

/** The signed-in user as the app shows it. A private-relay address ("Hide my email") is shown as the Apple ID. */
export function userInfo(u, labelHidden = CONSENT.appleHidden) {
  const provider = isAppleUser(u) ? "apple" : "google";
  const relay = u.email ? RELAY.test(u.email) : provider === "apple";
  return { uid: u.uid, email: relay ? labelHidden : u.email || "", relay, provider };
}

async function firebase() {
  if (fb) return fb;
  const [{ initializeApp }, auth, fs] = await Promise.all([import("firebase/app"), import("firebase/auth"), import("firebase/firestore")]);
  const FirebaseAuthentication = isNative() ? (await import("@capacitor-firebase/authentication")).FirebaseAuthentication : null;
  const app = initializeApp(firebaseConfig);
  fb = {
    auth, fs, FirebaseAuthentication,
    // The browser needs the popup helper for Google sign-in; the Android app signs in natively instead
    a: auth.initializeAuth(app, isNative()
      ? { persistence: auth.indexedDBLocalPersistence }
      : { persistence: [auth.indexedDBLocalPersistence, auth.browserLocalPersistence], popupRedirectResolver: auth.browserPopupRedirectResolver }),
    db: fs.initializeFirestore(app, { experimentalAutoDetectLongPolling: true }),
  };
  return fb;
}

export async function initCloud() {
  if (!firebaseConfig.apiKey) return;
  cloud.available = true;
  loadMeta();
  loadSeen();
  const { auth, a } = await firebase();
  auth.onAuthStateChanged(a, u => {
    cloud.user = u ? userInfo(u) : null;
    cloud.authKnown = true; // signed in or not is known now (the backup reminder waits for it: views/backup-card.js)
    cloud.consentNeeded = false;
    if (u && !signingIn) {
      // Consent first, upload after: a pending consent from a redirect sign-in (web) is recorded before the first
      // sync; without a current consent nothing is uploaded until the re-consent sheet's Continue.
      if (applyPendingConsent()) sync().then(() => { if (recordAllConsent()) return sync(); });
      else if (needsAnyConsent()) askConsent();
      else backgroundSync();
    }
    render();
    refreshHijri(); // signed out too: the committee months are public (A19); signed in it also learns the editors
  });
  // The user's own change: 3 s after the last one (later while backing off after errors)
  onCommit(() => { if (cloud.user && !paused()) planSync(Math.max(SYNC_TIMING.debounce, retryAt - Date.now()), true); });
  // Back online: one try soon, even while backing off (the errors were likely the missing connection)
  window.addEventListener("online", () => { if (cloud.user && !paused()) planSync(jitter()); refreshHijri(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) backgroundSync(); });
}

/* ---------- when to sync ---------- */
const jitter = () => Math.random() * SYNC_TIMING.jitter;
/** Plan a sync in `ms`. An earlier planned one is kept, unless `replace` (the debounce after an edit restarts). */
function planSync(ms, replace = false) {
  const due = Date.now() + ms;
  if (syncTimer && !replace && syncDue <= due) return;
  clearTimeout(syncTimer);
  syncDue = due;
  syncTimer = setTimeout(() => { syncTimer = null; syncDue = 0; sync(); }, ms);
}
function cancelSync() { clearTimeout(syncTimer); syncTimer = null; syncDue = 0; }
/** A sync nobody asked for (app start, foreground): after a random 0-20 s, and not while backing off after errors. */
export function backgroundSync() {
  if (!cloud.user || paused() || Date.now() < retryAt) return;
  planSync(jitter());
}
/** After a failed sync: retry in 30 s, 1, 2, 4, 8, then every 10 min (each +-20 %). Offline: wait for "online". */
function backOff() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) { retryAt = 0; return; }
  fails++;
  const wait = Math.min(SYNC_TIMING.backoffMax, SYNC_TIMING.backoffMin * 2 ** (fails - 1)) * (0.8 + Math.random() * 0.4);
  retryAt = Date.now() + wait;
  planSync(wait, true);
}
/** Tests only: the scheduling state. */
export const _syncState = () => ({ fails, retryAt, due: syncTimer ? syncDue : 0, seen });

/* ---------- consent ---------- */
/** Write the terms and explicit data-consent records into the profile, without saving. Each is written only when
 *  it is missing, older than this app's version or (data consent) has the wrong scope: a newer record brought in
 *  from the cloud (agreed on a newer app) is never replaced. True if anything changed. */
function writeConsent(at = new Date().toISOString()) {
  let changed = false;
  if (store.needsConsent(S.profile, TERMS_VERSION)) { S.profile.consent = { version: TERMS_VERSION, at }; changed = true; }
  if (store.needsDataConsent(S.profile, DATA_CONSENT_VERSION)) { S.profile.dataConsent = { version: DATA_CONSENT_VERSION, at, scope: store.DATA_CONSENT_SCOPE }; changed = true; }
  return changed;
}
/** Save that the user agreed to the current terms and to backing up their data. It is saved without scheduling the
 *  debounced sync: the caller runs one sync() itself. True if anything changed (and so still has to be synced). */
export function recordAllConsent() {
  const changed = writeConsent();
  cloud.consentNeeded = false;
  if (changed) { commit(); cancelSync(); }
  return changed;
}

/** Re-consent sheet answered with Continue (A.consentSheet): record, then one sync. */
export function agreeConsent() {
  recordAllConsent();
  return sync();
}

function askConsent() {
  cloud.consentNeeded = true;
  cancelSync();
  if (consentAsked) return;
  consentAsked = true;
  A.consentSheet?.();
}

/** After a redirect sign-in (web): the consent given before leaving the page. True if it was recorded. */
function applyPendingConsent() {
  let p = null;
  try { p = JSON.parse(sessionStorage.getItem(CONSENT_PENDING_KEY) || "null"); sessionStorage.removeItem(CONSENT_PENDING_KEY); } catch (e) { /* none */ }
  if (!p || p.terms !== TERMS_VERSION || p.data !== DATA_CONSENT_VERSION) return false;
  writeConsent(p.at);
  store.save(S);
  return true;
}

/* ---------- sign-in ---------- */
const POPUP_FALLBACK = ["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/web-storage-unsupported"];

/** Web: the provider object for a popup or redirect sign-in. */
function webProvider(auth, provider) {
  if (provider === "apple") {
    const p = new auth.OAuthProvider(APPLE);
    p.addScope("email"); p.addScope("name"); // Apple sends the name on the very first sign-in only
    return p;
  }
  const p = new auth.GoogleAuthProvider();
  p.setCustomParameters({ prompt: "select_account" });
  return p;
}

/** Native: sign in with the plugin and return a Firebase credential for the JS SDK (skipNativeAuth), plus the
 *  plugin's result. `native` asks the plugin to also sign in its own (native) Firebase session, which iOS needs
 *  to revoke an Apple token. */
async function nativeCredential(provider, native = false) {
  const { auth, FirebaseAuthentication } = await firebase();
  if (provider === "apple") {
    const r = await FirebaseAuthentication.signInWithApple(native ? { skipNativeAuth: false } : undefined);
    const cred = new auth.OAuthProvider(APPLE).credential({ idToken: r.credential?.idToken, rawNonce: r.credential?.nonce });
    return { cred, r };
  }
  const r = await FirebaseAuthentication.signInWithGoogle();
  return { cred: auth.GoogleAuthProvider.credential(r.credential?.idToken), r };
}

/** First word of a name Apple (or Google) gave us; Apple only sends it on the first sign-in, so it's used once to
 *  fill an empty name and never asked for again. */
export const givenName = n => (typeof n === "string" ? n.trim().split(/\s+/)[0] || "" : "");

/**
 * Sign in with Google or Apple. `consent` must be true: the caller showed the consent block and the box is ticked.
 * The terms and data-consent records are written before the first sync, so they exist before anything is uploaded;
 * the merge keeps the newest records (store.mergeStates), and only if it still lacks them are they saved and synced again.
 */
export async function signIn({ provider = "google", consent = false } = {}) {
  if (consent !== true) throw Object.assign(new Error("consent required"), { code: "zad/consent-required" });
  if (uploadsBlocked()) throw Object.assign(new Error("not available"), { code: "zad/age" }); // under 13 (age.js)
  const { auth, a, FirebaseAuthentication } = await firebase();
  signingIn = true;
  try {
    let name = "";
    if (FirebaseAuthentication) {
      const { cred, r } = await nativeCredential(provider);
      await auth.signInWithCredential(a, cred);
      name = r.user?.displayName || "";
    } else {
      let res;
      try { res = await auth.signInWithPopup(a, webProvider(auth, provider)); }
      catch (e) {
        // Popups can be blocked (or unsupported in a Home Screen app); fall back to a full-page redirect
        if (POPUP_FALLBACK.includes(e.code)) {
          try { sessionStorage.setItem(CONSENT_PENDING_KEY, JSON.stringify({ terms: TERMS_VERSION, data: DATA_CONSENT_VERSION, at: new Date().toISOString() })); } catch (e2) { /* asked again after the redirect */ }
          await auth.signInWithRedirect(a, webProvider(auth, provider));
          return;
        }
        throw e;
      }
      name = res?.user?.displayName || auth.getAdditionalUserInfo?.(res)?.profile?.name?.firstName || "";
    }
    if (a.currentUser) cloud.user = userInfo(a.currentUser);
    writeConsent(); // before the first push
    if (!S.profile.name && givenName(name)) S.profile.name = givenName(name);
    store.save(S);
    await sync();
    if (recordAllConsent()) await sync(); // the merged profile still lacked them: record and push once more
  } finally {
    signingIn = false;
  }
}

export async function signOut() {
  const { auth, a, FirebaseAuthentication } = await firebase();
  cancelSync();
  if (FirebaseAuthentication) await FirebaseAuthentication.signOut().catch(() => {});
  await auth.signOut(a);
  forgetSeen();
  reauthFirst = false;
  cloud.deletePending = "";
  cloud.consentNeeded = false;
  consentAsked = false;
  saveMeta();
}

/* ---------- delete account ---------- */
/** Error from deleteAccount; `step` is "data" (cloud backup or sent feedback not fully deleted; the sign-in is kept)
 *  or "auth" (backup deleted, sign-in not). */
export class DeleteError extends Error {
  constructor(step, cause) { super(cause?.message || step); this.step = step; this.code = cause?.code; this.cause = cause; }
}

/**
 * Permanently delete the user's cloud backup (users/{uid}/years/* and users/{uid}), the feedback they sent, and
 * their Firebase sign-in.
 * Data on this phone is left alone. Sync stays paused from the start until the deletion finishes or the user
 * signs out / keeps the account, so a pending sync can't upload the data again.
 */
export async function deleteAccount() {
  if (!cloud.user) throw new DeleteError("data", new Error("not signed in"));
  const { auth, fs, db, a, FirebaseAuthentication } = await firebase();
  const uid = cloud.user.uid;
  // On a retry after "requires recent login", confirm with Google first, while the tap still allows a popup
  let appleToken = "";
  if (reauthFirst && a.currentUser?.uid === uid) {
    try { appleToken = await reauthenticate(a.currentUser); reauthFirst = false; }
    catch (e) { throw new DeleteError("auth", e); } // only set once the backup is already deleted
  }
  // Sign in with Apple: confirm with Apple first (while the tap still allows a popup) to get a fresh token, so the
  // app's access to the Apple ID is revoked below (App Store guideline 5.1.1(v)). The user already confirmed the
  // deletion in Zad's own sheet, so if this fails (cancelled, popups unsupported in a Home Screen app, an error)
  // the account is still deleted, just without revoking the token.
  else if (isAppleUser(a.currentUser) && a.currentUser?.uid === uid) {
    try { appleToken = await reauthenticate(a.currentUser); }
    catch (e) { console.warn("apple confirm before delete (deleting without revoking)", e); }
  }
  cancelSync();
  forgetSeen(); // a deletion that stops halfway leaves the cloud copy part-deleted: "Keep account" must re-upload all
  cloud.deletePending = uid;
  saveMeta();
  render();
  if (running) await running.catch(() => {}); // let an in-flight sync finish before deleting underneath it

  // The data first: the feedback this user sent (feedback/{id} with uid == theirs, tried twice) and the year docs
  // in parallel, then users/{uid}. Any failure stops here with the sign-in kept, so "Try again" can finish it.
  const deleteAll = async q => { const snap = await fs.getDocs(q); await Promise.all(snap.docs.map(d => fs.deleteDoc(d.ref))); };
  const feedback = () => deleteAll(fs.query(fs.collection(db, "feedback"), fs.where("uid", "==", uid)));
  try {
    await Promise.all([
      feedback().catch(e => { console.warn("delete feedback, retrying", e); return feedback(); }),
      deleteAll(fs.collection(db, "users", uid, "years")),
    ]);
    await fs.deleteDoc(fs.doc(db, "users", uid));
  } catch (e) { throw new DeleteError("data", e); }

  try {
    const user = a.currentUser;
    if (!user || user.uid !== uid) throw Object.assign(new Error("signed out"), { code: "auth/no-current-user" });
    if (appleToken) await revokeApple(appleToken).catch(e => console.warn("revoke apple", e)); // best effort
    try { await auth.deleteUser(user); }
    catch (e) {
      if (e.code !== "auth/requires-recent-login") throw e;
      // Firebase only deletes a sign-in that is recent: confirm with Google once more, then retry once
      reauthFirst = true;
      await reauthenticate(user);
      await auth.deleteUser(user);
    }
  } catch (e) { throw new DeleteError("auth", e); }
  reauthFirst = false;

  if (FirebaseAuthentication) await FirebaseAuthentication.signOut().catch(() => {});
  cloud.user = null;
  cloud.error = "";
  cloud.lastSync = 0;
  cloud.deletePending = "";
  forgetSeen();
  saveMeta();
  render();
}


/** Confirm the sign-in again with the provider the user signed in with. For Apple it returns the token to revoke:
 *  the authorization code on iOS, the OAuth access token on Android and the web ("" if none came back). */
async function reauthenticate(user) {
  const { auth } = await firebase();
  const apple = isAppleUser(user);
  if (fb.FirebaseAuthentication) {
    // iOS revokes through the plugin's native session, so for Apple the plugin signs in natively too
    const { cred, r } = await nativeCredential(apple ? "apple" : "google", apple);
    await auth.reauthenticateWithCredential(user, cred);
    return apple ? r.credential?.authorizationCode || r.credential?.accessToken || "" : "";
  }
  const res = await auth.reauthenticateWithPopup(user, webProvider(auth, apple ? "apple" : "google"));
  return apple ? auth.OAuthProvider.credentialFromResult?.(res)?.accessToken || "" : "";
}

/** Revoke Sign in with Apple's token for Zad (the Apple ID's "Apps using Apple ID" list drops Zad). */
async function revokeApple(token) {
  const { auth, a, FirebaseAuthentication } = await firebase();
  if (FirebaseAuthentication) await FirebaseAuthentication.revokeAccessToken({ token });
  else await auth.revokeAccessToken(a, token);
}

/** Stop an unfinished deletion and keep the account: sync resumes and uploads this phone's data again. Without a
 *  current consent the re-consent sheet opens instead (sync stays paused until its Continue). Resolves to true
 *  when sync resumed, false when the sheet was opened. */
export async function keepAccount() {
  cloud.deletePending = "";
  saveMeta();
  if (needsAnyConsent()) {
    cloud.consentNeeded = true;
    cancelSync();
    A.consentSheet?.();
    return false;
  }
  await sync();
  return true;
}

/* ---------- feedback ---------- */
/** Send feedback (views/feedback.js) as feedback/{auto id}. Resolves once the server has it; while offline Firestore
 *  keeps it queued in memory and sends it when the connection is back (lost if the app is closed first). */
export async function sendFeedback(data) {
  if (!cloud.user) throw new Error("not signed in");
  if (uploadsBlocked()) throw new Error("not available"); // under 13 (age.js)
  const { fs, db } = await firebase();
  return fs.addDoc(fs.collection(db, "feedback"), { ...data, uid: cloud.user.uid, createdAt: fs.serverTimestamp() });
}

/* ---------- sync ---------- */
/** The full-read request a restore or reset left (store.markFullSync): a new value each time, or null. */
const fullMark = () => { try { return localStorage.getItem(store.FULL_SYNC_KEY); } catch (e) { return null; } };
/** Done with the request `mark`: cleared only if no newer one came meanwhile. */
const fullDone = mark => { try { if (mark && localStorage.getItem(store.FULL_SYNC_KEY) === mark) localStorage.removeItem(store.FULL_SYNC_KEY); } catch (e) { /* ignore */ } };
/** True when one of the cloud's year documents last seen holds more days than this phone has in that year (something
 *  dropped them here). Documents are named by their year (yyyy, or yyyy-… when split, see yearDocs). */
function fewerDays(known) {
  const here = {};
  for (const k of Object.keys(S.days || {})) here[k.slice(0, 4)] = (here[k.slice(0, 4)] || 0) + 1;
  return Object.entries(known.remote || {}).some(([id, v]) => (here[id.slice(0, 4)] || 0) < (v?.[1] || 0));
}

let running = null;
/** Sync now. { full: true } reads every year whatever the change check says (Settings → Sync now). */
export function sync(opts = {}) {
  if (paused()) return Promise.resolve();
  if (running) return running.then(() => sync(opts));
  running = doSync(opts).finally(() => { running = null; });
  return running;
}

/** Shown instead of "Synced" when a document is over Firestore's limit (tooBig): nothing is lost, it stays local. */
export const TOO_LARGE = "Backup is too large to save. Your data is safe on this phone.";
/** A year document re-sent this many times in a row against a different cloud version is left alone (no endless
 *  overwriting between two phones whose merges disagree); it goes again once its content changes. */
const MAX_BOUNCE = 2;

async function doSync({ full = false } = {}) {
  const { fs, db } = await firebase();
  if (paused()) return;
  cancelSync(); // this sync covers any planned one
  const uid = cloud.user.uid;
  cloud.syncing = true; cloud.error = ""; render();
  // A restore or reset asked for a full read (store.markFullSync). The request stays until the years have been read
  // and merged (an app killed mid-sync still does it next time); a different value later means another one came.
  const mark = fullMark();
  try {
    const now = Date.now();
    const known = seen?.uid === uid ? seen : null;
    const age = now - (known?.fullAt || 0); // negative: the clock was ahead at the last full read
    // Read every year when this phone can't trust its record of the cloud copy (see the header)
    const mustRead = full || !!mark || !known || !(age >= 0 && age < SYNC_TIMING.fullReadEvery)
      || !S.profile?.onboarded || (S.updatedAt || 0) < (known.localAt || 0) || fewerDays(known);

    // Pull: the main document, then the years when it changed since this phone last saw it. Always in that order, so
    // the years are never older than the rev recorded (a write landing in between only costs one more read later).
    const mainRef = fs.doc(db, "users", uid), yearsRef = fs.collection(db, "users", uid, "years");
    const mainSnap = await fs.getDoc(mainRef);
    let remote = null, m = null, yearsSnap = null;
    const readHashes = {};
    if (mainSnap.exists()) {
      m = mainSnap.data();
      // Rev and n without a state (a main document too big to save, see below): this phone's own settings stand in
      if (typeof m.state === "string") remote = JSON.parse(m.state);
      else { const { days: _d, ...mine } = S; remote = JSON.parse(JSON.stringify(mine)); }
      const same = !mustRead && typeof m.rev === "string" && m.rev === known.rev && typeof m.n === "number" && m.n === known.n;
      yearsSnap = same ? null : await fs.getDocs(yearsRef);
      const parts = [];
      yearsSnap?.forEach(d => {
        const days = JSON.parse(d.data().days);
        parts.push(days);
        readHashes[d.id ?? d.ref?.path?.split("/").pop()] = [hashDays(days), Object.keys(days).length];
      });
      remote.days = joinDays(parts);
    } else if (known && Object.keys(known.remote || {}).length) {
      // No main document but this phone wrote years before (an upload whose last commit failed): see what is there,
      // so only the missing documents go again. They are only compared, not merged (there is no state to merge).
      yearsSnap = await fs.getDocs(yearsRef);
      yearsSnap.forEach(d => { const days = JSON.parse(d.data().days); readHashes[d.id ?? d.ref?.path?.split("/").pop()] = [hashDays(days), Object.keys(days).length]; });
    }
    // The state was restored or reset while this sync was reading: write nothing, start again with a full read
    if (fullMark() !== mark) { planSync(0, true); return; }

    // Merge and apply locally (only if something actually changed). Years not read are ones this phone already has.
    const merged = trimTools(store.mergeStates(S, remote));
    if (JSON.stringify(merged) !== JSON.stringify(S)) applyState(merged);
    if (paused() || cloud.user.uid !== uid) return; // deletion started (or the user changed) meanwhile: write nothing

    // What this phone now knows of the cloud copy. No main document (new, or deleted elsewhere): upload everything.
    const next = remote && known ? { ...known, pushed: { ...known.pushed }, remote: { ...known.remote }, bounce: { ...known.bounce } } : { uid, pushed: {}, remote: {}, bounce: {} };
    if (yearsSnap) next.remote = readHashes;
    if (remote) {
      if (yearsSnap) next.fullAt = now;
      next.rev = m.rev; next.n = m.n;
    }
    next.localAt = S.updatedAt || 0;
    seen = next; saveSeen();
    if (remote && yearsSnap) fullDone(mark); // read and merged: the restore's request is done

    // The year documents that changed. Read this sync: write when it differs from the cloud's. Not read: write when it
    // differs from what the cloud had last time, unless this phone sent exactly this last (and has merged since).
    const { days, ...rest } = S;
    const docs = yearDocs(days), ids = new Set(docs.map(d => d.id));
    const items = [];
    let tooLarge = false;
    for (const d of docs) {
      const h = hashDays(d.days), there = next.remote[d.id]?.[0];
      let resend = false;
      if (yearsSnap) {
        if (h === there) { delete next.bounce[d.id]; continue; }
        if (h === next.pushed[d.id]) {
          // counted once the re-send is committed (a failed commit is no bounce)
          if ((next.bounce[d.id] || 0) >= MAX_BOUNCE) { console.warn(`cloud: year ${d.id} keeps changing between phones; left as it is`); continue; }
          resend = true;
        } else delete next.bounce[d.id];
      } else if (h === there || (there !== undefined && h === next.pushed[d.id] && next.unsent?.[d.id] !== h)) continue;
      else if (there !== undefined && h === next.pushed[d.id]) resend = true; // the retry of a re-send that failed
      if (tooBig(`year ${d.id}`, d.json)) { tooLarge = true; continue; }
      items.push({ id: d.id, json: d.json, h, count: d.count, bytes: byteSize(d.json), ops: 1, dels: [], resend });
    }
    // Documents of a year being written that its current split no longer uses go with that year's last document
    for (const y of new Set(items.map(i => i.id.slice(0, 4)))) {
      const stale = Object.keys(next.remote).filter(id => id.slice(0, 4) === y && !ids.has(id));
      const last = items.filter(i => i.id.slice(0, 4) === y).at(-1);
      last.dels.push(...stale); last.ops += stale.length;
    }

    // The main document goes in the last commit whenever anything is written, with a new rev and n + 1, so other
    // phones see the change only once every year in it is there. Too big to save: rev and n alone.
    const mainJson = JSON.stringify(rest), mh = hash(mainJson);
    const mainDue = !remote || items.length > 0 || (mh !== next.pushed.main && (typeof m.state !== "string" || mh !== hash(m.state)));
    const mainFits = !tooBig("main", mainJson);
    if (mainDue && !mainFits) tooLarge = true;
    // (Rev and n alone only carry year changes; with nothing else to send they would just make other phones read.)
    if ((mainDue && mainFits) || (!mainFits && items.length)) {
      // Until each is committed, a document is "unsent": a retry without a new read still sends it
      next.unsent = { ...next.unsent };
      for (const w of items) next.unsent[w.id] = w.h;
      saveSeen();
      const rev = newRev();
      const main = { main: true, bytes: mainFits ? byteSize(mainJson) : 100, ops: 1 };
      for (const group of packBatches([...items, main])) {
        const batch = fs.writeBatch(db);
        for (const w of group) {
          if (w.main) {
            batch.set(mainRef, mainFits ? { state: mainJson, updatedAt: S.updatedAt || 0, savedAt: fs.serverTimestamp(), rev, n: fs.increment(1) }
              : { savedAt: fs.serverTimestamp(), rev, n: fs.increment(1) }, { merge: true });
          } else {
            batch.set(fs.doc(db, "users", uid, "years", w.id), { days: w.json, savedAt: fs.serverTimestamp() });
            for (const id of w.dels) batch.delete(fs.doc(db, "users", uid, "years", id));
          }
        }
        await batch.commit();
        // Recorded per commit, so a later one failing leaves an exact record of what is already there
        for (const w of group) {
          if (w.main) {
            if (mainFits) next.pushed.main = mh;
            next.rev = rev; next.n = (typeof m?.n === "number" ? m.n : 0) + 1;
            if (!remote) next.fullAt = now;
          } else {
            next.pushed[w.id] = w.h; next.remote[w.id] = [w.h, w.count];
            delete next.unsent[w.id];
            if (w.resend) next.bounce[w.id] = (next.bounce[w.id] || 0) + 1;
            for (const id of w.dels) { delete next.remote[id]; delete next.pushed[id]; delete next.bounce[id]; }
          }
        }
        saveSeen();
      }
    }
    if (!remote) fullDone(mark); // nothing in the cloud to read: all of this phone's data went up
    saveSeen();
    if (tooLarge) cloud.error = TOO_LARGE;
    else cloud.lastSync = Date.now();
    saveMeta();
    fails = 0; retryAt = 0;
  } catch (e) {
    cloud.error = navigator.onLine ? "Couldn't sync. It will try again." : "Offline. Will sync when you're back online.";
    console.warn("sync", e);
    backOff();
  } finally {
    cloud.syncing = false;
    render();
  }
}

/* ---------- Hijri moon-sighting committees ----------
 *   hijriCommittees/{id}                   { name, editors: [uid] }   read by anyone signed in, written in the Firebase console only
 *   hijriCommittees/{id}/months/{YYYY-MM}  { startDate, updatedBy, updatedAt, note }   public read (review A19: signed-out
 *                                          users follow a committee too), written by the committee's editors
 * Everything fetched is cached (hijri-committees.js) so the date works offline. */
export const hijriEditors = {}; // committee id -> true when the signed-in user is one of its editors

/** Fetch a committee's months (and, signed in, whether this user can edit them) and cache them. Quiet on failure: the cache stays. */
export async function refreshHijriCommittee(id) {
  if (!id || !cloud.available) return false;
  try {
    const { fs, db } = await firebase();
    const user = cloud.user; // the committee document (its editors) is for signed-in users only
    const [top, months] = await Promise.all([user ? fs.getDoc(fs.doc(db, "hijriCommittees", id)) : null, fs.getDocs(fs.collection(db, "hijriCommittees", id, "months"))]);
    const calc = n => calcParts(n, CALENDARS.umalqura);
    storeCommittee(id, months.docs.map(d => { const v = d.data(); return { id: d.id, startDate: v.startDate, note: v.note, updatedAt: v.updatedAt?.toMillis?.() || 0 }; }), calc);
    hijriEditors[id] = !!(user && top?.exists() && Array.isArray(top.data().editors) && top.data().editors.includes(user.uid));
    render();
    reschedule(S); // a committee's decision can move Ramadan by a day: its suḥūr and ifṭār reminders move with it
    return true;
  } catch (e) { console.warn("hijri committee", e); return false; }
}
/** Refresh the committee the user follows (called after sign-in and when the phone comes back online). */
export function refreshHijri() {
  const h = currentHijri();
  return h.method === "committee" ? refreshHijriCommittee(h.committee) : Promise.resolve(false);
}
/** Editors only: set the Gregorian date of the 1st of a Hijri month. Throws if the rules refuse it or there is no network. */
export async function saveCommitteeMonth(id, hy, hm, startDate, note = "") {
  if (!cloud.user) throw new Error("not signed in");
  const { fs, db } = await firebase();
  await fs.setDoc(fs.doc(db, "hijriCommittees", id, "months", monthId(hy, hm)), { startDate, updatedBy: cloud.user.uid, updatedAt: fs.serverTimestamp(), note: String(note).slice(0, 200) });
  putMonth(id, hy, hm, startDate, n => calcParts(n, CALENDARS.umalqura), note);
  render();
}

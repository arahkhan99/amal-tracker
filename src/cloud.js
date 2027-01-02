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
 *
 * Sync review of 1 Jan 2027 (these notes win over the ones above where they differ):
 * - users/{uid}/meta/head { rev, n, savedAt } is written with the main document (same rev) in its last commit. A sync
 *   reads the head first (a tiny document) and stops there when its rev and n are what this phone last saw: the main
 *   document (up to ~1 MB) is read only when something changed. An older app version doesn't write the head, so its
 *   writes are seen at the next full read (at least daily); then, for a week, the main document is read every sync.
 * - Server reads only (getDocFromServer / getDocsFromServer): the offline cache can never pass for the cloud's copy.
 * - The merge (store.mergeStates) goes field by field, three ways against the cloud copy this phone last saw (seen.base).
 * - The first sync of an account on a phone that is already set up may ask once (ask / answerChoice): whose make-ups
 *   to keep when both differ, or, when the phone last synced with another account (LAST_UID_KEY, kept on sign-out),
 *   whether its data may join this one. Nothing is written until it is answered.
 * - The backup gone for an account this phone had seen it for (deleted elsewhere, or by the server's clean-up after a
 *   deletion, functions/): never uploaded again; this phone signs out and keeps its data.
 * - Stamps far past the server's time of a write (savedAt) are brought back to it; this phone's own clock is checked
 *   against the server's after a write (measureClock), and stamps it wrote while ahead go back by as much.
 * - Reader progress (touched({ quiet: true })) syncs at most every QUIET_MS and when the app goes to the background.
 */
import { S, A, onCommit, applyState, render, commit } from "./app.js";
import * as store from "./store.js";
import { isNative } from "./platform.js";
import { firebaseConfig } from "./firebase-config.js";
import { currentHijri, calcParts, CALENDARS } from "./hijri.js";
import { storeCommittee, putMonth, monthId, committeeData } from "./hijri-committees.js";
import { reschedule } from "./notify.js";
import { CONSENT, CLOUD_NOTE } from "./strings.js";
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
// choice: a question the first sync of an account on this phone waits for (see ask); note: a short word after the phone
// signed itself out (the account was deleted elsewhere)
// hijriCheck: the last check of the signed-in user's editor rights per committee, { [id]: { uid, ok } } (refreshHijriCommittee)
export const cloud = { available: false, user: null, syncing: false, lastSync: 0, error: "", deletePending: "", consentNeeded: false, choice: null, note: "", hijriCheck: {} };

const META_KEY = "amal-cloud-meta";
const SEEN_KEY = "zad-cloud-seen"; // what this phone last saw of (and wrote to) the cloud copy, see the header
const LAST_UID_KEY = "zad-last-uid"; // the account this phone last synced with; kept on sign-out (account switch, finding 6)
/** Reader progress (the Qurʾān reader's page and minutes: touched({ quiet: true })) syncs at most this often, and on hide. */
export const QUIET_MS = 5 * 60e3;
/** After an older app version's write is seen, the main document is read on every sync for this long. */
const LEGACY_MS = 7 * 86400e3;
export const SYNC_TIMING = {
  debounce: 3000, // after the user's own change
  jitter: 20000, // up to this much random delay for background syncs (start, foreground, online)
  backoffMin: 30e3, backoffMax: 10 * 60e3, // retry delays after errors (doubling)
  fullReadEvery: 24 * 3600e3, // read every year document at least this often
};
const CONSENT_PENDING_KEY = "zad-consent-pending"; // agreed before a redirect sign-in (web), recorded once it returns
const APPLE = "apple.com";
const RELAY = /@privaterelay\.appleid\.com$/i; // "Hide my email" addresses from Sign in with Apple
// seen: { uid, rev, n (main), hn (head n), fullAt, localAt, pushed: { main, [yyyy] }, remote: { [yyyy]: [hash, days] },
//   mainHash (the cloud main state's hash as last known), base (store.syncBase: the cloud copy for the next three-way
//   merge), legacy (when an older version's write was last seen) }, SEEN_KEY
let seen = null;
let quietDirty = false; // reader progress changed since the last sync (QUIET_MS)
let syncTimer = null, syncDue = 0; // the next planned sync (debounce, background jitter or retry)
let fails = 0, retryAt = 0; // consecutive failed syncs, and until when background syncs wait
let signingIn = false; // consent is recorded by signIn itself
let consentAsked = false; // ask about updated terms at most once per app start
let reauthFirst = false; // the last deletion attempt needed a fresh sign-in

function loadMeta() { try { Object.assign(cloud, JSON.parse(localStorage.getItem(META_KEY) || "{}")); } catch (e) { /* none yet */ } }
function saveMeta() { try { localStorage.setItem(META_KEY, JSON.stringify({ lastSync: cloud.lastSync, deletePending: cloud.deletePending })); } catch (e) { /* ignore */ } }
function loadSeen() { try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || "null"); } catch (e) { seen = null; } }
function saveSeen() { try { if (seen) localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); else localStorage.removeItem(SEEN_KEY); } catch (e) { /* ignore */ } }
/** Forget what this phone knew of the cloud copy (deleted account): the next sync reads and writes everything.
 *  keepBase (sign-out): keep only which account it was and its last copy (the three-way merge's base), so signing in
 *  to the same account again merges as usual, without the first-sync question. */
function forgetSeen(keepBase = false) { seen = keepBase && seen?.uid && seen.base ? { uid: seen.uid, base: seen.base } : null; fails = 0; retryAt = 0; saveSeen(); }

/** True while this phone has no record of the current terms and data consent. */
export const needsAnyConsent = () => store.needsDataConsent(S.profile, DATA_CONSENT_VERSION) || store.needsConsent(S.profile, TERMS_VERSION);
/** Sync is paused while this user's account deletion is under way or unfinished, while consent is missing, while
 *  the store says this phone's user is under 13 (age.js: nothing is uploaded then; the data stays on the phone), and
 *  while the first-sync / account-switch question is waiting for an answer. */
const paused = () => !cloud.user || cloud.deletePending === cloud.user.uid || needsAnyConsent() || uploadsBlocked() || cloud.choice?.uid === cloud.user.uid;

/** True if the user signed in with Apple. */
export const isAppleUser = user => !!user?.providerData?.some(p => p?.providerId === APPLE);

/** The signed-in user as the app shows it. A private-relay address ("Hide my email") is shown as the Apple ID. */
export function userInfo(u, labelHidden = CONSENT.appleHidden) {
  const provider = isAppleUser(u) ? "apple" : "google";
  const relay = u.email ? RELAY.test(u.email) : provider === "apple";
  return { uid: u.uid, email: relay ? labelHidden : u.email || "", relay, provider };
}

/* ----- loading Firebase (faster start, 1 Jan 2027) -----
 * The Firebase web SDK (~700 KB: app, auth, firestore) is loaded only when something needs it, never by a static import
 * (tests/lazy-firebase.test.js checks that no other file imports it). Its three parts come separately:
 *   fbAuth()      the sign-in (restores a signed-in user at start; sign-in, sign-out, deletion)
 *   firestore()   the database alone (the public committee months need no sign-in: a signed-out follower loads only this)
 *   firebase()    both (sync, feedback, deletion, an editor's save)
 * At start (initCloud) the sign-in is loaded only when this phone may be signed in (maySignedIn: SIGNED_KEY, kept by the
 * sign-in listener, or traces of an earlier sign-in from before that key existed); everyone else starts without Firebase.
 * Firestore itself waits for the first sync (0-20 s after start) or a due committee read (at most every HIJRI_EVERY).
 * The native sign-in plugin (@capacitor-firebase/authentication) is loaded only to sign in, re-confirm or sign out.
 * Firestore picks up the sign-in when auth is loaded after it (its credentials provider waits for auth's onInit). */
const SIGNED_KEY = "zad-signed-in"; // "1" / "0": signed in when Firebase last said; missing before this version
let appP = null, authP = null, storeP = null;
let started = false, listening = false; // initCloud has run; the sign-in listener is attached
const fbApp = () => (appP ||= import("firebase/app").then(({ initializeApp }) => initializeApp(firebaseConfig)));
function fbAuth() {
  authP ||= Promise.all([fbApp(), import("firebase/auth")]).then(([app, auth]) => ({
    auth,
    // The browser needs the popup helper for Google sign-in; the Android app signs in natively instead
    a: auth.initializeAuth(app, isNative()
      ? { persistence: auth.indexedDBLocalPersistence }
      : { persistence: [auth.indexedDBLocalPersistence, auth.browserLocalPersistence], popupRedirectResolver: auth.browserPopupRedirectResolver }),
  })).catch(e => { authP = null; throw e; }); // a failed chunk load (offline web) may be tried again
  return authP.then(f => { if (started && !listening) { listening = true; listen(f); } return f; });
}
function firestore() {
  storeP ||= Promise.all([fbApp(), import("firebase/firestore")])
    .then(([app, fs]) => ({ fs, db: fs.initializeFirestore(app, { experimentalAutoDetectLongPolling: true }) }))
    .catch(e => { storeP = null; throw e; });
  return storeP;
}
async function firebase() {
  const [{ auth, a }, { fs, db }] = await Promise.all([fbAuth(), firestore()]);
  return { auth, a, fs, db };
}
/** The native sign-in plugin (Google / Apple on the phone); null on the web. */
const nativeAuth = async () => (isNative() ? (await import("@capacitor-firebase/authentication")).FirebaseAuthentication : null);
const setSigned = on => { try { localStorage.setItem(SIGNED_KEY, on ? "1" : "0"); } catch (e) { /* ignore */ } };
/** Whether this phone may be signed in, known without Firebase (see above). Before SIGNED_KEY existed (the first start
 *  after updating): a phone already set up, or with any trace of a sign-in, loads it once (the listener then writes
 *  the key). A fresh install can't be signed in yet. A web redirect sign-in coming back and an unfinished deletion
 *  always load it. */
function maySignedIn() {
  try {
    if (sessionStorage.getItem(CONSENT_PENDING_KEY)) return true;
  } catch (e) { /* no sessionStorage */ }
  if (cloud.deletePending) return true;
  try {
    const v = localStorage.getItem(SIGNED_KEY);
    if (v === "1" || v === "0") return v === "1";
  } catch (e) { return true; } // can't tell: load it, as before
  return !!(seen || lastUid() || cloud.lastSync || S.profile?.onboarded);
}

/** Start loading what a sign-in needs (the consent box was ticked: views/consent.js), so the sign-in tap itself
 *  doesn't wait for the download (a web popup opened too long after the tap is blocked). Quiet on failure. */
export function prepareSignIn() {
  if (!firebaseConfig.apiKey || uploadsBlocked()) return;
  firebase().catch(() => {});
  nativeAuth().catch(() => {});
}

export async function initCloud() {
  if (!firebaseConfig.apiKey) return;
  cloud.available = true;
  loadMeta();
  loadSeen();
  started = true;
  registerSyncTriggers();
  // Signed out (and not coming back from a sign-in): nothing to restore, so no Firebase at start. The committee
  // months (public) are read by refreshHijri when due, with Firestore alone.
  if (authP || maySignedIn()) await fbAuth(); // attaches the listener (listen), which restores the sign-in
  else { cloud.authKnown = true; refreshHijri(); }
}

/** The sign-in listener: attached once, as soon as the sign-in part is loaded after initCloud (fbAuth). */
function listen({ auth, a }) {
  auth.onAuthStateChanged(a, u => {
    setSigned(!!u); // the next start knows whether to load the sign-in (maySignedIn)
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
}

function registerSyncTriggers() {
  // The user's own change: 3 s after the last one (later while backing off after errors)
  // Reader progress (quiet): at most every QUIET_MS after the last sync, and on hide (finding 10)
  onCommit(opts => {
    if (!cloud.user || paused()) return;
    if (opts?.quiet) { quietDirty = true; planSync(Math.max(SYNC_TIMING.debounce, QUIET_MS - (Date.now() - (cloud.lastSync || 0)), retryAt - Date.now())); }
    else planSync(Math.max(SYNC_TIMING.debounce, retryAt - Date.now()), true);
  });
  // Back online: one try soon, even while backing off (the errors were likely the missing connection)
  // signed out too: the committee months are public (review A19)
  window.addEventListener("online", () => { if (cloud.user && !paused()) planSync(jitter()); refreshHijri(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) backgroundSync();
    else if (quietDirty && cloud.user && !paused()) planSync(0, true); // going to the background: reader progress goes now
  });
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
/** Tests only: this phone as if it had never synced (a fresh install). */
export const _freshPhone = () => { forgetSeen(); cloud.choice = null; answer = null; setLastUid(""); };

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
  const [{ auth }, FirebaseAuthentication] = await Promise.all([fbAuth(), nativeAuth()]);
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
  const [{ auth, a }, FirebaseAuthentication] = await Promise.all([firebase(), nativeAuth()]);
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
  const [{ auth, a }, FirebaseAuthentication] = await Promise.all([fbAuth(), nativeAuth()]);
  cancelSync();
  if (FirebaseAuthentication) await FirebaseAuthentication.signOut().catch(() => {});
  await auth.signOut(a);
  forgetSeen(true);
  reauthFirst = false;
  cloud.deletePending = "";
  cloud.consentNeeded = false;
  cloud.choice = null; answer = null; quietDirty = false;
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
  const [{ auth, fs, db, a }, FirebaseAuthentication] = await Promise.all([firebase(), nativeAuth()]);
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
  // Read from the server: an empty answer from the offline cache would leave documents behind (finding 5)
  const deleteAll = async q => { const snap = await fs.getDocsFromServer(q); await Promise.all(snap.docs.map(d => fs.deleteDoc(d.ref))); };
  const feedback = () => deleteAll(fs.query(fs.collection(db, "feedback"), fs.where("uid", "==", uid)));
  try {
    await Promise.all([
      feedback().catch(e => { console.warn("delete feedback, retrying", e); return feedback(); }),
      deleteAll(fs.collection(db, "users", uid, "years")),
      fs.deleteDoc(fs.doc(db, "users", uid, "meta", "head")),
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
  setLastUid(""); // the account is gone: signing in to another is not switching away from it
  saveMeta();
  render();
}


/** Confirm the sign-in again with the provider the user signed in with. For Apple it returns the token to revoke:
 *  the authorization code on iOS, the OAuth access token on Android and the web ("" if none came back). */
async function reauthenticate(user) {
  const { auth } = await fbAuth();
  const apple = isAppleUser(user);
  if (isNative()) {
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
  const [{ auth, a }, FirebaseAuthentication] = await Promise.all([fbAuth(), nativeAuth()]);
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
/** The server's time of a document's write (savedAt), in ms; 0 when unknown. */
const savedMs = v => (typeof v?.toMillis === "function" ? v.toMillis() : typeof v === "number" ? v : 0);

/* ----- this phone's clock against the server's (review finding 3) -----
 * Right after a commit that wrote the head, the head is read back (a tiny read): its savedAt is the server's time of
 * that commit, so this phone's clock is ahead by about (local time of the commit) - savedAt. Measured after the first
 * write of each app session, then at most every CLOCK_EVERY, and after every write while the clock is found ahead. A
 * measure is used only while the phone's clock hasn't been changed since (wall clock against the monotonic one).
 */
const CLOCK_EVERY = 6 * 3600e3;
let clock = null; // { ahead, wall, at }
const wallNow = () => Date.now() - (globalThis.performance?.now?.() || 0);
/** How far this phone's clock is ahead of the server's (ms; 0 when not known or not ahead). */
export function clockAhead() {
  if (!clock || Math.abs(wallNow() - clock.wall) > 60e3) return 0; // the clock was changed since: measure again
  return clock.ahead > 0 ? clock.ahead : 0;
}
async function measureClock(fs, headRef, wrote) {
  if (clock && Math.abs(wallNow() - clock.wall) <= 60e3 && clock.ahead <= store.FUTURE_SLACK && Date.now() - clock.at < CLOCK_EVERY) return;
  const snap = await fs.getDocFromServer(headRef);
  const v = snap.exists() ? snap.data() : null;
  const at = savedMs(v?.savedAt);
  if (v?.rev !== wrote.rev) return; // another phone wrote since: next time
  if (!at) { clock = { ahead: 0, wall: wallNow(), at: Date.now() }; return; } // no server time to compare: not before CLOCK_EVERY
  clock = { ahead: Math.round((wrote.at + wrote.done) / 2) - at, wall: wallNow(), at: Date.now() };
  if (clock.ahead > store.FUTURE_SLACK) console.warn("cloud: this phone's clock is " + Math.round(clock.ahead / 60e3) + " min ahead of the server's");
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

/* ----- the first sync of an account on this phone (review findings 1 and 6) -----
 * cloud.choice: { uid, kind, here, backup, hasBackup } while a question waits (sync stays paused for that account):
 *   kind "first":  this phone and the backup both have make-ups, and they differ → Use the backup · Keep this phone's
 *   kind "switch": this phone was last synced with another account (LAST_UID_KEY) and has its data → Start fresh from
 *                  this account (hasBackup only) · Add this phone's data · Cancel (signs out)
 * A.syncChoice (views/sync-choice.js) shows it; answerChoice(pick) answers: "remote" | "local" | "fresh" | "add" | "cancel".
 */
let answer = null; // { uid, pick }
function ask(choice) {
  cloud.choice = choice;
  cancelSync();
  A.syncChoice?.();
}
/** The answer to cloud.choice (see above). Resolves once the sync it allows has run (or the sign-out, for "cancel"). */
export async function answerChoice(pick) {
  const c = cloud.choice;
  if (!c || !cloud.user || c.uid !== cloud.user.uid) { cloud.choice = null; return; }
  cloud.choice = null;
  if (pick === "cancel") { await signOut(); render(); return; }
  answer = { uid: c.uid, pick };
  await sync({ full: true });
  if (recordAllConsent()) await sync();
}
const lastUid = () => { try { return localStorage.getItem(LAST_UID_KEY) || ""; } catch (e) { return ""; } };
const setLastUid = uid => { try { if (uid) localStorage.setItem(LAST_UID_KEY, uid); else localStorage.removeItem(LAST_UID_KEY); } catch (e) { /* ignore */ } };

/**
 * The account was deleted (on another phone, or by the server after a deletion) while this phone was still signed in:
 * never upload this phone's copy again (review finding 4). Sign out here; the data stays on this phone.
 */
async function deletedElsewhere() {
  console.warn("cloud: the backup is gone for an account this phone knew; signing out here");
  forgetSeen();
  setLastUid("");
  await signOut().catch(e => console.warn("sign-out", e));
  cloud.user = null; // (the sign-in listener says so too, a moment later)
  cloud.note = CLOUD_NOTE.deleted;
  A.syncNotice?.(CLOUD_NOTE.deleted);
}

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
    const mustRead = full || !!mark || !known?.rev || !(age >= 0 && age < SYNC_TIMING.fullReadEvery)
      || !S.profile?.onboarded || (S.updatedAt || 0) < (known.localAt || 0) || fewerDays(known);
    // This phone's clock ahead of the server's (measured after a write, see clockAhead): the stamps it wrote since go back
    // by as much, so an edit made under the wrong clock doesn't beat a later real edit on another phone. And a stamp later
    // than this phone's own clock was written while the clock was ahead: back to now (review finding 3).
    const ahead = clockAhead();
    let fixed = ahead > store.FUTURE_SLACK ? store.clampStamps(S, now - ahead + store.FUTURE_SLACK, { shift: ahead, to: now - ahead }) : 0;
    fixed += store.clampStamps(S, now + store.FUTURE_SLACK, { to: now });
    if (fixed > 0) store.save(S);

    // Pull. Server reads only: an answer from the offline cache must never pass for the cloud's copy (finding 5).
    // First the tiny head document: same rev and n as this phone last saw (and no older app version writing lately):
    // nothing changed elsewhere, nothing else to read (finding 9). Else the main document, then the years when it
    // changed, always in that order, so the years are never older than the rev recorded.
    const mainRef = fs.doc(db, "users", uid), headRef = fs.doc(db, "users", uid, "meta", "head"), yearsRef = fs.collection(db, "users", uid, "years");
    const headSnap = await fs.getDocFromServer(headRef);
    let hd = headSnap.exists() ? headSnap.data() : null;
    const legacy = known?.legacy > 0 && now - known.legacy < LEGACY_MS;
    const quiet = !mustRead && !legacy && !!hd && typeof hd.rev === "string" && hd.rev === known.rev && hd.n === known.hn;
    let remote = null, m = null, yearsSnap = null, mainExists = true, legacyNow = 0;
    const readHashes = {};
    if (!quiet) {
      const mainSnap = await fs.getDocFromServer(mainRef);
      mainExists = mainSnap.exists();
      if (mainExists) {
        m = mainSnap.data();
        // Rev and n without a state (a main document too big to save, see below): this phone's own settings stand in
        if (typeof m.state === "string") remote = JSON.parse(m.state);
        else { const { days: _d, ...mine } = S; remote = JSON.parse(JSON.stringify(mine)); }
        // A phone far ahead of the server's clock wrote stamps past the time of its write: back to that time
        if (typeof m.state === "string" && savedMs(m.savedAt)) store.clampStamps(remote, savedMs(m.savedAt) + store.FUTURE_SLACK, { days: false, to: savedMs(m.savedAt) });
        // An older app version wrote the main document after the last head (its rev isn't the head's). The head once
        // more first: another phone of this version may have written both between the two reads.
        if (hd && m.rev !== hd.rev) {
          const again = await fs.getDocFromServer(headRef);
          hd = again.exists() ? again.data() : null;
          if (hd && m.rev !== hd.rev) legacyNow = now;
        }
        const same = !mustRead && typeof m.rev === "string" && m.rev === known.rev && typeof m.n === "number" && m.n === known.n
          && (!hd || (hd.rev === known.rev && hd.n === known.hn));
        yearsSnap = same ? null : await fs.getDocsFromServer(yearsRef);
        const parts = [];
        yearsSnap?.forEach(d => {
          const v = d.data(), days = JSON.parse(v.days);
          readHashes[d.id ?? d.ref?.path?.split("/").pop()] = [hashDays(days), Object.keys(days).length]; // as the cloud holds it
          if (savedMs(v.savedAt)) store.clampStamps({ days }, savedMs(v.savedAt) + store.FUTURE_SLACK, { main: false, to: savedMs(v.savedAt) });
          parts.push(days);
        });
        remote.days = joinDays(parts);
      } else if (known && Object.keys(known.remote || {}).length) {
        // No main document but this phone wrote years before (an upload whose last commit failed): see what is there,
        // so only the missing documents go again. They are only compared, not merged (there is no state to merge).
        yearsSnap = await fs.getDocsFromServer(yearsRef);
        yearsSnap.forEach(d => { const days = JSON.parse(d.data().days); readHashes[d.id ?? d.ref?.path?.split("/").pop()] = [hashDays(days), Object.keys(days).length]; });
      }
    }
    // The state was restored or reset while this sync was reading: write nothing, start again with a full read
    if (fullMark() !== mark) { planSync(0, true); return; }
    // The backup is gone for an account this phone has seen it for: deleted elsewhere, never upload again (finding 4)
    if (!quiet && !mainExists && known?.rev) { await deletedElsewhere(); return; }

    // The first sync of this account on this phone (no record of it here): whose settings and make-ups to keep, or
    // whether this phone's data (another account's) may join this account at all. Asked once; nothing is written first.
    let prefer = null, mine = S;
    const stateOf = typeof m?.state === "string";
    const pick = answer?.uid === uid ? answer.pick : null;
    if (!known && S.profile?.onboarded) {
      const other = lastUid() && lastUid() !== uid;
      const backup = stateOf && remote?.profile?.onboarded;
      const auto = backup ? store.firstSyncChoice(S, remote) : "local";
      if (other && !pick) { ask({ uid, kind: "switch", hasBackup: !!backup, here: store.qadaTotal(S), backup: backup ? store.qadaTotal(remote) : 0 }); return; }
      if (!other && auto === "ask" && !pick) { ask({ uid, kind: "first", hasBackup: true, here: store.qadaTotal(S), backup: store.qadaTotal(remote) }); return; }
      if (pick === "fresh" && backup) {
        // Start fresh from this account: its backup replaces this phone's data (the consent just given stays)
        mine = store.defaultState();
        mine.profile.consent = S.profile.consent; mine.profile.dataConsent = S.profile.dataConsent;
      } else prefer = pick === "remote" || pick === "local" ? pick : auto === "ask" ? "remote" : backup ? auto : null;
    }

    // Merge and apply locally (only if something actually changed). Years not read are ones this phone already has.
    // Nothing read (quiet): the cloud holds what this phone last saw, so there is nothing to merge.
    const remoteMiss = remote && !yearsSnap ? known?.base?.miss || store.missCounts(S.days) : null;
    const merged = trimTools(remote ? store.mergeStates(mine, remote, { base: known?.base || null, prefer, remoteMiss, remoteMain: stateOf }) : S);
    if (JSON.stringify(merged) !== JSON.stringify(S)) applyState(merged);
    if (paused() || cloud.user?.uid !== uid) return; // deletion started (or the user changed) meanwhile: write nothing

    // What this phone now knows of the cloud copy. No main document (new, or deleted elsewhere): upload everything.
    const next = (remote || quiet) && known ? { ...known, pushed: { ...known.pushed }, remote: { ...known.remote }, bounce: { ...known.bounce } } : { uid, pushed: {}, remote: {}, bounce: {} };
    if (yearsSnap) next.remote = readHashes;
    if (remote) {
      if (yearsSnap) next.fullAt = now;
      next.rev = m.rev; next.n = m.n;
      if (stateOf) next.base = store.syncBase(store.normalize(remote), new Date(now), yearsSnap ? store.missCounts(remote.days) : remoteMiss);
    }
    if (hd) next.hn = hd.n;
    if (legacyNow) next.legacy = legacyNow;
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

    // The main document (and the head) go in the last commit whenever anything is written, with a new rev and n + 1, so
    // other phones see the change only once every year in it is there. Too big to save: rev and n alone.
    const mainJson = JSON.stringify(rest), mh = hash(mainJson);
    const cloudMain = quiet ? known.mainHash : typeof m?.state === "string" ? hash(m.state) : undefined;
    if (cloudMain) next.mainHash = cloudMain;
    const mainDue = (!remote && !quiet) || items.length > 0 || (mh !== next.pushed.main && mh !== cloudMain);
    const mainFits = !tooBig("main", mainJson);
    if (mainDue && !mainFits) tooLarge = true;
    // What the cloud holds once the main document is written (the next three-way merge's base); taken now, before
    // any wait, so an edit made while the commit runs is not counted as already in the cloud
    const pushedBase = mainFits ? store.syncBase(S, new Date(now)) : null;
    const wrote = { at: 0, done: 0, rev: "" }; // this phone's clock around the commit with the head (measureClock)
    // (Rev and n alone only carry year changes; with nothing else to send they would just make other phones read.)
    if ((mainDue && mainFits) || (!mainFits && items.length)) {
      // Until each is committed, a document is "unsent": a retry without a new read still sends it
      next.unsent = { ...next.unsent };
      for (const w of items) next.unsent[w.id] = w.h;
      saveSeen();
      const rev = newRev();
      wrote.rev = rev;
      const main = { main: true, bytes: mainFits ? byteSize(mainJson) : 100, ops: 2 };
      const mainN = typeof m?.n === "number" ? m.n : quiet ? known.n || 0 : 0, headN = typeof hd?.n === "number" ? hd.n : 0;
      for (const group of packBatches([...items, main])) {
        const batch = fs.writeBatch(db);
        for (const w of group) {
          if (w.main) {
            batch.set(mainRef, mainFits ? { state: mainJson, updatedAt: S.updatedAt || 0, savedAt: fs.serverTimestamp(), rev, n: fs.increment(1) }
              : { savedAt: fs.serverTimestamp(), rev, n: fs.increment(1) }, { merge: true });
            batch.set(headRef, { rev, n: fs.increment(1), savedAt: fs.serverTimestamp() }, { merge: true });
          } else {
            batch.set(fs.doc(db, "users", uid, "years", w.id), { days: w.json, savedAt: fs.serverTimestamp() });
            for (const id of w.dels) batch.delete(fs.doc(db, "users", uid, "years", id));
          }
        }
        const t0 = Date.now();
        await batch.commit();
        if (group.some(w => w.main)) { wrote.at = t0; wrote.done = Date.now(); }
        // Recorded per commit, so a later one failing leaves an exact record of what is already there
        for (const w of group) {
          if (w.main) {
            if (mainFits) { next.pushed.main = mh; next.mainHash = mh; next.base = pushedBase; }
            next.rev = rev; next.n = mainN + 1; next.hn = headN + 1;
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
    if (!remote && !quiet) fullDone(mark); // nothing in the cloud to read: all of this phone's data went up
    saveSeen();
    if (wrote.at) await measureClock(fs, headRef, wrote).catch(e => console.warn("clock", e));
    setLastUid(uid);
    if (answer?.uid === uid) answer = null;
    quietDirty = false;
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
 * Everything fetched is cached (hijri-committees.js) so the date works offline.
 *
 * Editors (owner, 1 Jan 2027: "Update this month's start" was missing for the committee's editor). Editor rights are
 * learnt only by reading the committee document while signed in; the Hijri date sheet in Settings reads it every time
 * it opens, whatever the 12 h limit of refreshHijri says, and draws the button once it is known. The two reads (the
 * committee document, the months) are independent: one failing never loses the other (it used to lose the editor
 * check whenever the months query failed). The months query is an ascending id range (no index needed, under the
 * deployed rules and the new ones); the descending id order it replaced may need an index the project doesn't have. */
/** committee id -> the uid of the signed-in user when they are one of its editors (checked against cloud.user.uid,
 *  so another account signed in later is never taken for an editor). */
export const hijriEditors = {};

/** How many months a refresh reads (from last month on: the month now and one an editor set ahead; the rest stay
 *  cached); how often refreshHijri reads; how long an editor's save may take before the sheet says so. */
export const HIJRI_MONTHS = 3, HIJRI_EVERY = 12 * 3600e3, HIJRI_SAVE_MS = 20e3;
/** The first month id a refresh reads: last month by the calculated calendar (a committee is never more than a few
 *  days from it). "" when this phone has no Hijri calendar: then every month is read, as before review finding 11. */
export function hijriFrom(now = Date.now()) {
  const d = new Date(now), p = calcParts(Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000), CALENDARS.umalqura);
  if (!p?.y || !p?.m) return "";
  return p.m === 1 ? monthId(p.y - 1, 12) : monthId(p.y, p.m - 1);
}
/** Whether the signed-in user may edit committee `id` (learnt by refreshHijriCommittee). */
export const isHijriEditor = id => !!(id && cloud.user && hijriEditors[id] === cloud.user.uid);
/**
 * Fetch a committee's recent months (HIJRI_MONTHS from last month on) and (signed in) whether this user can edit
 * them, and add the months to the cache (older months stay as cached). Quiet on failure: the cache stays.
 * cloud.hijriCheck[id] = { uid, ok } records the editor check for the Hijri sheet (ok false: it couldn't be read).
 * Reading every month document on every start grew with each month (review finding 11). Nothing is read while the
 * under-13 age screen stands (age.uploadsBlocked: Zad contacts no server then); the cached months stay.
 * True when either read succeeded.
 */
export async function refreshHijriCommittee(id, now = Date.now()) {
  if (!id || !(cloud.available || cloud.user)) return false; // signed out too (the months are public), once Firebase is set up
  if (uploadsBlocked()) return false; // under 13 (age.js)
  let fs, db;
  // the database alone: a signed-out follower needs no sign-in (see "loading Firebase")
  try { ({ fs, db } = await firestore()); } catch (e) { console.warn("hijri committee", e); return false; }
  const user = cloud.user; // the committee document (its editors) is for signed-in users only; the months are public
  const col = fs.collection(db, "hijriCommittees", id, "months"), from = hijriFrom(now);
  const read = async () => fs.getDocs(from ? fs.query(col, fs.where(fs.documentId(), ">=", from), fs.limit(HIJRI_MONTHS)) : col);
  const [top, months] = await Promise.allSettled([user ? fs.getDoc(fs.doc(db, "hijriCommittees", id)) : null, read()]);
  if (user) {
    const check = (cloud.hijriCheck ||= {});
    if (top.status === "fulfilled" && cloud.user?.uid === user.uid) {
      const d = top.value, eds = d?.exists() ? d.data()?.editors : null;
      if (Array.isArray(eds) && eds.includes(user.uid)) hijriEditors[id] = user.uid; else delete hijriEditors[id];
      check[id] = { uid: user.uid, ok: true };
    } else if (top.status === "rejected") { console.warn("hijri committee editors", top.reason); check[id] = { uid: user.uid, ok: false }; }
  }
  if (months.status === "fulfilled") {
    const calc = n => calcParts(n, CALENDARS.umalqura);
    storeCommittee(id, months.value.docs.map(d => { const v = d.data(); return { id: d.id, startDate: v.startDate, note: v.note, updatedAt: v.updatedAt?.toMillis?.() || 0 }; }), calc, Date.now(), { merge: true });
  } else console.warn("hijri committee months", months.reason);
  const ok = months.status === "fulfilled" || (!!user && top.status === "fulfilled");
  if (ok) {
    try {
      render();
      if (months.status === "fulfilled") reschedule(S); // a committee's decision can move Ramadan by a day: its suhūr and iftār reminders move with it
    } catch (e) { console.warn("hijri committee", e); }
  }
  return ok;
}
/** Refresh the committee the user follows (after sign-in and when the phone comes back online): at most every
 *  HIJRI_EVERY (opening the Hijri date sheet in Settings still reads at once, editor rights included). */
export function refreshHijri(now = Date.now()) {
  const h = currentHijri();
  if (h.method !== "committee") return Promise.resolve(false);
  const at = committeeData(h.committee)?.fetchedAt || 0;
  if (at && now - at >= 0 && now - at < HIJRI_EVERY) return Promise.resolve(false);
  return refreshHijriCommittee(h.committee, now);
}
const hijriErr = (code, msg) => Object.assign(new Error(msg || code), { code });
/**
 * Editors only: set the Gregorian date of the 1st of a Hijri month. The document is exactly what the rules accept
 * (deployed and new: startDate, updatedBy = the user, updatedAt = the server's time, note up to 200 characters).
 * Throws with a code: "unauthenticated" (signed out), "offline" (no connection: nothing is queued), "permission-denied"
 * (the rules refused: not an editor), "timeout" (no answer in HIJRI_SAVE_MS: Firestore keeps trying, and the month
 * is stored here once it lands), or Firestore's own code.
 */
export async function saveCommitteeMonth(id, hy, hm, startDate, note = "", { timeout = HIJRI_SAVE_MS } = {}) {
  if (!cloud.user) throw hijriErr("unauthenticated", "not signed in");
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw hijriErr("offline");
  const { fs, db } = await firebase();
  const text = String(note).slice(0, 200), calc = n => calcParts(n, CALENDARS.umalqura);
  const write = fs.setDoc(fs.doc(db, "hijriCommittees", id, "months", monthId(hy, hm)), { startDate, updatedBy: cloud.user.uid, updatedAt: fs.serverTimestamp(), note: text })
    .then(() => { putMonth(id, hy, hm, startDate, calc, text); render(); });
  let timer = null;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(hijriErr("timeout")), timeout); });
  try { await Promise.race([write, late]); } finally { clearTimeout(timer); }
}

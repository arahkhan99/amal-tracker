/*
 * Age range from the app store (US app-store age laws: the Texas, Utah and Louisiana App Store Accountability Acts and
 * California's Digital Age Assurance Act, AB 1043, operative 1 Jan 2027). Zad is for 13 and over and never asks for a
 * birthday or an ID. In the phone apps only, Zad asks the store for the age range it already holds: Google Play Age
 * Signals on Android, Apple's Declared Age Range on iPhone (the local plugin "ZadAge": android ZadAgePlugin.java,
 * ios ZadBridgeViewController.swift). It asks each time Zad opens or comes back to the front (the owner, 2 Jan 2027;
 * at most once a minute, so a store prompt closing can't set off another ask: ageDue, views/age-gate.js).
 * Kept: only the range ("under13" | "13-17" | "18+" | "unknown"), a parent-approval state the store reports
 * ("pending" | "declined") and when it was asked, in this phone's own key (AGE_KEY). Never in S, so never backed up,
 * synced, restored or sent anywhere. Reset all data clears it (reset.js); the next open asks again.
 * What happens (ageDecision, a pure function of the store's answer):
 *  - 18+, unknown, not shared, not available (outside the regions where the store shares it, older phones, an app not
 *    installed from the store, a store error): nothing changes, nothing is shown.
 *  - 13-17: Zad works as usual. If the store says a parent has not approved (Play: a significant change pending or
 *    declined), a short screen says a parent needs to approve Zad in the store (gate "parent", Check again).
 *  - under 13: a short screen, Zad is for 13 and over (gate "child"). Nothing on the phone is deleted. Nothing is
 *    uploaded while it stands (uploadsBlocked): cloud sync pauses and sign-in is refused (cloud.js), feedback is not
 *    sent, crash reports are switched off and place names are not looked up (main.js).
 * A failed ask, or an answer without a range, never lifts a screen that is up: only a range from the store does.
 * The range is used for nothing else (no analytics, ads or personalisation), as both stores require.
 */

export const AGE_KEY = "zad-age";
export const AGE_TIMING = {
  every: 60e3, // each time Zad opens or comes back to the front, at most this often (first run: at once)
  retry: 60e3, // after a store error that may pass (no connection, Play busy): the same
  gated: 60e3, // while a screen is up: the same (Check again always asks)
  timeout: 15e3, // give up on one ask after this long (counts as an error that may pass)
};
export const RANGES = ["under13", "13-17", "18+", "unknown"];
const APPROVALS = ["pending", "declined"];

/* ---------- the store's answer → what Zad does ---------- */
const int = v => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
/** The range bucket from an age band (lower and upper are inclusive; either may be null). A band that straddles 13
 *  or 18 (possible with custom Play ranges) can't be placed, so it counts as unknown. */
export function bucket(lower, upper) {
  const lo = int(lower), hi = int(upper);
  if (hi != null && hi < 13) return "under13";
  if (lo != null && lo >= 18) return "18+";
  if (lo != null && lo >= 13 && hi != null && hi < 18) return "13-17";
  return "unknown";
}

/** The screen for a range and approval: "none" | "parent" | "child". */
const gateFor = (range, approval) => (range === "under13" ? "child" : range === "13-17" && approval ? "parent" : "none");

/**
 * The store's answer (what the ZadAge plugin resolves with) → { range, approval, gate, failed, retry }.
 *  range: RANGES; approval: "pending" | "declined" | null; gate: "none" | "parent" | "child";
 *  failed: the ask failed (no answer); retry: it failed in a way that may pass (ask again sooner).
 * Android (Play Age Signals 0.0.6): { platform: "android", applies, access, lower, upper, source, change } or
 *  { platform: "android", error, retry }. applies: the user is in a region where Play shares the age range on a
 *  mandatory basis (ApplicableAgeFeature.MANDATORY_SHARING); only then does the plugin ask, so nobody else sees Play's
 *  "share your age?" prompt. access: the AgeSignalsStatus name (SHARED, NOT_SHARED, VERIFICATION_REQUIRED). change:
 *  the SignificantChangeStatus name (APPROVED, PENDING, DECLINED) for a supervised account, else null.
 * iOS (Declared Age Range): { platform: "ios", status, lower, upper } or { platform: "ios", error, retry }.
 *  status: "sharing" (lower / upper: the shared range), "declined" (the person chose not to share), "ineligible" (not
 *  in a region where the law applies: Zad doesn't ask, so no prompt shows) or "unavailable" (older iOS).
 */
export function ageDecision(sig) {
  const out = (range, approval = null, failed = false, retry = false) => ({ range, approval, failed, retry, gate: gateFor(range, approval) });
  if (!sig || typeof sig !== "object") return out("unknown", null, true);
  if (sig.error != null) return out("unknown", null, true, sig.retry !== false);
  if (sig.platform === "android") {
    if (!sig.applies || sig.access !== "SHARED") return out("unknown");
    const range = bucket(sig.lower, sig.upper);
    const approval = sig.change === "PENDING" ? "pending" : sig.change === "DECLINED" ? "declined" : null;
    return out(range, range === "13-17" ? approval : null);
  }
  if (sig.platform === "ios") return sig.status === "sharing" ? out(bucket(sig.lower, sig.upper)) : out("unknown");
  return out("unknown");
}

/* ---------- this phone's record (never synced) ---------- */
/** { range, approval, at, retry } or null (never asked, or storage blocked). */
export function readAge(storage = globalThis.localStorage) {
  try {
    const v = JSON.parse(storage?.getItem(AGE_KEY) || "null");
    if (!v || typeof v !== "object" || !RANGES.includes(v.range) || !(+v.at > 0)) return null;
    return { range: v.range, approval: APPROVALS.includes(v.approval) ? v.approval : null, at: +v.at, retry: v.retry === true };
  } catch (e) { return null; }
}
function writeAge(rec, storage) {
  try {
    const keep = { range: rec.range, at: rec.at };
    if (rec.approval) keep.approval = rec.approval;
    if (rec.retry) keep.retry = true;
    storage?.setItem(AGE_KEY, JSON.stringify(keep));
  } catch (e) { /* storage blocked: asked again next time */ }
}
/** Forget the record (Reset all data): the next open asks again. */
export function clearAge(storage = globalThis.localStorage) {
  try { storage?.removeItem(AGE_KEY); } catch (e) { /* ignore */ }
}

/** The screen the record calls for: "none" | "parent" | "child". */
export const gateOf = rec => (rec ? gateFor(rec.range, rec.approval) : "none");
/** True while this phone's record says under 13: nothing may be uploaded (cloud.js, main.js). */
export const uploadsBlocked = (storage = globalThis.localStorage) => readAge(storage)?.range === "under13";

/** Whether it is time to ask the store again. */
export function ageDue(rec, now = Date.now(), t = AGE_TIMING) {
  if (!rec) return true;
  const since = now - rec.at;
  if (since < 0) return true; // the clock went back
  if (gateOf(rec) !== "none") return since >= t.gated;
  return since >= (rec.retry ? t.retry : t.every);
}

/**
 * The record after an ask. A known range replaces it. A failed ask keeps the range and approval it had ("retry" asks
 * again sooner when the error may pass). An answer without a range (not shared, not covered) keeps a screen that is
 * up: what the store said before stays what Zad knows until the store gives a range again.
 */
export function nextRecord(prev, d, now = Date.now()) {
  if (d.failed || (d.range === "unknown" && gateOf(prev) !== "none")) {
    return { range: prev?.range || "unknown", approval: prev?.approval || null, at: now, retry: !!(d.failed && d.retry) };
  }
  return { range: d.range, approval: d.approval, at: now, retry: false };
}

/**
 * Ask the store now and record the answer. plugin: the ZadAge plugin (get() → the answer). Resolves with
 * { rec, gate, changed } (changed: the screen to show differs from before). Never throws.
 */
export async function checkAge({ plugin, storage = globalThis.localStorage, now = () => Date.now(), timeout = AGE_TIMING.timeout } = {}) {
  const prev = readAge(storage);
  let sig, timer;
  try {
    sig = await Promise.race([
      Promise.resolve().then(() => plugin.get()),
      new Promise(res => { timer = setTimeout(() => res({ error: "timeout", retry: true }), timeout); }),
    ]);
  } catch (e) {
    // an older app without the plugin, or the bridge failed: not an answer
    sig = { error: String(e?.code || e?.message || "failed"), retry: false };
  } finally { clearTimeout(timer); }
  const rec = nextRecord(prev, ageDecision(sig), now());
  writeAge(rec, storage);
  return { rec, gate: gateOf(rec), changed: gateOf(rec) !== gateOf(prev) };
}

/* The age screens (src/age.js has the rules; phone apps only, nothing runs on the web):
 *  - "child": the store says under 13. Zad is for 13 and over; nothing on the phone is deleted, nothing is sent.
 *  - "parent": 13-17, and the store says a parent's approval is pending or was declined.
 * Either covers the whole app (above the lock screen and the tour) with one Check again button, which asks the store
 * at once. The record is asked for each time Zad starts or comes back to the front (at most once a minute: age.js
 * AGE_TIMING). While "child" stands, nothing is uploaded: cloud.js pauses sync and refuses sign-in
 * (age.uploadsBlocked), crash reports are switched off here and main.js skips the place-name lookup.
 * Under 13 and signed in to cloud backup (the owner, 2 Jan 2027): a "Delete my cloud backup" button under Check
 * again, then a confirm step on the screen itself; Delete runs the account deletion (cloud.js deleteAccount: the
 * cloud backup, sent feedback and the sign-in; this phone's data stays). Nothing is deleted without the two taps.
 */
import { registerPlugin } from "@capacitor/core";
import { A, $, onRender } from "../app.js";
import { esc } from "../util.js";
import { isNative } from "../platform.js";
import { AGE, SETTINGS } from "../strings.js";
import { readAge, gateOf, ageDue, checkAge } from "../age.js";
import { setCrashReporting, crashSupported } from "../crash.js";
import { crashChoice } from "../store.js";
import { backgroundSync, cloud, deleteAccount } from "../cloud.js";
import "../css/age.css";

let plugin = null, asking = null, shown = "none", note = "";
// the cloud backup's deletion from the under-13 screen: "" | "confirm" | "busy"; delMsg: its error or "deleted" line
let del = "", delMsg = "";
// signedShown: whether the screen drawn offers the deletion (cloud.user); done: the line once it is deleted
let signedShown = false, done = "";

const logo = `<img class="logo" src="logo/zad-symbol.png" srcset="logo/zad-symbol.png 1x, logo/zad-symbol@2x.png 2x" width="64" height="80" alt="">`;

/** The delete part of the under-13 screen: the button, or the confirm step (del), and its line. */
function deleteHtml(del, delMsg) {
  if (del === "confirm" || del === "busy") {
    const busy = del === "busy";
    return `<div class="ag-del-c" role="group" aria-labelledby="agDelQ"><p id="agDelQ">${esc(AGE.deleteConfirm)}</p>
      <div class="ag-del-bs"><button class="ag-del-no" onclick="A.ageDelete('cancel')"${busy ? " disabled" : ""}>${esc(AGE.deleteCancel)}</button><button class="ag-del-go" onclick="A.ageDelete('go')"${busy ? " disabled" : ""}>${esc(busy ? SETTINGS.deleting : AGE.deleteGo)}</button></div></div>
      <p class="ag-note err" role="alert">${esc(delMsg)}</p>`;
  }
  return `<button class="ag-del" onclick="A.ageDelete()">${esc(AGE.deleteBackup)}</button>${delMsg ? `<p class="ag-note err" role="alert">${esc(delMsg)}</p>` : ""}`;
}

/**
 * The screen's markup for a record (exported for tests and screenshots). signedIn: cloud backup is signed in (the
 * under-13 screen then offers to delete it); del / delMsg: that deletion's step and line; done: the line once it
 * has been deleted (the button is gone then).
 */
export function gateHtml(rec, { busy = false, msg = "", signedIn = false, del = "", delMsg = "", done = "" } = {}) {
  const gate = gateOf(rec);
  if (gate === "none") return "";
  const title = gate === "child" ? AGE.childTitle : AGE.parentTitle;
  const body = gate === "child" ? AGE.childBody : AGE.parentBody[rec.approval] || AGE.parentBody.pending;
  const delPart = gate !== "child" ? "" : signedIn ? deleteHtml(del, delMsg) : done ? `<p class="ag-note" role="status">${esc(done)}</p>` : "";
  return `<svg class="pattern" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="100%" height="100%" fill="url(#st)"/></svg>
    <div class="ag-in" role="alertdialog" aria-modal="true" aria-labelledby="agTitle" aria-describedby="agBody">${logo}
    <h1 id="agTitle">${esc(title)}</h1><p id="agBody">${esc(body)}</p>
    <button class="ag-check" onclick="A.ageCheck()"${busy ? " disabled" : ""}>${esc(busy ? AGE.checking : AGE.check)}</button>
    <p class="ag-note" role="status">${esc(msg)}</p>${delPart}</div>`;
}

function el() {
  let e = $("#agegate");
  if (!e && typeof document !== "undefined") {
    e = document.createElement("div");
    e.id = "agegate"; e.className = "agegate"; e.hidden = true;
    ($("#phone") || document.body).append(e);
  }
  return e;
}

function draw(busy = false) {
  const rec = readAge();
  const gate = gateOf(rec), e = el();
  if (!e) return;
  if (gate === "none") { if (!e.hidden) { e.hidden = true; e.innerHTML = ""; } return; }
  const appearing = e.hidden;
  signedShown = !!cloud.user;
  e.innerHTML = gateHtml(rec, { busy, msg: note, signedIn: signedShown, del, delMsg, done });
  e.hidden = false;
  if (appearing) e.querySelector(".ag-check")?.focus({ preventScroll: true }); // screen readers start on the screen
  else if (del === "confirm") e.querySelector(".ag-del-no")?.focus({ preventScroll: true });
}

/** Delete my cloud backup (under 13, signed in): the confirm step, then cloud.js deleteAccount. */
A.ageDelete = async step => {
  if (step === "cancel") { del = ""; delMsg = ""; draw(); return; }
  if (step !== "go") { del = "confirm"; delMsg = ""; draw(); return; }
  if (typeof navigator !== "undefined" && navigator.onLine === false) { delMsg = SETTINGS.offline; draw(); return; }
  del = "busy"; delMsg = ""; draw();
  try { await deleteAccount(); }
  catch (e) {
    console.warn("age: delete account", e);
    const cancelled = e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request" || /cancel/i.test(e.message || "");
    del = "confirm";
    delMsg = e.step === "auth" ? (cancelled ? SETTINGS.delAuthCancelled : SETTINGS.delAuthFailed) : SETTINGS.delDataFailed;
    draw();
    return;
  }
  del = ""; done = SETTINGS.deletedToast;
  draw();
};

/** What changes with the screen: uploads stop while "child" stands and come back when it lifts. */
function apply(gate) {
  const was = shown;
  shown = gate;
  if (gate === was) return;
  if (gate === "child") setCrashReporting(false).catch(() => {}); // this phone's answer is kept; only switched off
  else if (was === "child") {
    if (crashSupported() && crashChoice() === true) setCrashReporting(true).catch(() => {});
    backgroundSync();
  }
}

/** Ask the store now (one ask at a time). */
function ask() {
  if (!asking) {
    asking = checkAge({ plugin }).then(r => { apply(r.gate); return r; }).finally(() => { asking = null; });
  }
  return asking;
}

/** Check again: ask now, say so when nothing changed. */
A.ageCheck = async () => {
  note = "";
  draw(true);
  const r = await ask();
  note = r.gate === "none" ? "" : r.changed ? "" : AGE.same;
  draw();
};

/** Start: the screen from this phone's record at once, then ask the store when it's due. */
export function initAgeGate() {
  const dev = !!(import.meta.env?.DEV && globalThis.__zadAgeDev); // dev server only: the screenshot script shows a screen
  if (!isNative() && !dev) return;
  shown = gateOf(readAge());
  draw();
  // the delete button comes and goes with the sign-in (known a moment after start: cloud.js initCloud)
  onRender(() => { if (shown === "child" && !!cloud.user !== signedShown) draw(); });
  if (dev) return;
  plugin = registerPlugin("ZadAge");
  const maybe = () => { if (ageDue(readAge())) ask().then(() => { note = ""; draw(); }); };
  maybe();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) maybe(); });
}

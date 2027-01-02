/* The age screens (src/age.js has the rules; phone apps only, nothing runs on the web):
 *  - "child": the store says under 13. Zad is for 13 and over; nothing on the phone is deleted, nothing is sent.
 *  - "parent": 13-17, and the store says a parent's approval is pending or was declined.
 * Either covers the whole app (above the lock screen and the tour) with one Check again button, which asks the store
 * at once. The record is asked for at start (first run, then once a day) and when Zad comes back to the front (at
 * once while a screen is up). While "child" stands, nothing is uploaded: cloud.js pauses sync and refuses sign-in
 * (age.uploadsBlocked), crash reports are switched off here and main.js skips the place-name lookup.
 */
import { registerPlugin } from "@capacitor/core";
import { A, $ } from "../app.js";
import { esc } from "../util.js";
import { isNative } from "../platform.js";
import { AGE } from "../strings.js";
import { readAge, gateOf, ageDue, checkAge } from "../age.js";
import { setCrashReporting, crashSupported } from "../crash.js";
import { crashChoice } from "../store.js";
import { backgroundSync } from "../cloud.js";
import "../css/age.css";

let plugin = null, asking = null, shown = "none", note = "";

const logo = `<img class="logo" src="logo/zad-symbol.png" srcset="logo/zad-symbol.png 1x, logo/zad-symbol@2x.png 2x" width="64" height="80" alt="">`;

/** The screen's markup for a record (exported for tests and screenshots). */
export function gateHtml(rec, { busy = false, msg = "" } = {}) {
  const gate = gateOf(rec);
  if (gate === "none") return "";
  const title = gate === "child" ? AGE.childTitle : AGE.parentTitle;
  const body = gate === "child" ? AGE.childBody : AGE.parentBody[rec.approval] || AGE.parentBody.pending;
  return `<svg class="pattern" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="100%" height="100%" fill="url(#st)"/></svg>
    <div class="ag-in" role="alertdialog" aria-modal="true" aria-labelledby="agTitle" aria-describedby="agBody">${logo}
    <h1 id="agTitle">${esc(title)}</h1><p id="agBody">${esc(body)}</p>
    <button class="ag-check" onclick="A.ageCheck()"${busy ? " disabled" : ""}>${esc(busy ? AGE.checking : AGE.check)}</button>
    <p class="ag-note" role="status">${esc(msg)}</p></div>`;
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
  e.innerHTML = gateHtml(rec, { busy, msg: note });
  e.hidden = false;
  if (appearing) e.querySelector(".ag-check")?.focus({ preventScroll: true }); // screen readers start on the screen
}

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
  if (dev) return;
  plugin = registerPlugin("ZadAge");
  const maybe = () => { if (ageDue(readAge())) ask().then(() => { note = ""; draw(); }); };
  maybe();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) maybe(); });
}

/*
 * The one question the first sync of an account on this phone may ask (src/cloud.js ask / answerChoice; sync review of
 * 1 Jan 2027, findings 1 and 6). Nothing is uploaded until it is answered.
 *   kind "first":  this phone and the backup both have make-ups, and they differ: Use the backup · Keep this phone's
 *   kind "switch": this phone last synced with another account and has its data: Start fresh from this account (only when
 *                  this account has a backup) · Add this phone's data · Cancel (signs out again)
 * Closing the sheet without an answer leaves sync paused for this account; Settings → Cloud backup asks again.
 * Also A.syncNotice: the short note when the phone signed itself out (the account was deleted elsewhere).
 */
import { A, openSheet, closeSheet, toast, render } from "../app.js";
import { cloud, answerChoice } from "../cloud.js";
import { SYNC_CHOICE as T } from "../strings.js";

const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const btn = (cls, pick, label) => `<button type="button" class="btn ${cls}" onclick="A.syncPick('${pick}')">${esc(label)}</button>`;

/** The sheet for cloud.choice (empty string when there is none). */
export function syncChoiceHtml(c = cloud.choice) {
  if (!c) return "";
  if (c.kind === "first") {
    return `<h3>${esc(T.firstTitle)}</h3><p>${esc(T.firstBody(c.backup, c.here))}</p>
    <div class="cta">${btn("ghost", "local", T.keepPhone)}${btn("primary", "remote", T.useBackup)}</div>
    <p class="note">${esc(T.firstNote)}</p>`;
  }
  return `<h3>${esc(T.switchTitle)}</h3><p>${esc(T.switchBody)}</p>
  ${c.hasBackup ? `<div class="cta">${btn("primary", "fresh", T.fresh)}</div>` : ""}
  <div class="cta">${btn("ghost", "cancel", T.cancel)}${btn(c.hasBackup ? "ghost" : "primary", "add", T.add)}</div>
  ${c.hasBackup ? `<p class="note">${esc(T.freshNote)}</p>` : ""}`;
}

A.syncChoice = () => { if (cloud.choice) openSheet(syncChoiceHtml()); };
A.syncPick = async pick => {
  closeSheet();
  try { await answerChoice(pick); } catch (e) { console.warn("sync choice", e); }
  render();
};
A.syncNotice = msg => { toast(msg); render(); };

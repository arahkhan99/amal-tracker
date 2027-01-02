/*
 * The one question the first sync of an account on this phone may ask (src/cloud.js ask / answerChoice; sync review of
 * 1 Jan 2027, findings 1 and 6). Nothing is uploaded until it is answered.
 *   kind "first":  this phone and the backup both have make-ups, and they differ: Use the backup · Keep this phone's
 *   kind "switch": this phone last synced with another account and has its data: Start fresh from this account (only when
 *                  this account has a backup) · Add this phone's data · Cancel (signs out again)
 * Start fresh first saves this phone's data to a backup file, quietly (the owner, 2 Jan 2027: platform.js keepFile,
 * backup-file.js), and says in one line where it is. If the file can't be saved nothing is replaced: the question
 * comes back with the error.
 * Closing the sheet without an answer leaves sync paused for this account; Settings → Cloud backup asks again.
 * Also A.syncNotice: the short note when the phone signed itself out (the account was deleted elsewhere).
 */
import { Capacitor } from "@capacitor/core";
import { S, A, openSheet, closeSheet, toast, render } from "../app.js";
import { cloud, answerChoice } from "../cloud.js";
import { keepFile } from "../platform.js";
import { backupName, backupText } from "../backup-file.js";
import { markBackedUp } from "../backup-nudge.js";
import { SYNC_CHOICE as T, COMMON } from "../strings.js";

const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const btn = (cls, pick, label) => `<button type="button" class="btn ${cls}" onclick="A.syncPick('${pick}')">${esc(label)}</button>`;

/** The sheet for cloud.choice (empty string when there is none); `error`: a line above it (the copy couldn't be saved). */
export function syncChoiceHtml(c = cloud.choice, error = "") {
  if (!c) return "";
  if (c.kind === "first") {
    return `<h3>${esc(T.firstTitle)}</h3><p>${esc(T.firstBody(c.backup, c.here))}</p>
    <div class="cta">${btn("ghost", "local", T.keepPhone)}${btn("primary", "remote", T.useBackup)}</div>
    <p class="note">${esc(T.firstNote)}</p>`;
  }
  return `<h3>${esc(T.switchTitle)}</h3>${error ? `<p class="note err" role="alert">${esc(error)}</p>` : ""}<p>${esc(T.switchBody)}</p>
  ${c.hasBackup ? `<div class="cta">${btn("primary", "fresh", T.fresh)}</div>` : ""}
  <div class="cta">${btn("ghost", "cancel", T.cancel)}${btn(c.hasBackup ? "ghost" : "primary", "add", T.add)}</div>
  ${c.hasBackup ? `<p class="note">${esc(T.freshNote)}</p>` : ""}`;
}

/** Where keepFile put the copy, in the words of this platform ("Documents › zad-backup-2027-01-02-1432.json"). */
export function whereLine(where, name, platform = Capacitor.getPlatform()) {
  if (where === "documents") return platform === "ios" ? T.whereFiles(name) : T.whereDocuments(name);
  if (where === "external") return T.whereExternal(name);
  if (where === "data") return T.whereApp(name);
  return T.whereDownload(name);
}
/** Save this phone's data to a backup file before Start fresh replaces it. Resolves with the line saying where. */
export async function keepCopy(now = new Date()) {
  const name = backupName(now, { time: true });
  const where = await keepFile(name, backupText(S), "application/json");
  markBackedUp(); // a file backup, as Back up to a file (backup-nudge.js)
  return whereLine(where, name);
}

A.syncChoice = () => { if (cloud.choice) openSheet(syncChoiceHtml()); };
A.syncPick = async pick => {
  closeSheet();
  if (pick === "fresh") {
    let line;
    try { line = await keepCopy(); } catch (e) {
      // no copy, no replacing: the question again, with the error
      console.warn("sync choice: backup file", e);
      if (cloud.choice) openSheet(syncChoiceHtml(cloud.choice, T.saveFailed));
      else toast(T.saveFailed);
      return;
    }
    openSheet(`<h3>${esc(T.savedTitle)}</h3><p>${esc(line)}</p><div class="cta"><button type="button" class="btn primary" onclick="A.closeSheet()">${esc(COMMON.gotIt)}</button></div>`);
  }
  try { await answerChoice(pick); } catch (e) { console.warn("sync choice", e); }
  render();
};
A.syncNotice = msg => { toast(msg); render(); };

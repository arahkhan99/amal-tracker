/* What's new: one calm screen, shown once to people who used Zad before the redesign, on the first open after the
 * update. Never to new users: finishing set-up marks it seen (views/onboarding.js completeSetup).
 * The flag lives in S.profile.whatsNew, so it travels with the cloud backup: a backup restored from before the
 * update shows it once on the new phone, and never again after Continue.
 * The rule and the markup are here (no DOM, so tests can use them); views/onboarding.js draws it in #v-onboard. */
import { esc } from "../util.js";
import { WHATS_NEW as W, FEEDBACK } from "../strings.js";

/** Bump only for a change big enough to explain again. */
export const WHATS_NEW_ID = "redesign-2026-11";

/** True for someone who finished set-up before this version and hasn't seen this screen. */
export const whatsNewDue = S => !!S?.profile?.onboarded && S.profile.whatsNew !== WHATS_NEW_ID;

/** Record that it was seen (or isn't needed: a new user who has just finished set-up). The short update notes
 *  below count as seen too: the new look's screen (or set-up) is enough for one day. */
export function markWhatsNewSeen(S) {
  if (S?.profile) { S.profile.whatsNew = WHATS_NEW_ID; markNotesSeen(S); }
}

/* ---------- the short "What's new" sheet after an update (Jan 2027) ----------
 * A few one-line highlights (strings UPDATE_NOTES), once, the first time Zad opens after an update that has new
 * notes. The build's own version is a timestamp that changes with every build, so the notes carry their own
 * version (NOTES_VERSION, "YYYY.MM.DD"): bump it when UPDATE_NOTES changes. S.profile.notesSeen holds the last one
 * shown, compared part by part (notesDue). New users never see it (set-up marks it seen). Settings → About opens it
 * any time. */
export const NOTES_VERSION = "2027.01.01";

/** Compare two dotted versions ("2027.01.01" < "2027.01.15" < "2027.2"): -1, 0 or 1. Missing parts are 0. */
export function compareVersions(a, b) {
  const x = String(a || "").split(/[.-]/).map(n => parseInt(n, 10) || 0), y = String(b || "").split(/[.-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}
/** True for someone already using Zad who hasn't seen this version's notes (and not while the new look's screen is due). */
export const notesDue = S => !!S?.profile?.onboarded && !whatsNewDue(S) && compareVersions(S.profile.notesSeen, NOTES_VERSION) < 0;
export function markNotesSeen(S) {
  if (S?.profile && compareVersions(S.profile.notesSeen, NOTES_VERSION) < 0) S.profile.notesSeen = NOTES_VERSION;
}

// one small outline icon per highlight: the tab bar, the tasbīh beads, a goal, the Jumuʿah tile, the crescent
const NOTE_ICON = [
  '<rect x="3" y="15" width="18" height="6" rx="3"/><path d="M8 18h.01M12 18h.01M16 18h.01"/>',
  '<circle cx="12" cy="5" r="2"/><circle cx="6.5" cy="9" r="2"/><circle cx="17.5" cy="9" r="2"/><circle cx="8" cy="15.5" r="2"/><circle cx="16" cy="15.5" r="2"/><path d="M12 19.5v2"/>',
  '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".6"/>',
  '<path d="M4 20V10l8-6 8 6v10"/><path d="M9.5 20v-5a2.5 2.5 0 0 1 5 0v5"/>',
  '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
];
/** The sheet's markup (title, the highlights, Continue). */
export function notesBody(N) {
  const rows = N.lines.map((t, i) => `<div class="wn-row"><span class="ob-ico"><svg viewBox="0 0 24 24" aria-hidden="true">${NOTE_ICON[i] || NOTE_ICON[0]}</svg></span><span class="t">${esc(t)}</span></div>`).join("");
  return `<div class="sh wn-sh"><h3>${esc(N.title)}</h3><div class="wn-rows">${rows}</div>
    <div class="cta"><button class="btn primary" data-f="notes-ok" onclick="A.closeSheet()">${esc(N.cont)}</button></div>
    <button type="button" class="fb-rep" data-f="notes-report" onclick="A.reportProblem()"><span>${esc(FEEDBACK.whatsNewReport)}</span></button></div>`;
}

// one small outline icon per line: Today's two parts, the calendar, Read, one-tap logging
const ICON = [
  '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  '<path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5z"/><path d="M12 6.5v13"/>',
  '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
];

/** The screen's body (logo, title, the four lines). `logo` is the set-up logo markup. */
export function whatsNewBody(logo = "") {
  const rows = W.lines.map((t, i) => `<div class="ob-row"><span class="ob-ico"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[i] || ICON[3]}</svg></span><span class="t"><b>${esc(t)}</b></span></div>`).join("");
  return `<div class="ob-readyhead">${logo}</div><header class="ob-head"><h1>${esc(W.title)}</h1><p class="ob-sub">${esc(W.lead)}</p></header>
  <div class="ob-card ob-list wn">${rows}</div>`;
}

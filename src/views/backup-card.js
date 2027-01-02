/* The backup reminder card at the bottom of Today (rules and bookkeeping: src/backup-nudge.js). One line, Back up
 * (the same file backup as Settings → Privacy & data, A.backup), Not now, and "Turn on cloud backup" where cloud
 * backup exists (A.cloudSheet). Its switch is in Settings → Privacy & data. */
import { S, A, render } from "../app.js";
import { cloud } from "../cloud.js";
import { esc } from "../util.js";
import { BACKUP_NUDGE as B, COMMON } from "../strings.js";
import { nudgeDue, nudgeInfo, recordDays, markShown, markDismissed } from "../backup-nudge.js";
import "../css/backup.css";

/** Signed in, or not known yet (the sign-in is restored a moment after start: cloud.authKnown), counts as covered. */
const covered = () => cloud.available && (!!cloud.user || !cloud.authKnown);

/** The card, or "" when it isn't due. Drawing it the first time starts a round (backup-nudge.js). */
export function backupCard(now = Date.now()) {
  const due = nudgeDue({ n: nudgeInfo(), signedIn: covered(), days: recordDays(S.days), now });
  if (!due.show) return "";
  if (due.start) markShown(now);
  const icon = `<svg class="bk-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V5M7 9l5-5 5 5M4 20h16"/></svg>`;
  return `<div class="zt-bk" role="region" aria-label="${esc(B.setting)}"><p>${icon}<span>${esc(B.line)}</span></p>
  <div class="bk-row"><button type="button" class="go" onclick="A.bkBackUp()">${esc(B.backUp)}</button><button type="button" class="later" onclick="A.bkNotNow()">${esc(COMMON.notNow)}</button>${cloud.available ? `<button type="button" class="cl" onclick="A.cloudSheet()">${esc(B.cloud)}</button>` : ""}</div></div>`;
}
A.bkBackUp = async () => { if (await A.backup()) render(); };
A.bkNotNow = () => { markDismissed(); render(); };

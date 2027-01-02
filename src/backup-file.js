/*
 * The backup file: everything in S as JSON, restorable with Settings → Privacy & data → Restore from a file.
 * Written by "Back up to a file" (views/settings.js A.backup, shared or saved by the user) and, quietly and first, by
 * "Start fresh from this account" (views/sync-choice.js: the data about to be replaced; the owner, 2 Jan 2027).
 */
import { SETTINGS_X as X } from "./strings.js";

const p2 = n => String(n).padStart(2, "0");
/**
 * "zad-backup-2027-01-02.json"; with `time` "zad-backup-2027-01-02-1432.json" (local time), so a second copy kept the
 * same day doesn't overwrite the first.
 */
export function backupName(now = new Date(), { time = false } = {}) {
  const day = time ? `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}` : now.toISOString().slice(0, 10);
  return `${X.csvFile}-backup-${day}.json`;
}
/** The file's text. */
export const backupText = S => JSON.stringify(S, null, 1);

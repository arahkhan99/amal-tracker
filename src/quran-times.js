/*
 * Read → Qurʾān (1 Jan 2027, owner): the sūrats read at a set time show only in their time; the rest are behind
 * "All sūrats". The Manzil always shows (it can be read at any time). No new timing here: each row uses the window
 * the app already has for it in src/reading.js (the same ones For today uses):
 * - al-Kahf: Jumuʿah, from Thursday's Maghrib until Friday's Maghrib (isJumuah, FRIDAY_ENDS_AT_MAGHRIB);
 * - ad-Dukhān: Thursday night, from Thursday's Maghrib until Friday's Fajr (isThursdayNight);
 * - al-Mulk and al-Wāqiʿah: the night, from Maghrib until Fajr (readWhen "now");
 * - Yā-Sīn: the morning reading from Fajr until Zuhr, the evening one from ʿAsr until Fajr (readWhen "now" for
 *   yasinAm or yasinPm), so it is hidden between Zuhr and ʿAsr.
 * An id this file does not know has no time in the app and always shows.
 */
import { readWhen, isJumuah, isThursdayNight } from "./reading.js";

/** The Qurʾān chapter's sūrat rows, in their order. */
export const SURAH_ROWS = ["kahf", "mulk", "waqiah", "dukhan", "yasin"];

/** Whether row `id` is in its time at `now`. */
export function rowInTime(id, now, settings) {
  switch (id) {
    case "kahf": return isJumuah(now, settings);
    case "dukhan": return isThursdayNight(now, settings);
    case "mulk": case "waqiah": return readWhen(id, now, settings) === "now";
    case "yasin": return readWhen("yasinAm", now, settings) === "now" || readWhen("yasinPm", now, settings) === "now";
    default: return true;
  }
}

/** The sūrat rows to show now, in order. */
export const rowsNow = (now, settings) => SURAH_ROWS.filter(id => rowInTime(id, now, settings));

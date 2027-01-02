/*
 * The gate for Ramadan's reviewed text: the 30 daily cards (R-H), the duʿās (R-D), the Eid cards (R-E) and the app's
 * lines that need the scholar's OK (src/content/ramadan-lines.js). docs/content/ramadan.md is STILL UNDER REVIEW, so
 * RAMADAN_CONTENT_APPROVED is false: then nothing here loads, every getter returns null and the cards, duʿās and
 * reminders that need it don't show. Nothing unreviewed reaches users.
 * To release: the scholar approves docs/content/ramadan.md → `node scripts/ramadan-content.mjs` → set the flag true.
 * A test build can show it with VITE_RAMADAN_CONTENT_PREVIEW=1 (never for a release).
 * While the flag is false the data is a dynamic import in a branch the bundler drops, so it isn't in the app at all.
 */
export const RAMADAN_CONTENT_APPROVED = false;
const ON = RAMADAN_CONTENT_APPROVED || import.meta.env.VITE_RAMADAN_CONTENT_PREVIEW === "1";

let data = null, loading = null;
/** Whether the reviewed text may show. */
export const contentOn = () => ON;
/** Load the text (once). Resolves to null while it isn't approved. */
export function loadRamadanContent() {
  if (!ON) return Promise.resolve(null);
  if (data) return Promise.resolve(data);
  loading ||= Promise.all([import("./content/ramadan.js"), import("./content/ramadan-lines.js")])
    .then(([c, l]) => (data = { dua: c.RAMADAN_DUA, cards: c.RAMADAN_CARDS, eid: c.EID_CARDS, lines: l.RAMADAN_LINES }))
    .catch(() => { loading = null; return null; });
  return loading;
}
/** The loaded text, or null (not approved, or not loaded yet: call loadRamadanContent and draw again). */
export const ramadanContent = () => (ON ? data : null);

/** The daily card R-H{n} (1..30), or null. */
export const dayCard = n => ramadanContent()?.cards.find(c => c.id === `R-H${String(n).padStart(2, "0")}`) || null;
/** A duʿāʾ by id ("R-D05"), or null. R-D02 and R-D03 are never loaded (source not found). */
export const dua = id => ramadanContent()?.dua.find(d => d.id === id) || null;
/** An Eid card (1: the first Eid, 2: six days of Shawwāl), or null. */
export const eidCard = n => ramadanContent()?.eid.find(c => c.id === `R-E0${n}`) || null;
/** A reviewed line (RAMADAN_LINES key), or "" while it isn't approved. */
export const line = k => ramadanContent()?.lines?.[k] || "";

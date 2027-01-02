// The reader's Go to sheet (1 Jan 2027): a Juzʾ wheel and a Sūrat wheel side by side, and the page. Turning one
// moves the other to match, always by the open mushaf's own index (public/quran/<id>/index.json), so the juzʾ shown
// is the one the reader's title bar shows on that page:
// - a juzʾ: its first page, and the sūrat that page begins in;
// - a sūrat: its first page (the one with its header), and the juzʾ that page is in;
// - a page: the juzʾ it is in, and the sūrat it begins in.
// Go opens the page. Pure functions only (no DOM), so they can be tested in Node.

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(+n) || lo));

/** The juzʾ (1–30) page p is in. */
export const juzOfPage = (ix, p) => Math.max(1, ix.juzStartPage.filter(x => x <= p).length);
/** The sūrat page p begins in (its first āyah's sūrat). */
export const surahAtPage = (ix, p) => ix.pageStart?.[p - 1]?.[0] || 1;

/** { juz, surah, page } for juzʾ j. */
export function goFromJuz(ix, j) {
  j = clamp(j, 1, 30);
  const page = ix.juzStartPage[j - 1];
  return { juz: j, surah: surahAtPage(ix, page), page };
}
/** { juz, surah, page } for sūrat s. */
export function goFromSurah(ix, s) {
  s = clamp(s, 1, 114);
  const page = ix.surahStartPage[s - 1];
  return { juz: juzOfPage(ix, page), surah: s, page };
}
/** { juz, surah, page } for page p (kept within the mushaf). */
export function goFromPage(ix, p) {
  const page = clamp(p, 1, ix.pages);
  return { juz: juzOfPage(ix, page), surah: surahAtPage(ix, page), page };
}

/* Ramadan: the app's lines that need the scholar's OK before they show (drafted in docs/plan/ramadan.md).
 * DRAFT, like src/content/ramadan.js: the app shows none of it until src/ramadan-content.js sets
 * RAMADAN_CONTENT_APPROVED = true. Written for the review; no Arabic, no hadith text. */
export const RAMADAN_LINES = {
  // the Ṣadaqat al-Fiṭr reminder (from day 27 until Eid): Zad never states an amount
  fitr: "Give your Ṣadaqat al-Fiṭr before the Eid prayer. It is due for each member of the household. Ask your local masjid for this year's amount.",
  // its notification (day 27, 10:00)
  fitrBody: "Give it before the Eid prayer. Ask your local masjid for this year's amount.",
  // the odd-night card, under the duʿāʾ R-D05 (never "tonight is Laylat al-Qadr")
  oddNight: "Seek it in every odd night of the last ten.",
  // the odd-night notification's body
  oddNightBody: "Seek Laylat al-Qadr tonight.",
  // the notifications' second lines (R-H08; Maʿārif al-Hadīth vol. 3 p. 127)
  suhoorBody: "Eat something, even a sip of water: there is blessing in suḥūr.",
  iftarBody: "May Allah accept your fast. A duʿāʾ at ifṭār is answered.",
  // Make-ups after Ramadan (Ascent to Felicity p. 129)
  mkIntention: "Make-up fasts need the intention the night before, as a make-up.",
  // the iʿtikāf note (R-H22 and the odd-night card)
  itikaf: "The sunnah iʿtikāf is the last ten days of Ramadan. Men sit in the masjid; women in the place set aside for prayer at home. Ask your local scholar for the rulings.",
};

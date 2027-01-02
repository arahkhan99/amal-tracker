/* Forty durūd: list (DL1, numbered rows) and a one-at-a-time reader. */
import { A, S, NOW, esc, I, T, open, redraw, part, persist, prune, prefs, tickAmal, untickAmal, amalIs, toast, openSheet, headWords, head, info, COMMON, APP, store } from "./core.js";
import { DURUD, DURUD_META } from "../../tools/data/durud.js";
import { commit } from "../../app.js";
import { TT } from "./strings-tools.js";
import { doneBar } from "./donebar.js";
import { markDurudDay, isReadDone, isJumuah, jumuahKey } from "../../reading.js";
import { goalsOn } from "../../goals.js";
import { goalFor } from "../goals.js";
import { GOALS, READ } from "../../strings.js";

/**
 * The day the forty count for, and their salawāt tick with them: Thursday after Maghrib already belongs to Friday
 * (reading.jumuahKey, the same day as Read's durūd tick), so a Thursday night's forty count once, on Friday.
 */
export const durudKey = (now = NOW()) => jumuahKey(now, S.settings);
/** Jumuʿah for durūd: Thursday's Maghrib until Friday's (reading.isJumuah, FRIDAY_ENDS_AT_MAGHRIB). */
export const isFridayish = (now = NOW()) => isJumuah(now, S.settings);
const dayState = (key = durudKey(), make = false) => {
  const d = make ? part("durud", {}) : (S.tools?.durud || {});
  if (make) return (d[key] ||= { read: [] });
  return d[key] || { read: [] };
};
export const readCount = key => dayState(key).read.length;
export const durudDone = key => readCount(key) >= DURUD.length;
const nextUnread = key => { const r = new Set(dayState(key).read); return DURUD.find(d => !r.has(d.n))?.n || null; };
export const minutes = () => Math.max(1, Math.round(DURUD.reduce((a, d) => a + d.ar.split(/\s+/).length, 0) / 80));

/* ---------- list ---------- */
export function durudView() {
  const key = durudKey(), st = dayState(key), read = new Set(st.read), n = read.size;
  const next = nextUnread(key);
  const fri = isFridayish();
  const cta = n >= DURUD.length ? `<button class="tl-cta ghost" onclick="A.tlDurudRestart()">${TT.restart}</button>`
    : `<button class="tl-cta" onclick="A.tlDurudOpen(${next || 1})">${I.play} ${n ? TT.continueFrom(next) : TT.startAll}</button>
      ${isReadDone(S, "durud", NOW()) ? `<p class="tl-dticked">${I.check}<span>${esc(TT.durudBarTicked)}</span></p>` : ""}
      <button type="button" class="tl-dall" onclick="A.tlDurudAll()" aria-label="${esc(TT.durudAllLabel)}">${I.check}${esc(TT.durudAll)}</button>`;
  const rows = DURUD.map(d => `<button type="button" class="tl-drow${read.has(d.n) ? " done" : ""}" onclick="A.tlDurudOpen(${d.n})" aria-label="${TT.durudNo(d.n)}${read.has(d.n) ? ", " + TT.durudReadToday : ""}">
      <span class="tl-dn">${d.n}</span><span class="tl-dt"><span class="tl-dar" lang="ar" dir="rtl">${esc(headWords(d.ar, 5))}</span>${d.isTashahhud ? `<small>${TT.tashahhud}</small>` : ""}</span>
      <span class="tl-dk">${read.has(d.n) ? I.check : ""}</span></button>`).join("");
  return `${head({ title: TT.durudTitle, ar: TT.durudAr, sub: DURUD_META.compiler.replace(" Kandhlawi", "") })}
    <div class="tl-card tl-dtop"><div class="tl-kick"><span>${TT.durudToday}</span><b>${TT.durudOf(n)}</b></div><div class="tl-bar g"><i style="width:${Math.round(100 * n / DURUD.length)}%"></i></div>${cta}</div>
    <div class="tl-fri${fri ? " on" : ""}"><span class="tl-frib">${I.flower}</span><div><b>${esc(DURUD_META.recommendation.replace(/\.$/, ""))}</b><small>${fri ? esc(READ.durudFriday) : TT.durudSub}</small></div>${info("durud")}</div>
    ${goalLink()}<div class="tl-card tl-dlist">${rows}</div>${doneBar("durud") ? `<div class="rd-gap"></div>${doneBar("durud")}` : `<div class="space"></div>`}`;
}

/** "Make this a daily goal" (personal goals, views/goals.js) while no goal counts the forty durūd: it opens the set-goal
 *  sheet set to every day (Fridays only, or any days, is one tap there). */
function goalLink() {
  if (!goalsOn(S) || goalFor(S, "read", { id: "durud" })) return "";
  return `<button type="button" class="tl-goal" data-f="durud-goal" onclick="A.openSetGoal({source:'read',id:'durud',dw:null,from:'durud'})">${GOALS.makeDaily}</button>`;
}

/* ---------- reader ---------- */
export function durudReadView() {
  const d = DURUD[T.durudN - 1] || DURUD[0];
  const key = durudKey(), read = new Set(dayState(key).read), pr = prefs();
  const last = d.n === DURUD.length;
  return `${head({ title: TT.durudNo(d.n), sub: read.has(d.n) ? TT.durudReadToday : "", back: "A.tlBack()", right: `<button type="button" class="tl-hbtn lite aa" aria-label="${TT.aa}" onclick="A.tlAa('durud')">Aa</button>` })}
    <div class="tl-bar g tl-thin"><i style="width:${Math.round(100 * read.size / DURUD.length)}%"></i></div>
    <div class="tl-card tl-dread">
      <p class="tl-ar big" lang="ar" dir="rtl">${esc(d.ar)}</p>
      ${pr.translit ? `<p class="tl-tr">${esc(d.transliteration)}</p>` : ""}
      ${pr.translation ? `<p class="tl-en">${esc(d.translation)}</p>` : ""}
      ${d.isTashahhud ? `<p class="tl-note">${TT.tashahhud}</p>` : ""}
      ${d.note ? `<p class="tl-note">${esc(d.note)}</p>` : ""}
    </div>
    ${doneBar("durud", { prev: d.n === 1 ? "" : `A.tlDurudOpen(${d.n - 1})`, next: `A.tlDurudRead(${d.n})` }) || `<div class="tl-dock"><button class="tl-cta ghost small" ${d.n === 1 ? "disabled" : ""} onclick="A.tlDurudOpen(${d.n - 1})">${TT.prev}</button>
      <button class="tl-cta" onclick="A.tlDurudRead(${d.n})">${I.check} ${last ? TT.readLast : TT.readNext}</button></div>
    <div class="space"></div>`}`;
}

A.tlDurudOpen = n => open("durudRead", { durudN: n });
A.tlDurudRead = n => {
  const key = durudKey(), st = dayState(key, true);
  if (!st.read.includes(n)) st.read.push(n);
  prune(S.tools.durud, store.READER_KEEP.durud);
  if (st.read.length >= DURUD.length && !st.done) {
    st.done = Date.now();
    store.noteToolSet(S, `durud/${key}/done`);
    const ticked = tickAmal("salawat", key, String(DURUD.length)); // the same day as the done stamp: one good deed
    markDurudDay(S, key); // the day log too (day.reads.durud): what Provisions count once the history is trimmed
    commit();
    open("durud");
    // Undo names the day and whether the tick was added here, so it takes back exactly that, even after midnight
    openSheet(`<h3>${TT.durudCompleteTitle}</h3><p>${TT.durudCompleteBody}</p><p class="note">${TT.durudTicked}</p><div class="cta"><button class="btn ghost" onclick="A.tlDurudUndo('${key}',${ticked})">${COMMON.undo}</button><button class="btn primary" onclick="A.closeSheet()">${COMMON.done}</button></div>`);
    return;
  }
  persist();
  const nx = nextUnread(key);
  if (n < DURUD.length) open("durudRead", { durudN: n + 1 }); else open("durud");
  void nx;
};
/**
 * "Mark all 40 read" (read from a book, or on one's own): all forty ticked in the list at once, as reading the last one
 * does (the Durūd / Salawāt deed, day.reads), with Undo in the toast putting back exactly what was there (1 Jan 2027).
 * The done bar (Jumuʿah, or Durūd as a daily deed) ticks the Durūd / Salawāt deed only: salawāt can be any count, so
 * it doesn't tick the forty here (the list says "Durūd ticked off for today" instead).
 */
A.tlDurudAll = () => {
  const key = durudKey();
  const snap = JSON.stringify({ tools: S.tools || {}, days: { [key]: S.days[key] ?? null } });
  const st = dayState(key, true);
  st.read = DURUD.map(d => d.n);
  if (!st.done) {
    st.done = Date.now();
    store.noteToolSet(S, `durud/${key}/done`);
    tickAmal("salawat", key, String(DURUD.length)); // on the done stamp's day (Thursday night: Friday)
  }
  markDurudDay(S, key);
  prune(S.tools.durud, store.READER_KEEP.durud);
  commit();
  toast(TT.durudAllToast, { undo: () => {
    const s = JSON.parse(snap);
    store.restoreTools(S, s.tools);
    for (const [k, d] of Object.entries(s.days)) {
      if (d) { S.days[k] = d; d.u = Date.now(); } else if (S.days[k]) S.days[k] = { prayers: {}, amal: {}, note: "", u: Date.now() };
    }
    commit();
  } });
};
/** The completion sheet's Undo: the done stamp, the salawāt tick (only if finishing added it) and the day log, on day `key`. */
A.tlDurudUndo = (key = durudKey(), ticked = true) => {
  store.clearToolStamp(S, `durud/${key}/done`);
  if (ticked) untickAmal("salawat", key);
  markDurudDay(S, key);
  commit(); A.closeSheet(); toast(TT.undone);
};
A.tlDurudRestart = () => { const key = durudKey(), st = dayState(key, true); st.read = []; store.clearToolStamp(S, `durud/${key}/done`); markDurudDay(S, key); persist(); redraw(); };

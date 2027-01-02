/*
 * Ramadan on screen (rules: src/ramadan.js; spec docs/plan/ramadan.md, local only). Nothing shows outside Ramadan,
 * except Settings → Ramadan from the middle of Shaʿbān (to set the reminders up before) and the hidden preview.
 * - Today (views/home.js): one compact card (two lines, 1 Jan 2027, so all five prayers still fit without scrolling)
 *   between the prayer in the arch and the list: "Ramadan · Day 12" with Suhūr and Iftār (today's Fajr and Maghrib
 *   from the user's own prayer times; the one due next in gold), then the countdown ("Iftār in 2 h 14 min", ticked with
 *   the hero's) and today's fast (Fasting · Not fasting; after Maghrib "Did you complete today's fast?" Yes · No).
 *   After Maghrib the Hijri day has turned: "Ramadan · Night 13" ("Odd night 23" on the odd nights of the last ten).
 *   On Eid day: "Eid Mubārak" and the month's summary. The reviewed text (daily card, duʿās, Sadaqat al-Fitr, Eid
 *   cards) comes only from src/ramadan-content.js, which shows nothing until the scholar approves it.
 * - The fast's sheet (today, or a day from the calendar): Fasted · Not fasting with a reason (illness, travel, hayd or
 *   nifās, another reason); each reason adds one make-up fast (store.setFast). The reason is private: it shows only
 *   inside the app, never on a widget, a notification or the lock screen.
 * - Make-ups: "4 from Ramadan 1448" under Fasts, and once after Ramadan "You have 4 fasts to make up".
 * - Settings → Ramadan: Ramadan on Today (Automatic / Off) and the three reminders (src/notify.js).
 * - The hidden preview: Settings → About, tap the version 5 times → "Ramadan preview" (this app run only).
 * Styles: css/ramadan.css.
 */
import "../css/ramadan.css";
import { S, A, NOW, todayKey, commit, toast, openSheet, closeSheet, render } from "../app.js";
import * as store from "../store.js";
import { timesFor } from "../times.js";
import { addDays, parseKey, fmt12, esc, DOW, MON } from "../util.js";
import { RAMADAN as R, COMMON, TODAY, APP, WEEK_UI, SETTINGS_X } from "../strings.js";
import { isNative, notificationsGranted, requestNotifications } from "../platform.js";
import { reschedule } from "../notify.js";
import { ramadanNow, ramadanInfo, ramadanOn, ramadanSettings, suhoorEnd, SUHOOR_MARGINS, SUHOOR_MARGIN_ON, inSeason, isEid, shawwalDay, dailyCard, fitrDue, ramadanKeys, fastsSummary, previewShiftFor, setPreviewShift, previewOn, ramadanHijri, FAST_REASONS } from "../ramadan.js";
import { contentOn, loadRamadanContent, ramadanContent, dayCard, dua, eidCard, line } from "../ramadan-content.js";
import { committeeById } from "../hijri-committees.js";
import { currentHijri } from "../hijri.js";
import { snapshotDays, restoreSnapshot } from "../today.js";
import { isOn, toolVisible } from "../features.js";
import { goalOf, planStatus } from "../quran-goal.js";

const I = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>', chev: '<path d="M9 6l6 6-6 6"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>', dash: '<path d="M7 12h10"/>',
};
const ic = (n, cls = "i") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
const hm = ms => { const m = Math.max(0, Math.round(ms / 60000)); return TODAY.hm(Math.floor(m / 60), m % 60); };
const undoOf = snap => ({ undo: () => { restoreSnapshot(S, snap); commit(); } });
const closeBtn = `<button class="z-cls" onclick="A.closeSheet()" aria-label="${esc(COMMON.close)}">${ic("close", "")}</button>`;
const dayName = key => { const d = parseKey(key); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()].slice(0, 3)}`; };

/* ---------- where we are ---------- */
/** ramadan.ramadanNow for `now` with the user's prayer times, or null (not Ramadan, or Ramadan mode off). */
export function rNow(now = NOW()) {
  if (!ramadanOn(S)) return null;
  const t = timesFor(now, S.settings), tt = timesFor(addDays(now, 1), S.settings);
  return ramadanNow(now, { fajr: t.Fajr, maghrib: t.Maghrib, nextFajr: tt.Fajr, margin: ramadanSettings(S).suhoorMargin });
}
/** What the card counts down to now ("suhoor" / "iftar"): Today redraws when it changes (views/home.js model). */
export const ramadanSig = (now = NOW()) => { const rn = rNow(now); return rn ? `${rn.phase}${rn.next || ""}` : ""; };
/** Eid day with Ramadan mode on. */
export const eidToday = (now = NOW()) => ramadanOn(S) && isEid(now);
/** "Eid Mubārak," for Today's greeting on Eid day, else "". */
export const eidGreeting = (now = NOW()) => (eidToday(now) ? R.eidMubarak : "");

// the reviewed text loads once, when it is wanted (never while it isn't approved)
let asked = false;
const wantContent = () => { if (contentOn() && !ramadanContent() && !asked) { asked = true; loadRamadanContent().then(d => { if (d) render(); }); } };

/* ---------- Today: the card ---------- */
/** The countdown in the time due next ("in 2 h 14 min"), or "" (the hero's 20 s tick rewrites it: views/home.js tickOnly). */
export function ramadanCountdown(now = NOW(), rn = rNow(now)) {
  return rn?.at ? TODAY.in(hm(rn.at - now)) : "";
}
function kicker(rn) {
  const { info, phase } = rn;
  if (phase === "eve") return R.beginsTomorrow;
  // an odd night of the last ten says so in the kicker ("Odd night 23"), not on a line of its own (the compact card)
  if (phase === "evening" && rn.night && rn.odd) return R.oddNightKick(rn.night);
  if (phase === "evening") return rn.night ? R.nightKick(rn.night) : info.eidTomorrow ? R.eidTomorrow : info.day ? R.dayKick(info.day) : "";
  return R.dayKick(info.day);
}
/*
 * Compact (owner, 1 Jan 2027: "all the prayer times still show without any scrolling"): two short lines, so the
 * greeting, the arch, this card and all five prayers (and sunrise) fit a 360 × 780 phone above the tab bar, even while
 * a prayer's Prayed button is up:
 *   RAMADAN · DAY 13                Suhūr 5:29   Iftār 5:27        (the one due next in gold)
 *   Iftār in 2 h 22 min                  [✓ Fasting] [Not fasting]
 * After Maghrib, until the fast is logged, the second line is the question: Did you complete today's fast? [Yes] [No].
 * Once logged: the countdown and what was logged, with Change. Suhūr is always before dawn and iftār after sunset,
 * so the times go without AM / PM. "Follow your local masjid…" is in Settings → Ramadan.
 */
/** "Iftār in 2 h 14 min" (the label hides on narrow phones; the hero's 20 s tick rewrites the em: views/home.js tickOnly). */
function nextLine(rn, cd) {
  if (!cd || !rn.next) return "";
  return `<span class="zt-ram-nx"><span class="zt-ram-nl">${esc(rn.next === "suhoor" ? R.suhoorShort : R.iftar)} </span><em class="zt-ram-cd">${esc(cd)}</em></span>`;
}
/** The second line: today's fast (the two buttons, the question after Maghrib, or what was logged) after the countdown. */
function fastRow(rn, key, next) {
  if (!rn.logDay) return next ? `<div class="zt-ram-fast">${next}</div>` : "";
  const f = store.fastOf(S, key), evening = rn.phase === "evening";
  if (f.status) {
    const txt = f.status === "fasted" ? (evening ? R.fastedToday : R.fasting) : R.notFastingWhy(R.why[f.why]);
    const ex = f.status === "notFasting" && f.why === "hayd" ? `<p class="zt-ram-ex">${ic("moon")}${esc(R.excusedLine)}</p>` : "";
    // not fasting: no countdown to ifṭār, so what was logged (with its reason) has the line to itself
    return `<div class="zt-ram-fast done">${f.status === "fasted" ? next : ""}<span class="zt-ram-lg"><span class="zt-ram-st${f.status === "fasted" ? " ok" : ""}">${ic(f.status === "fasted" ? "check" : "dash", "")}</span><span class="l">${esc(txt)}</span><button type="button" class="zt-link" data-f="rm-change" onclick="A.rmFastSheet('${key}')">${esc(R.change)}</button></span></div>${ex}`;
  }
  // in the daytime the two buttons say it all; after Maghrib the question, answered Yes / No (read aloud in full)
  const yes = evening ? R.yesShort : R.fastingShort, no = evening ? R.noShort : R.notFasting;
  const lbl = (short, full) => (short === full ? "" : ` aria-label="${esc(full)}"`);
  const bs = `<div class="zt-ram-bs"><button type="button" class="zt-ram-b yes" data-f="rm-fasted"${lbl(yes, evening ? R.fastedBtn : R.fasting)} onclick="A.rmFast('fasted','${key}')">${ic("check")}${esc(yes)}</button><button type="button" class="zt-ram-b" data-f="rm-not"${lbl(no, R.notFasting)} onclick="A.rmFastSheet('${key}',true)">${esc(no)}</button></div>`;
  return `<div class="zt-ram-fast${evening ? " ev" : ""}">${evening ? `<p class="q">${esc(R.didYou)}</p>` : next}${bs}</div>`;
}
/** The two times on the first line: today's before Maghrib, the next day's after it (and on the last day of Shaʿbān). */
function tiles(rn, now) {
  const { phase } = rn;
  if (phase === "evening" && !rn.night) return ""; // the night before Eid: no suhūr
  const d = phase === "evening" || phase === "eve" ? addDays(now, 1) : now;
  const t = timesFor(d, S.settings);
  // read aloud in full ("Suhūr ends 5:29 AM"): the words the card leaves out are there for screen readers (.vh)
  const tile = (k, label, full, at) => {
    const [tm, ap] = fmt12(at).split(" "), lab = full === label ? esc(label) : `<span aria-hidden="true">${esc(label)}</span><span class="vh">${esc(full)}</span>`;
    return `<span class="zt-ram-t${rn.next === k ? " due" : ""}"><small>${lab}</small><b>${tm}<span class="vh"> ${ap}</span></b></span>`;
  };
  return `<span class="zt-ram-tiles">${tile("suhoor", R.suhoorShort, R.suhoorEnds, suhoorEnd(t.Fajr, S))}${tile("iftar", R.iftar, R.iftar, t.Maghrib)}</span>`;
}
function eidCardHTML(now) {
  const y = ramadanHijri(now)?.y, s = y ? fastsSummary(S, ramadanKeys(y, now)) : null;
  const bits = [];
  if (s && s.fasted + s.missed) { bits.push(R.fastsKept(s.fasted, s.days)); if (s.missed) bits.push(R.toMakeUp(s.missed)); }
  if (s?.tarawih && isOn(S, "sunnah")) bits.push(R.tarawihNights(s.tarawih));
  return `<section class="zt-card zt-ram eid" data-f="ramadan"><div class="zt-ram-hd"><span class="zt-ram-k">${esc(R.eidKick)}</span>${previewOn() ? `<em class="zt-ram-pv">${esc(R.preview)}</em>` : ""}</div>
    <p class="zt-ram-eid">${esc(R.eidMubarak)}</p>${bits.length ? `<p class="zt-ram-sum">${esc(bits.join(" · "))}</p>` : ""}</section>`;
}
/**
 * The card between the arch and the list (views/home.js leadHTML), and the Sadaqat al-Fitr reminder under it
 * (reviewed text only). "" outside Ramadan.
 */
export function ramadanLead(now = NOW(), key = todayKey()) {
  if (eidToday(now)) return eidCardHTML(now) + fitrCard(now, key);
  const rn = rNow(now);
  if (!rn) return "";
  wantContent();
  const { info, phase } = rn;
  // a committee still to announce the start: one soft line, from Maghrib of 29 Shaʿbān
  if (info.startMaybe) {
    if (phase !== "evening") return "";
    const c = committeeById(currentHijri().committee);
    return `<section class="zt-card zt-ram soft" data-f="ramadan"><p class="zt-ram-soft">${ic("moon")}<span>${esc(R.mayBegin(c?.short || R.committee))}</span></p></section>`;
  }
  const cd = ramadanCountdown(now, rn), odd = phase === "evening" && rn.odd;
  const soft = phase === "evening" && info.eidMaybe ? `<p class="zt-ram-soft">${ic("moon")}<span>${esc(R.mayEid)}</span></p>` : "";
  const tl = tiles(rn, now);
  // compact: see above (the preview's tag sits on the card's edge, so it takes no line)
  return `<section class="zt-card zt-ram${phase === "evening" ? " night" : ""}${odd ? " odd" : ""}" data-f="ramadan">
    ${previewOn() ? `<em class="zt-ram-pv">${esc(R.preview)}</em>` : ""}<div class="zt-ram-hd"><span class="zt-ram-k"${odd ? ` title="${esc(R.oddTag)}"` : ""}>${esc(kicker(rn))}</span>${tl}</div>
    ${soft}${fastRow(rn, key, tl ? nextLine(rn, cd) : "")}</section>${fitrCard(now, key)}`;
}

/* ---------- the reviewed cards (content module only) ---------- */
const dismissed = id => ramadanSettings(S).dismissed.includes(id);
A.rmHide = id => {
  const r = (S.settings.ramadan ||= {});
  r.dismissed = [...new Set([...(Array.isArray(r.dismissed) ? r.dismissed : []), id])].slice(-20);
  commit();
};
/** The year's "given" mark: any day of this Ramadan or Eid day with day.fitr. */
const fitrGiven = (now, y) => fastsSummary(S, ramadanKeys(y, now)).fitr;
function fitrCard(now, key) {
  if (!ramadanOn(S) || !fitrDue(now) || !line("fitr")) return "";
  const y = ramadanHijri(now)?.y, id = `fitr-${y}`;
  if (dismissed(id) || fitrGiven(now, y)) return "";
  if (isEid(now) && now >= timesFor(now, S.settings).Dhuhr) return ""; // before the Eid prayer only
  return `<section class="zt-card zt-fitr" data-f="rm-fitr"><div class="zt-ram-hd"><span class="zt-ram-k">${esc(R.fitrTitle)}</span><button type="button" class="zt-x" aria-label="${esc(R.hide)}" onclick="A.rmHide('${id}')">${ic("close", "")}</button></div>
    <p class="zt-fitr-t">${esc(line("fitr"))}</p><button type="button" class="zt-btn sm sec" data-f="rm-fitr-given" onclick="A.rmFitr('${key}')">${ic("check")}${esc(R.fitrGiven)}</button></section>`;
}
/** "I've given it": day.fitr on today, and the Charity deed ticked (one good deed, as any charity that day). */
A.rmFitr = (key = todayKey()) => {
  const snap = snapshotDays(S, key), day = store.setFitr(S, key, true, NOW()); // stamped: another phone's edit keeps it
  if (S.amalList.some(a => a.id === "sadaqah") && !day.amal.sadaqah?.done) store.setAmal(S, key, "sadaqah", true, R.fitrTitle);
  commit(); toast(R.fitrDone, undoOf(snap));
};

/** The daily card's row under the pills on Today (views/home.js restHTML), or "". */
export function ramadanRest(now = NOW()) {
  if (!ramadanOn(S)) return "";
  const offer = planOffer(now);
  if (!contentOn()) return offer;
  wantContent();
  const c = cardNow(now);
  return offer + (c ? `<button type="button" class="zt-line zt-ramc" data-f="rm-card" onclick="A.rmCard()"><span class="l"><small>${esc(c.kick)}</small>${esc(c.item.title)}</span>${ic("chev", "i zt-cv")}</button>` : "");
}
/**
 * The Qurʾān planner's Ramadan preset, offered once: from the last week of Shaʿbān to day 3, until it is hidden or a
 * Ramadan plan is made (views/quran-goal.js A.qgPlan, "Start on 1 Ramadan, finish by Eid", once, twice or 3 times).
 */
function planOffer(now) {
  if (!toolVisible(S, "quran")) return "";
  const p = ramadanHijri(now);
  if (!p || !((p.m === 8 && p.d >= 23) || (p.m === 9 && p.d <= 3))) return "";
  const id = `plan-${p.y}`;
  if (dismissed(id) || goalOf(S)?.ramadan) return "";
  return `<div class="zt-line zt-ramc zt-ramp"><button type="button" class="l" data-f="rm-plan" onclick="A.rmPlan()"><small>${esc(R.name)}</small>${esc(R.planOffer)}</button><button type="button" class="zt-x" aria-label="${esc(R.hide)}" onclick="A.rmHide('${id}')">${ic("close", "")}</button></div>`;
}
A.rmPlan = () => A.qgPlan?.({ mode: "ramadan", from: "start", times: 1 });
/** What the card slot shows now: { kick, item, kind }, or null. */
function cardNow(now) {
  const sw = shawwalDay(now);
  if (sw === 1) { const it = eidCard(1); return it ? { kick: R.eidCardKick, item: it, kind: "eid" } : null; }
  if (sw >= 2 && sw <= 8) { const it = eidCard(2); return it ? { kick: R.eidCardKick, item: it, kind: "eid" } : null; }
  const c = dailyCard(rNow(now));
  if (!c) return null;
  if (c.kind === "oddNight") { const it = dua("R-D05"); return it ? { kick: R.oddKick(c.night), item: it, kind: "odd" } : null; }
  const it = dayCard(c.n);
  return it ? { kick: R.cardKick(c.n), item: it, kind: "day" } : null;
}
const meta = it => {
  const rows = [[WEEK_UI.narrator, it.narrator], [WEEK_UI.collection, it.collection], [WEEK_UI.source, it.src]].filter(r => r[1]);
  return rows.length ? `<dl class="z-wm">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : "";
};
/** One reviewed item in a sheet: title, Arabic, transliteration, meaning, then narrator · collection · source. */
const itemHTML = (it, extra = "") => `<h3 class="z-rmh">${esc(it.title)}</h3>${it.ar ? `<div class="z-ar" lang="ar" dir="rtl">${esc(it.ar)}</div>` : ""}${it.tr ? `<div class="z-tr">${esc(it.tr)}</div>` : ""}<div class="z-en${it.ar ? " z-mn" : ""}">${esc(it.en)}</div>${extra}${meta(it)}${it.draft ? `<p class="z-fine">${esc(APP.draftFlag)}</p>` : ""}`;
A.rmCard = () => {
  const c = cardNow(NOW());
  if (!c) return;
  const extra = c.kind === "odd" && line("oddNight") ? `<p class="z-rmline">${esc(line("oddNight"))}</p>` : "";
  const duas = ramadanContent()?.dua?.length ? `<button class="z-gbtn" onclick="A.rmDuas()">${esc(R.duasBtn)}</button>` : "";
  openSheet(`<div class="z-sh z-wd rm-sh"><div class="z-lhd"><span class="z-kick">${esc(c.kick)}</span>${closeBtn}</div>${itemHTML(c.item, extra)}
    <div class="z-shfoot">${duas}<button class="z-pbtn" onclick="A.closeSheet()">${esc(COMMON.done)}</button></div></div>`);
};
/** The Ramadan duʿāʾs (reviewed set only; R-D02 and R-D03 are never loaded). */
A.rmDuas = () => {
  const list = ramadanContent()?.dua || [];
  if (!list.length) return;
  openSheet(`<div class="z-sh z-wd rm-sh"><div class="z-lhd"><span class="z-kick">${esc(R.duasTitle)}</span>${closeBtn}</div>${list.map(d => `<div class="rm-dua">${itemHTML(d)}</div>`).join("")}
    <div class="z-shfoot"><button class="z-pbtn" onclick="A.closeSheet()">${esc(COMMON.done)}</button></div></div>`);
};

/* ---------- the fast's sheet (Today, the calendar's day sheet) ---------- */
let sheetFrom = "";
A.rmFast = (status, key = todayKey()) => {
  const snap = snapshotDays(S, key);
  if (!store.setFast(S, key, status, null, NOW())) return;
  back(key); commit();
  toast(status ? R.fastedToast : R.clearedToast, undoOf(snap));
};
A.rmWhy = (why, key = todayKey()) => {
  const snap = snapshotDays(S, key);
  if (!store.setFast(S, key, "notFasting", why, NOW())) return;
  back(key); commit();
  toast(isOn(S, "makeups") ? R.addedToast : R.loggedToast, undoOf(snap));
};
/** After a choice: back to the calendar's day sheet when it was opened from there, else closed. */
function back(key) { if (sheetFrom === "day" && A.daySheet) A.daySheet(key); else closeSheet(); }
/**
 * Fasted, or not fasting with a reason. whyOnly: from "Not fasting" on Today (the reasons only). from "day": the
 * calendar's day sheet (its Back returns there). The hayd reason shows only while excused days are on (Settings).
 */
A.rmFastSheet = (key = todayKey(), whyOnly = false, from = "") => {
  sheetFrom = from;
  const f = store.fastOf(S, key), isToday = key === todayKey();
  const reasons = FAST_REASONS.filter(w => w !== "hayd" || S.settings.excusedDays !== false || f.why === "hayd");
  const opt = (on, act, label, f0, mk = "") => `<div class="z-opt${on ? " z-sel" : ""}"><button class="z-optb" data-f="${f0}" aria-pressed="${on}" onclick="${act}">${mk}<span class="z-t"><b>${esc(label)}</b></span></button>${on ? ic("check", "z-i z-cv z-on") : ic("chev", "z-i z-cv")}</div>`;
  const fasted = whyOnly ? "" : opt(f.status === "fasted", `A.rmFast('fasted','${key}')`, isToday ? R.fasting : R.fastedToday, "rm-o-fasted", `<span class="z-mk z-o">${ic("check", "")}</span>`);
  const rows = reasons.map(w => opt(f.status === "notFasting" && f.why === w, `A.rmWhy('${w}','${key}')`, R.why[w], `rm-o-${w}`, `<span class="z-mk">${w === "hayd" ? ic("moon", "") : ic("dash", "")}</span>`)).join("");
  const clear = f.status ? `<p class="z-fine"><button class="z-link" data-f="rm-clear" onclick="A.rmFast(null,'${key}')">${esc(R.clear)}</button></p>` : "";
  openSheet(`<div class="z-sh rm-sh"><div class="z-lhd"><div><h3>${esc(whyOnly ? R.whyTitle : R.fastHead)}</h3><p class="z-sub">${esc(isToday ? COMMON.today : dayName(key))} · ${esc(R.whySub)}</p></div>${closeBtn}</div>
    <div class="z-opts">${fasted}${whyOnly ? "" : `<p class="z-lsec">${esc(R.notFasting)}</p>`}${rows}</div>${clear}
    <div class="z-shfoot">${from === "day" ? `<button class="z-pbtn" onclick="A.daySheet('${key}')">${esc(COMMON.back)}</button>` : `<button class="z-tbtn" onclick="A.closeSheet()">${esc(COMMON.cancel)}</button>`}</div></div>`);
};
/** The calendar's day sheet: a "Fast" line on a Ramadan day (views/calendar.js dayHTML), or "". */
export function fastDayLine(key, icon) {
  if (!ramadanOn(S) || !ramadanInfo(key)?.day) return "";
  const f = store.fastOf(S, key);
  const v = f.status === "fasted" ? R.fastedToday : f.status ? R.notFastingWhy(R.why[f.why]) : R.fastNone;
  return `<button type="button" class="dline" data-f="rm-dline" onclick="A.rmFastSheet('${key}',false,'day')">${icon}<span class="l">${esc(R.fastRow)}</span><span class="v">${esc(v)}</span>${ic("chev", "i cv")}</button>`;
}

/* ---------- Make-ups ---------- */
/** The Ramadan the Make-ups screen talks about: this one, or the one that just ended (in Shawwāl). */
function lastRamadan(now) {
  const p = ramadanHijri(now);
  if (!p || !(p.m === 9 || p.m === 10)) return null;
  const s = fastsSummary(S, ramadanKeys(p.y, now));
  return { year: p.y, after: p.m === 10, missed: s.missed };
}
/** "4 from Ramadan 1448" under Fasts (views/qada.js), or "". */
export function fastsFromRamadan(now = NOW()) {
  if (!ramadanOn(S)) return "";
  const r = lastRamadan(now);
  return r?.missed ? R.mkFrom(r.missed, r.year) : "";
}
/** Once after Ramadan (Shawwāl, until hidden): "You have 4 fasts to make up from Ramadan." */
export function makeupsRamadanCard(now = NOW()) {
  if (!ramadanOn(S)) return "";
  const r = lastRamadan(now), id = r ? `mk-${r.year}` : "";
  if (!r?.after || !r.missed || dismissed(id) || S.qada.fasts <= 0) return "";
  const note = line("mkIntention");
  return `<div class="zt-card pad mk-ram" data-f="rm-mk"><div class="zt-ram-hd"><span class="zt-ram-k">${esc(R.summaryTitle(r.year))}</span><button type="button" class="zt-x" aria-label="${esc(R.hide)}" onclick="A.rmHide('${id}')">${ic("close", "")}</button></div>
    <p class="mk-ram-t">${esc(R.mkCard(r.missed))}</p>${note ? `<p class="mk-ram-n">${esc(note)}</p>` : ""}</div>`;
}

/* ---------- Progress: the month so far ---------- */
/**
 * Progress → Reflections, during Ramadan and in Shawwāl: "Ramadan 1448" · 12 of 29 fasts kept · 1 to make up ·
 * Tarāwīh 11 nights · Qurʾān 240 of 610 pages (a Ramadan plan of the Qurʾān goal). From the day log, nothing stored.
 */
export function ramadanSummaryCard(now = NOW()) {
  if (!ramadanOn(S)) return "";
  const p = ramadanHijri(now);
  if (!p || !(p.m === 9 || p.m === 10)) return "";
  const keys = ramadanKeys(p.y, now), s = fastsSummary(S, keys);
  const bits = [];
  // during the month "11 fasts kept"; after it "27 of 29 fasts kept"
  if (s.fasted + s.missed) { bits.push(p.m === 9 ? R.fastsSoFar(s.fasted) : R.fastsKept(s.fasted, s.days)); if (s.missed) bits.push(R.toMakeUp(s.missed)); }
  if (s.tarawih && isOn(S, "sunnah")) bits.push(R.tarawihNights(s.tarawih));
  const g = goalOf(S);
  if (g?.ramadan && keys[0] && g.startKey === keys[0]) { const ps = planStatus(S, g, now); if (ps.read) bits.push(R.khatm(ps.read, ps.toRead)); }
  if (!bits.length) return "";
  return `<div class="zt-card pad rm-sum" data-f="rm-summary"><div class="zt-ram-hd"><span class="zt-ram-k">${esc(R.summaryTitle(p.y))}</span>${previewOn() ? `<em class="zt-ram-pv">${esc(R.preview)}</em>` : ""}</div><p class="rm-sum-t">${esc(bits.join(" · "))}</p></div>`;
}

/* ---------- Settings → Ramadan ---------- */
/** Whether Settings shows Ramadan now: from 15 Shaʿbān until Eid day (ramadan.inSeason), or with the preview on. */
export const ramadanSettingsShown = (now = NOW()) => inSeason(now) || previewOn();
A.rmSet = async (k, v) => {
  const r = (S.settings.ramadan ||= {});
  if (k === "mode") r.mode = r.mode === "off" ? "auto" : "off";
  else r[k] = typeof v === "boolean" ? v : !ramadanSettings(S)[k];
  commit();
  // a reminder switched on (or Ramadan mode, with its reminders): ask for notifications when they aren't allowed yet,
  // as Settings → Reminders' switches do (the user's own tap)
  const s = ramadanSettings(S), any = s.suhoorAlert || s.iftarAlert || s.oddNights;
  const on = k === "mode" ? s.mode !== "off" && any : ["suhoorAlert", "iftarAlert", "oddNights"].includes(k) && s[k];
  if (on && isNative() && !(await notificationsGranted())) {
    if (await requestNotifications()) reschedule(S); else toast(SETTINGS_X.notifDenied);
  }
};
/** The suhūr margin: no argument switches it on (SUHOOR_MARGIN_ON) or off; 5 / 10 / 15 picks the minutes. */
A.rmMargin = n => {
  const r = (S.settings.ramadan ||= {});
  r.suhoorMargin = SUHOOR_MARGINS.includes(n) ? n : ramadanSettings(S).suhoorMargin ? 0 : SUHOOR_MARGIN_ON;
  commit();
};
/** The page's body. h: the Settings helpers ({ head, group, switchRow }). */
export function ramadanSettingsPage({ head, group, switchRow }) {
  const r = ramadanSettings(S), on = r.mode !== "off", m = r.suhoorMargin;
  // the margin's minutes under its switch while it is on (as Reminders' "before it ends" row)
  const mins = SUHOOR_MARGINS.map(x => `<button class="${m === x ? "on" : ""}" aria-pressed="${m === x}" onclick="A.rmMargin(${x})">${esc(COMMON.minutes(x))}</button>`).join("");
  return `${head(R.settingsRow)}${group("", [
    switchRow({ icon: "moon", tone: "green", title: R.mode, sub: R.modeSub, key: "rm-mode", on, fn: "A.rmSet('mode')" }),
    ...(on ? [switchRow({ icon: "history", title: R.suhoorMargin, sub: m ? R.suhoorMarginOn(m) : R.suhoorMarginOff, key: "rm-margin", on: !!m, fn: "A.rmMargin()",
      extra: m ? `<div class="leadseg"><div class="seg" role="group" aria-label="${esc(R.suhoorMargin)}">${mins}</div></div>` : "" })] : []),
  ], `${R.settingsLead} ${R.followMasjid}`)}${on ? group(R.remindersHead, [
    switchRow({ icon: "sunrise", title: R.suhoorAlert, sub: m ? R.suhoorAlertSubMargin : R.suhoorAlertSub, key: "rm-suhoor", on: r.suhoorAlert, fn: "A.rmSet('suhoorAlert')" }),
    switchRow({ icon: "sun", title: R.iftarAlert, sub: R.iftarAlertSub, key: "rm-iftar", on: r.iftarAlert, fn: "A.rmSet('iftarAlert')" }),
    switchRow({ icon: "moon", title: R.oddNightsAlert, sub: R.oddNightsAlertSub, key: "rm-odd", on: r.oddNights, fn: "A.rmSet('oddNights')" }),
  ]) : ""}<div class="space"></div>`;
}
/** The row's value on Settings' main page ("On" / "Off"). */
export const ramadanSettingsValue = () => (ramadanOn(S) ? COMMON.on : COMMON.off);

/* ---------- the hidden preview (Settings → About: tap the version 5 times) ---------- */
const PV_KEY = "zad-ramadan-preview";
let taps = 0, tapAt = 0;
const readPv = () => { try { return JSON.parse(sessionStorage.getItem(PV_KEY) || "null"); } catch (e) { return null; } };
const writePv = v => { try { sessionStorage.setItem(PV_KEY, JSON.stringify(v)); } catch (e) { /* private mode: this run only */ } mem = v; };
let mem = null;
const pv = () => mem || readPv() || { unlocked: false, n: null };
/** Whether the preview row shows in About (unlocked this app run). */
export const previewUnlocked = () => !!pv().unlocked;
/** The preview's value for the About row: "Off", "Day 12", "Eid". */
export const previewValue = () => (pv().n == null ? R.previewOff : R.previewValue(pv().n));
/** The version row's tap: the fifth within a few seconds unlocks the preview row. */
A.rmVersionTap = () => {
  const t = Date.now();
  taps = t - tapAt < 1500 ? taps + 1 : 1; tapAt = t;
  if (taps >= 5 && !previewUnlocked()) { writePv({ ...pv(), unlocked: true }); toast(R.previewUnlocked); render(); }
};
function applyPreview(n) {
  const shift = n == null ? 0 : previewShiftFor(n, NOW());
  if (n != null && shift == null) { toast(R.previewNone); return false; }
  setPreviewShift(shift || 0);
  return true;
}
A.rmPreview = n => {
  if (!applyPreview(n)) return;
  writePv({ unlocked: true, n });
  commit(); // redraws; the reschedule plans no Ramadan reminders while the preview is on (pretend dates: notify.js)
  A.rmPreviewSheet();
};
A.rmPreviewStep = d => { const cur = pv().n; const n = cur === "eid" ? 30 : cur == null ? 1 : cur; A.rmPreview(Math.max(0, Math.min(30, n + d))); };
A.rmPreviewSheet = () => {
  const cur = pv().n;
  const chip = (v, label) => `<button type="button" class="${cur === v ? "on" : ""}" aria-pressed="${cur === v}" onclick="A.rmPreview(${v === "eid" ? "'eid'" : v})">${esc(label)}</button>`;
  const picks = [[null, R.previewOff], [0, R.previewEve], [1, R.previewDay(1)], [12, R.previewDay(12)], [21, R.previewDay(21)], [23, R.previewDay(23)], [27, R.previewDay(27)], [29, R.previewDay(29)], [30, R.previewDay(30)], ["eid", R.previewEid]];
  openSheet(`<div class="z-sh rm-sh"><div class="z-lhd"><div><h3>${esc(R.previewTitle)}</h3><p class="z-sub">${esc(R.previewLead)}</p></div>${closeBtn}</div>
    <div class="z-stp rm-pvs"><button type="button" aria-label="−1" onclick="A.rmPreviewStep(-1)">−</button><b>${esc(cur == null ? R.previewOff : R.previewValue(cur))}</b><button type="button" aria-label="+1" onclick="A.rmPreviewStep(1)">+</button></div>
    <div class="rm-pvc">${picks.map(([v, l]) => chip(v, l)).join("")}</div>
    <div class="z-shfoot"><button class="z-pbtn" onclick="A.closeSheet()">${esc(COMMON.done)}</button></div></div>`);
};

/* ---------- start ---------- */
/**
 * main.js, once everything is loaded (the Hijri settings are registered by then): the preview of this app run, if
 * one was chosen, and the frozen record of a Ramadan that has ended (S.ramadanLog[year]: Progress can show it after
 * the day logs are trimmed; last-saved-wins like the settings).
 */
export function initRamadan(now = NOW()) {
  const p = pv();
  if (p.n != null) applyPreview(p.n);
  try {
    const h = ramadanHijri(now);
    if (h?.m === 10 && !S.ramadanLog?.[h.y]) {
      const s = fastsSummary(S, ramadanKeys(h.y, now));
      if (s.fasted + s.missed) { (S.ramadanLog ||= {})[h.y] = { fasted: s.fasted, notFasting: s.notFasting, tarawih: s.tarawih, fitr: s.fitr, days: s.days }; store.save(S); }
    }
  } catch (e) { /* the record is a convenience only */ }
}

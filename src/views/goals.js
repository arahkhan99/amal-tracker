/*
 * Personal goals on screen (Dec 2026; free). The owner's choice from design-review/mockups2/redesign/goals (out/01-08)
 * and goals-options: P1 + P3 (Progress → Goals, and set right where the deed is done), C1 + C3 (templates → one set-goal
 * sheet; "A small start" from the last 7 days), V2 + V1 (the Weeks view first, the Month calendar one tap away), the
 * extras inside a goal (x-options) and Pause (x-pause). Rules: src/goals.js; data: src/goals-data.js. Styles: css/goals.css.
 *
 * ---------------------------------------------------------------------------------------------------------------
 * API FOR OTHER FEATURES (Tasbīḥ, the readers, later a teacher's checklist)
 *   A.openSetGoal(opts)   (also exported as openSetGoal) opens the set-goal sheet, filled in, over whatever is on screen.
 *                         If a goal for the same thing already runs, its own sheet opens to change it.
 *     opts: { source, ...settings, target?, stretch?, per?, dw?, from? }
 *       source  "tasbih" | "quran" | "durud" | "read" | "nafl" | "prayers" | "adhkar" | "deed" | "fast" | "mutalaah" | "custom" …
 *               (a key of goals.SOURCES)
 *       settings, by source: tasbih { unit: "three.istighfar" }, read { id: "durud" | "mulk" | … }, nafl { k: "tahajjud" },
 *               prayers { lvl: "ontime" | "cong" | "prayed", prayer?: "Fajr" }, adhkar { which?: "morning" }, deed { id },
 *               mutalaah { unit: "pages" | "min" }, custom { name, unit }; or pass them as p: { … }
 *       target  the number (a day, or a week with per: "week"); stretch: a higher mark; dw: [0-6] days of the week
 *       from    where it was set, shown in the Progress list: "tasbih" | "reader" | "durud" (default: the source)
 *     e.g. A.openSetGoal({ source: "tasbih", unit: "three.istighfar", target: 100 })
 *   goalFor(S, source, settings)   the goal running for that thing today, or null (to show "64 of 100" in the feature)
 *   goalLineFor(S, goal)           its line today: "64 of 100", "Done", "Paused until Sat 2 January"
 * ---------------------------------------------------------------------------------------------------------------
 *
 * Where goals show: Progress → Goals (a chapter beside Reflections, while Progress is on); the Good deeds sheet on Today
 * lists today's goals with their amounts (no new card on Today); the day sheet from a goal's calendar. Nothing here runs
 * on a timer. Status is never colour alone: met is a filled disc with a tick, exceeded the same inside a gold ring, not
 * met an empty ring with an arc, not counted a dotted ring; every mark has its words in the row's label.
 */
import { S, UI, A, NOW, todayKey, commit, openSheet as openSheetRaw, closeSheet, toast, render } from "../app.js";
import { dkey, parseKey, addDays, esc, MON, MON3 } from "../util.js";
import { weekDates } from "../times.js";
import { GOALS as G, COMMON, prayerName, READ } from "../strings.js";
import { PRAYERS } from "../util.js";
import * as GL from "../goals.js";
import * as GD from "../goals-data.js";
import { goalOf as quranGoal, setGoal as setQuranGoal, dayReading } from "../quran-goal.js";

/* ---------- icons and marks ---------- */
const IC = {
  arch: '<path d="M5.5 20.5V10.5C5.5 7.5 9 5.5 12 3.5c3 2 6.5 4 6.5 7v10zM9.5 20.5v-5a2.5 2.5 0 0 1 5 0v5"/>',
  sun: '<circle cx="12" cy="12" r="3.2"/><path d="M12 4v2M12 18v2M4 12h2M18 12h2"/>',
  book: '<path d="M12 6.5C10.3 5.2 7.6 4.8 4 5v13c3.6-.2 6.3.2 8 1.5 1.7-1.3 4.4-1.7 8-1.5V5c-3.6-.2-6.3.2-8 1.5zM12 6.5v13"/>',
  heart: '<path d="M12 19.5s-7-4.3-7-9.6A3.9 3.9 0 0 1 12 7.6a3.9 3.9 0 0 1 7 2.3c0 5.3-7 9.6-7 9.6z"/>',
  pen: '<path d="M5 19l1-4 10-10 3 3-10 10z"/><path d="M14 7l3 3"/>',
  moon: '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/>',
  leaf: '<path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z"/><path d="M5 19l7-7"/>',
  sparkle: '<path d="M12 4v4M12 16v4M4 12h4M16 12h4M6.8 6.8l2.2 2.2M15 15l2.2 2.2M6.8 17.2L9 15M15 9l2.2-2.2"/>',
  beads: '<circle cx="12" cy="5.2" r="1.7"/><circle cx="17.6" cy="8.4" r="1.7"/><circle cx="17.6" cy="14.6" r="1.7"/><circle cx="12" cy="17.8" r="1.7"/><circle cx="6.4" cy="14.6" r="1.7"/><circle cx="6.4" cy="8.4" r="1.7"/><path d="M12 19.5v2.5"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6" fill="currentColor"/>',
  hand: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V11M11 10.5V5a1.5 1.5 0 0 1 3 0v5.5M14 10.5V6.5a1.5 1.5 0 0 1 3 0V14c0 3.6-2.4 6.5-6 6.5-2.4 0-4-1.3-5.2-3.2L4 14.2a1.4 1.4 0 0 1 2.3-1.6L8 15"/>',
  undo: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5v4h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', chev: '<path d="M9 5l7 7-7 7"/>', back: '<path d="M15 5l-7 7 7 7"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>', dots: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01"/>', pause: '<path d="M9 6.5v11M15 6.5v11"/>',
  cal: '<rect x="4" y="5.5" width="16" height="14.5" rx="3"/><path d="M8 3.5v4M16 3.5v4M4 10h16"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
};
const ic = (n, cls = "i") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${IC[n] || ""}</svg>`;
const f1 = x => Math.round(x * 10) / 10;

/**
 * A goal mark: the shape carries the meaning, colour only helps (design-review goals kit, mark()).
 *  ex     exceeded   : a filled disc with a tick, inside a gold ring
 *  met    met        : a filled disc with a tick
 *  short  not met    : an empty ring with a thin arc for how far it got
 *  open   today      : the ring with its arc in the accent
 *  nc     not counted: a dotted ring, nothing inside (paused, excused: the reason is never shown)
 *  done   a weekly goal's day with something counted: a small dot; empty: a small hollow dot
 */
export function mark(kind, { size = 22, frac = 0 } = {}) {
  const s = size, c = s / 2, r = s / 2 - 2.2;
  const L = 2 * Math.PI * r;
  const arc = (f, col, w) => (f > 0 ? `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${col}" stroke-width="${w}" stroke-dasharray="${(L * Math.min(1, f)).toFixed(1)} ${L.toFixed(1)}" transform="rotate(-90 ${c} ${c})" stroke-linecap="round"/>` : "");
  const tick = rr => `<path d="M${f1(c - rr * .45)} ${f1(c + rr * .02)}l${f1(rr * .32)} ${f1(rr * .32)} ${f1(rr * .6)}-${f1(rr * .64)}" fill="none" stroke="var(--m-met-ink)" stroke-width="${Math.max(1.5, f1(s / 12))}" stroke-linecap="round" stroke-linejoin="round"/>`;
  let g = "";
  if (kind === "ex") { const rr = r - 3.2; g = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--m-ex-ring)" stroke-width="1.6"/><circle cx="${c}" cy="${c}" r="${rr}" fill="var(--m-met)"/>${tick(rr)}`; }
  else if (kind === "met") g = `<circle cx="${c}" cy="${c}" r="${r}" fill="var(--m-met)"/>${tick(r)}`;
  else if (kind === "short") g = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--m-empty)" stroke-width="1.4"/>${arc(frac, "var(--m-arc)", 2)}`;
  else if (kind === "open") g = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--track)" stroke-width="2.2"/>${arc(frac, "var(--m-met)", 2.4)}`;
  else if (kind === "nc") g = `<circle cx="${c}" cy="${c}" r="${r - .5}" fill="none" stroke="var(--m-nc)" stroke-width="1.4" stroke-dasharray="1.2 2.6" stroke-linecap="round"/>`;
  else if (kind === "done") g = `<circle cx="${c}" cy="${c}" r="${Math.max(3, s / 6)}" fill="var(--m-arc)"/>`;
  else if (kind === "empty") g = `<circle cx="${c}" cy="${c}" r="${Math.max(2.6, s / 7)}" fill="none" stroke="var(--m-empty)" stroke-width="1.2"/>`;
  return `<svg class="gm" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" aria-hidden="true">${g}</svg>`;
}
/** The mark for a day result or a week result. */
const markOf = (res, size = 22) => {
  const st = res.state;
  if (st === "met" || st === "ex" || st === "nc" || st === "done" || st === "empty") return mark(st, { size });
  if (st === "short") return mark("short", { size, frac: res.frac ?? (res.need ? res.sum / res.need : 0) });
  if (st === "open") return mark("open", { size, frac: res.frac ?? (res.need ? res.sum / res.need : 0) });
  return `<span class="gm-sp" style="width:${size}px;height:${size}px"></span>`;
};
/** A progress ring with the goal's icon: frac of the target; past 1 the second lap is gold (exceeded); paused: a pause. */
function ring(frac, { size = 40, w = 4, icon = "target", paused = false } = {}) {
  const c = size / 2, r = c - w / 2 - 1, L = 2 * Math.PI * r;
  const lap1 = Math.max(0, Math.min(1, frac)), lap2 = Math.max(0, Math.min(1, frac - 1));
  const a = (f, cl) => (f > 0 ? `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${cl}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${(L * f).toFixed(1)} ${L.toFixed(1)}" transform="rotate(-90 ${c} ${c})"/>` : "");
  const inner = paused ? ic("pause", "gl-ri pz") : ic(icon, "gl-ri");
  return `<span class="gl-ring${paused ? " pz" : ""}" style="width:${size}px;height:${size}px" aria-hidden="true"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--track)" stroke-width="${paused ? 1.4 : w}"/>${paused ? "" : a(lap1, "var(--acc2)") + a(lap2, "var(--gold-fill)")}</svg>${inner}</span>`;
}
const fracOf = it => {
  if (it.paused) return 0;
  if (it.res.reason === "finished") return 1;
  if (it.res.e?.per === "week" || it.weekly) return it.week.need ? it.week.sum / it.week.need : 0;
  if (GL.isDone(it.res.state)) return it.res.v / it.res.n;
  return it.res.n ? it.res.v / it.res.n : 0;
};
const WORD = { met: G.legend.met, ex: G.legend.ex, short: G.legend.short, open: G.notYet, nc: G.legend.nc, done: G.legend.done, empty: G.notYet, off: G.notToday };

/** openSheet, starting at the top when the sheet wasn't already open (a redraw of an open sheet keeps its place). */
function openSheet(html) {
  const was = document.getElementById("scrim")?.classList.contains("on");
  openSheetRaw(html);
  if (!was) { const sh = document.getElementById("sheet"); if (sh) sh.scrollTop = 0; }
}

/* ---------- view state ---------- */
const V = { id: "", view: "", mo: 0 };
/** Back to the list (Progress calls this when the tab is left). */
export function resetGoalsView() { V.id = ""; V.view = ""; V.mo = 0; }
const redraw = () => { if (A.prDraw) A.prDraw("goals"); else render(); };
const toTop = () => { const p = document.getElementById("pr-ch-goals"); if (p) p.scrollTop = 0; };
const longDay = k => { const d = parseKey(k); return `${G.dayName[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`; };
const shortRange = (a, b) => { const x = parseKey(a), y = parseKey(b); return x.getMonth() === y.getMonth() ? G.weekRange(x.getDate(), `${y.getDate()} ${MON3[y.getMonth()]}`) : G.weekRange(`${x.getDate()} ${MON3[x.getMonth()]}`, `${y.getDate()} ${MON3[y.getMonth()]}`); };
const longRange = (a, b) => { const x = parseKey(a), y = parseKey(b); return x.getMonth() === y.getMonth() ? G.weekRange(x.getDate(), `${y.getDate()} ${MON[y.getMonth()]}`) : G.weekRange(`${x.getDate()} ${MON[x.getMonth()]}`, `${y.getDate()} ${MON[y.getMonth()]}`); };
const goalById = id => GD.allGoals(S).find(g => g.id === id) || null;

/* =================================================================================================
   Progress → Goals
   ================================================================================================= */
/** The chapter's HTML: the list, or one goal's page. */
export function goalsChapter() {
  const g = V.id ? goalById(V.id) : null;
  if (V.id && !g) V.id = "";
  return g ? goalPage(g) : goalsList();
}

function sech(title, sub = "", right = "") {
  return `<div class="gl-sech"><h2>${esc(title)}</h2>${sub ? `<small>${esc(sub)}</small>` : ""}${right}</div>`;
}
function goalsList() {
  const now = NOW(), todayK = todayKey(), items = GL.todayGoals(S, now);
  const newBtn = `<button type="button" class="gl-new" data-f="gl-new" onclick="A.glNew()">${ic("plus")}${esc(G.newGoal)}</button>`;
  if (!items.length) return emptyList(now, newBtn);
  let h = adjustCards(now);
  const daily = items.filter(it => !it.weekly), weekly = items.filter(it => it.weekly);
  const ds = weekDates(now).map(dkey);
  if (daily.length) {
    const head = `<div class="gl-row gl-hd" aria-hidden="true"><span class="gl-ringsp"></span><span class="t"></span><span class="gl-strip">${ds.map(k => `<i class="${k === todayK ? "t" : ""}">${G.dayLetters[parseKey(k).getDay()]}</i>`).join("")}</span></div>`;
    h += sech(G.daily, longDay(todayK), newBtn) + `<div class="gl-card">${head}${daily.map(it => listRow(it, ds)).join("")}</div>`;
  }
  if (weekly.length) {
    const w = weekDates(now);
    h += sech(G.weekly, longRange(dkey(w[0]), dkey(w[6])), daily.length ? "" : newBtn) + `<div class="gl-card">${weekly.map(it => listRow(it, null)).join("")}</div>`;
  }
  return h + `<p class="gl-cap">${esc(G.privacy)}</p><div class="zt-fill"></div>`;
}
function listRow(it, ds) {
  const { g } = it, sn = GL.shortName(S, g), name = sn.name, line = GL.progressText(S, it, { stretch: false }), where = it.paused ? "" : GL.setWhere(g, { auto: false }); // where it was set (P3); "from your prayer log" is in the goal's own sheet
  const sub = [it.paused ? "" : sn.pre, line, where].filter(Boolean).join(" · ");
  let right = "";
  if (ds) right = `<span class="gl-strip" aria-hidden="true">${it.week.days.map(d => markOf(d, 15)).join("")}</span>`;
  else if (!it.paused) right = `<span class="gl-pct" aria-hidden="true">${Math.min(999, Math.round(fracOf(it) * 100))}%</span>`;
  const aria = `${name}: ${sub}${ds ? ". " + it.week.days.map((d, i) => d.state === "none" || d.state === "future" ? "" : `${G.dayName[parseKey(ds[i]).getDay()]} ${WORD[d.state] || ""}`).filter(Boolean).join(", ") : ""}`;
  return `<button type="button" class="gl-row${it.paused ? " pz" : ""}" data-f="gl-${g.id}" aria-label="${esc(aria)}" onclick="A.glOpen('${g.id}')">${ring(fracOf(it), { icon: GL.iconOf(g), paused: !!it.paused })}<span class="t"><b>${esc(name)}</b><small>${esc(sub)}</small></span>${right}</button>`;
}
/** No goals yet: "A small start" (C3) when there's a week of logs, else a short intro. */
function emptyList(now, newBtn) {
  const sg = GL.smallStart(S, now);
  if (sg.length) {
    const rows = sg.map((x, i) => `<div class="gl-sg">${tile(x.icon)}<div class="t"><p>${esc(x.text)}</p><b>${esc(x.ask)}</b>
      <div class="gl-acts"><button type="button" class="gl-btn soft" data-f="gl-acc-${i}" onclick="A.glAccept(${i})">${esc(G.accept)}</button><button type="button" class="gl-btn ghost" onclick="A.glChange(${i})">${esc(G.change)}</button></div></div></div>`).join("");
    return sech(G.smallStart, G.smallStartSub) + `<div class="gl-card pad0">${rows}</div><p class="gl-cap">${esc(G.smallFoot)}</p>
      <div class="gl-foot2"><button type="button" class="zt-link" data-f="gl-own" onclick="A.glNew()">${esc(G.chooseOwn)}</button><button type="button" class="zt-link mute" onclick="A.glNotNow()">${esc(COMMON.notNow)}</button></div>
      <p class="gl-cap">${esc(G.privacy)}</p><div class="zt-fill"></div>`;
  }
  return `<div class="gl-card gl-intro">${tile("target")}<h2>${esc(G.introTitle)}</h2><p>${esc(G.introBody)}</p><button type="button" class="zt-btn pri" data-f="gl-choose" onclick="A.glNew()">${esc(G.chooseGoal)}</button></div><p class="gl-cap">${esc(G.privacy)}</p><div class="zt-fill"></div>`;
}
const tile = n => `<span class="gl-tile" aria-hidden="true">${ic(n)}</span>`;
/** The gentle raise / lower cards (C3), at most one a goal a month. */
function adjustCards(now) {
  const list = GL.adjustments(S, now);
  if (!list.length) return "";
  const card = (x, i) => `<div class="gl-card gl-adj">${tile(x.kind === "raise" ? "leaf" : "heart")}<div class="t"><p>${esc(x.text)}</p><b>${esc(x.ask)}</b>
    <div class="gl-acts"><button type="button" class="gl-btn ${x.kind === "raise" ? "pri" : "soft"}" data-f="gl-adj-${i}" onclick="A.glAdjust(${i},1)">${esc(x.yes.label)}</button><button type="button" class="gl-btn soft" onclick="A.glAdjust(${i},0)">${esc(x.no.label)}</button></div></div></div>`;
  return sech(G.suggestions) + list.map(card).join("") + `<p class="gl-cap">${esc(G.suggestFoot)}</p>`;
}
A.glAdjust = (i, yes) => {
  const x = GL.adjustments(S, NOW())[i]; if (!x) return;
  const key = todayKey(), ym = key.slice(0, 7);
  if (yes) {
    if (x.g.src === "quran") { const q = quranGoal(S); if (q && q.type !== "khatm") setQuranGoal(S, { ...q, n: x.yes.n }, NOW()); }
    else GD.changeGoal(S, x.g.id, { n: x.yes.n }, key);
  }
  GD.changeGoal(S, x.g.id, { sg: ym }, key);
  commit();
  if (yes) toast(G.saved);
};
A.glAccept = i => {
  const x = GL.smallStart(S, NOW())[i]; if (!x) return;
  const g = saveSpec({ ...x.spec, from: "suggest" });
  if (g) toast(G.added(GL.goalName(S, g)));
};
A.glChange = i => { const x = GL.smallStart(S, NOW())[i]; if (x) openSet({ ...x.spec, from: "suggest" }, { back: "" }); };
A.glNotNow = () => { GD.dismissStart(S, todayKey()); commit(); };

/* ---------- one goal's page: Weeks (V2, daily goals' default) and Month (V1) ---------- */
A.glOpen = id => { V.id = id; V.view = ""; V.mo = 0; redraw(); toTop(); };
A.glBack = () => { const id = V.id; resetGoalsView(); redraw(); document.querySelector(`#pr-ch-goals [data-f="gl-${id}"]`)?.focus({ preventScroll: true }); };
A.glView = v => { V.view = v; redraw(); };
A.glMonth = d => { V.mo = Math.min(0, V.mo + d); redraw(); };
A.glYear = d => { V.yr = Math.min(0, (V.yr || 0) + d); redraw(); };
/** A month of the Year view: that month in the Month view. */
A.glYearMonth = (y, m) => { const now = NOW(); V.view = "month"; V.mo = Math.min(0, (y - now.getFullYear()) * 12 + m - now.getMonth()); redraw(); toTop(); };

function goalPage(g) {
  const now = NOW(), e = GD.currentTarget(g), weekly = e.per === "week";
  const view = V.view || (weekly ? "month" : "weeks");
  let sub = GL.targetText(S, g, e);
  if (!weekly && !e.dw) sub += ` · ${G.goodWeek(5, 7)}`;
  const pause = GD.pauseOn(g, todayKey());
  if (pause) sub = `${G.pausedUntil(pause[1])} · ${sub}`;
  const head = `<div class="gl-ph"><button type="button" class="zt-link back gl-back" data-f="gl-back" onclick="A.glBack()">${ic("back")}${esc(G.back)}</button>
    <div class="gl-pt"><h1 class="zt-title">${esc(GL.goalName(S, g))}</h1><button type="button" class="gl-more" aria-label="${esc(G.more)}" data-f="gl-more" onclick="A.glMore('${g.id}')">${ic("dots")}</button></div>
    <p class="zt-sub">${esc(sub)}</p>
    <div class="gl-pills" role="group">${["weeks", "month", "year"].map(v => `<button type="button" data-f="gl-v-${v}" class="${v === view ? "on" : ""}" aria-pressed="${v === view}" onclick="A.glView('${v}')">${esc(G.view[v])}</button>`).join("")}</div></div>`;
  return head + (view === "weeks" ? weeksBody(g, now) : view === "year" ? yearBody(g, now) : monthBody(g, now)) + `<div class="zt-fill"></div>`;
}

/**
 * The Year view: twelve small months, a day a small mark (the Month view's shapes: met a filled dot, exceeded the
 * same with a gold ring, not met an empty ring, not counted a dotted ring, today an accent ring). Excused and
 * paused days are "not counted", never "not met". A month is a button: it opens in the Month view.
 */
const Y_CLS = { met: "met", ex: "ex", short: "sh", nc: "nc", open: "op", done: "met", empty: "sh" };
function yearBody(g, now) {
  const y = now.getFullYear() + (V.yr || 0), start = GD.startOf(g), weekly = GD.currentTarget(g).per === "week";
  const yv = GL.yearView(S, g, y, now), todayK = todayKey();
  const canPrev = start < `${y}-01-01`, canNext = (V.yr || 0) < 0;
  const nav = `<div class="gl-mnav"><button type="button" class="zt-ib" data-f="gl-yp" aria-label="${esc(G.prevYear)}" ${canPrev ? "" : "disabled"} onclick="A.glYear(-1)">${ic("back")}</button><h2>${y}</h2><button type="button" class="zt-ib" data-f="gl-yn" aria-label="${esc(G.nextYear)}" ${canNext ? "" : "disabled"} onclick="A.glYear(1)">${ic("chev")}</button></div>`;
  const month = mo => {
    const lead = mo.cells[0].dow, firstK = mo.cells[0].key;
    const dots = `<i class="pad" style="grid-column:span ${lead}"></i>`.repeat(lead ? 1 : 0) + mo.cells.map(c => `<i class="${Y_CLS[c.state] || ""}${c.key === todayK ? " t" : ""}"></i>`).join("");
    const label = G.monthAria(MON[mo.m], mo.done, mo.judged);
    const live = firstK <= todayK && dkey(new Date(y, mo.m + 1, 0)) >= start;
    const inner = `<b>${esc(MON3[mo.m])}</b><span class="gl-ydots" aria-hidden="true">${dots}</span><small aria-hidden="true">${mo.judged ? esc(G.nOf(mo.done, mo.judged)) : ""}</small>`;
    return live ? `<button type="button" class="gl-ym" aria-label="${esc(label)}" onclick="A.glYearMonth(${y},${mo.m})">${inner}</button>` : `<span class="gl-ym off" aria-hidden="true">${inner}</span>`;
  };
  const legend = (weekly ? [["done", G.legend.done], ["nc", G.legend.nc]] : [["ex", G.legend.ex], ["met", G.legend.met], ["short", G.legend.short], ["nc", G.legend.nc]])
    .map(([k, l]) => `<span><i class="gl-yk ${Y_CLS[k]}"></i>${esc(l)}</span>`).join("");
  const s = yv.summary;
  const sum = weekly
    ? `<div class="gl-card gl-sum"><div class="r"><span class="t"><b>${esc(G.weeksMetYear)}</b></span><span class="v"><b>${s.metWeeks}</b> ${esc(`of ${s.weeks}`)}</span></div></div>`
    : `<div class="gl-card gl-sum"><div class="r"><span class="t"><b>${esc(G.metOrEx)}</b><small>${esc(G.leftOut)}</small></span><span class="v"><b>${s.done}</b> ${esc(`of ${s.judged}`)}</span></div>
      <div class="r"><span class="t"><b>${esc(G.exceeded)}</b></span><span class="v">${esc(G.daysN(s.exceeded))}</span></div></div>`;
  return nav + `<div class="gl-year">${yv.months.map(month).join("")}</div><div class="gl-legend gl-ylegend" aria-hidden="true">${legend}</div>` + sum;
}

function weeksBody(g, now) {
  const wv = GL.weeksView(S, g, now, 12), cur = wv.rows[0];
  const big = wv.judged ? G.weeksMet(wv.metWeeks, wv.judged) : G.weekSoFar(f1(cur?.sum || 0), cur?.need || 0);
  let h = `<p class="gl-big"><b>${esc(big[0])}</b><span>${esc(big[1])}</span></p>`;
  const kind = GL.kindLine(S, g, now);
  if (kind) h += `<div class="gl-kind">${ic("leaf")}<p>${esc(kind)}</p></div>`;
  const todayK = todayKey();
  const hd = `<div class="gl-wr gl-hd" aria-hidden="true"><span class="l"></span><span class="gl-strip">${weekDates(now).map(d => `<i class="${dkey(d) === todayK ? "t" : ""}">${G.dayLetters[d.getDay()]}</i>`).join("")}</span><span class="n"></span><span class="gm-sp" style="width:24px"></span></div>`;
  const rows = wv.rows.map(w => {
    const lbl = w.current ? G.thisWeek : shortRange(w.from, w.to);
    const n = w.state === "nc" ? G.legend.nc : G.nOf(f1(w.sum), w.e ? w.need : w.counted);
    const aria = `${lbl}: ${n}${w.state !== "open" && w.state !== "nc" ? `, ${WORD[w.state] || ""}` : ""}`;
    return `<div class="gl-wr${w.current ? " cur" : ""}" role="img" aria-label="${esc(aria)}"><span class="l">${esc(lbl)}</span><span class="gl-strip">${w.days.map(d => markOf(d, 17)).join("")}</span><span class="n">${esc(n)}</span>${markOf(w, 24)}</div>`;
  }).join("");
  return h + `<div class="gl-card">${hd}${rows}</div>`;
}

function monthBody(g, now) {
  const base = new Date(now.getFullYear(), now.getMonth() + V.mo, 1), y = base.getFullYear(), m = base.getMonth();
  const mv = GL.monthView(S, g, y, m, now), todayK = todayKey(), weekly = GD.currentTarget(g).per === "week";
  const start = GD.startOf(g), canPrev = dkey(new Date(y, m, 1)) > start, canNext = V.mo < 0;
  const nav = `<div class="gl-mnav"><button type="button" class="zt-ib" data-f="gl-mp" aria-label="${esc(G.prevMonth)}" ${canPrev ? "" : "disabled"} onclick="A.glMonth(-1)">${ic("back")}</button><h2>${esc(`${MON[m]} ${y}`)}</h2><button type="button" class="zt-ib" data-f="gl-mn" aria-label="${esc(G.nextMonth)}" ${canNext ? "" : "disabled"} onclick="A.glMonth(1)">${ic("chev")}</button></div>`;
  const wd = G.dayLetters.map(l => `<span class="wd">${l}</span>`).join("") + (weekly ? `<span class="wd wk">${esc(G.weekCol)}</span>` : "");
  const lead = mv.cells[0].dow;
  let cells = "";
  const cell = c => {
    const fut = c.key > todayK, st = c.res.state;
    const mk = st === "none" || st === "future" || st === "off" ? `<span class="gm-sp"></span>` : markOf(c.res, 24);
    const label = G.dayAria(longDay(c.key), st === "none" || st === "future" ? "" : st === "off" ? G.notToday : WORD[st] || "");
    if (fut || st === "none") return `<span class="c${fut ? " fut" : ""}${c.key === todayK ? " t" : ""}"><b>${c.day}</b>${mk}</span>`;
    return `<button type="button" class="c${c.key === todayK ? " t" : ""}" aria-label="${esc(label)}" onclick="A.glDay('${c.key}')"><b>${c.day}</b>${mk}</button>`;
  };
  if (!weekly) {
    cells = `<span class="c pad" style="grid-column:span ${lead}"></span>`.repeat(lead ? 1 : 0) + mv.cells.map(cell).join("");
  } else {
    // a row a week, with the week's mark and count on the right
    for (const w of mv.weeks) {
      const ks = weekDates(parseKey(w.from)).map(dkey);
      const rowCells = ks.map(k => { const c = mv.cells.find(x => x.key === k); if (!c) return `<span class="c pad"></span>`; return cell({ ...c, res: c.res }); }).join("");
      const wk = w.state === "none" || w.from > todayK ? `<span class="wkc"></span>` : `<span class="wkc">${markOf(w, 22)}<small>${esc(w.state === "nc" ? "" : G.nOf(f1(w.sum), w.need))}</small></span>`;
      cells += `<div class="gl-mrow${w.current ? " cur" : ""}">${rowCells}${wk}</div>`;
    }
  }
  const legend = weekly
    ? [["done", G.legend.done], ["ex", G.legend.ex], ["met", G.legend.met], ["open", G.legend.open], ["nc", G.legend.nc]]
    : [["ex", G.legend.ex], ["met", G.legend.met], ["short", G.legend.short], ["nc", G.legend.nc]];
  const leg = `<div class="gl-legend" aria-hidden="true">${legend.map(([k, l]) => `<span>${mark(k, { size: 18, frac: 0.5 })}${esc(l)}</span>`).join("")}</div>`;
  let sum = "";
  if (!weekly) {
    sum = `<div class="gl-card gl-sum"><div class="r"><span class="t"><b>${esc(G.metOrEx)}</b><small>${esc(G.leftOut)}</small></span><span class="v"><b>${mv.summary.done}</b> ${esc(`of ${mv.summary.judged}`)}</span></div>
      <div class="r"><span class="t"><b>${esc(G.exceeded)}</b></span><span class="v">${esc(G.daysN(mv.summary.exceeded))}</span></div></div>`;
  } else {
    const w = GL.weekResult(S, g, now, todayK), wv = GL.weeksView(S, g, now, 12);
    sum = `<div class="gl-card gl-sum"><div class="r"><span class="t"><b>${esc(G.thisWeek)}</b><small>${esc(G.weeklyNow(f1(w.need - w.sum), w.need, GL.unitOf(S, g)))}</small></span><span class="v"><b>${esc(String(f1(w.sum)))}</b> ${esc(`of ${w.need}`)}</span></div>
      <div class="r"><span class="t"><b>${esc(G.weeksMetN)}</b></span><span class="v">${esc(G.nOf(wv.metWeeks, wv.judged))}</span></div></div>`;
    if (mv.weeks.some(x => x.counted > 0 && x.counted < 7 && x.past)) sum += `<p class="gl-cap">${esc(G.ncWeekNote)}</p>`;
  }
  return nav + `<div class="gl-cal${weekly ? " wk" : ""}"><div class="gl-wd">${wd}</div>${weekly ? cells : `<div class="gl-grid">${cells}</div>`}</div>` + leg + sum;
}

/* ---------- a day: every goal that day (07) ---------- */
A.glDay = key => {
  const now = NOW(), { daily, weekly } = GL.dayGoals(S, key, now);
  const judged = daily.filter(x => GL.counted(x.res.state));
  const met = judged.filter(x => GL.isDone(x.res.state)).length, ex = judged.filter(x => x.res.state === "ex").length;
  const row = (g, res, sub) => `<div class="gl-drow">${markOf(res, 26)}<span class="t"><b>${esc(GL.goalName(S, g))}</b><small>${esc(sub)}</small></span></div>`;
  const line = (g, res) => {
    if (res.state === "nc") return G.legend.nc;
    const u = GL.unitOf(S, g, res.e);
    if (GL.isBinary(g)) return GL.isDone(res.state) ? G.done : res.state === "open" ? G.notYet : G.legend.short;
    return `${G.ofN(res.v, res.n, u)}${res.s && res.v >= res.s ? ` · ${G.stretchReached(res.s)}` : ""}`;
  };
  const dHtml = daily.length ? `<p class="gl-lsec">${esc(G.daily)}</p><div class="gl-grp">${daily.map(x => row(x.g, x.res, line(x.g, x.res))).join("")}</div>` : "";
  const wHtml = weekly.length ? `<p class="gl-lsec">${esc(G.weekSoFarSec)}</p><div class="gl-grp">${weekly.map(x => row(x.g, x.week, G.ofN(f1(x.week.sum), x.week.need, GL.unitOf(S, x.g, x.res.e)))).join("")}</div>` : "";
  const manual = GD.liveGoals(S, key).some(g => GL.isManual(g) && GD.startOf(g) <= key);
  const qOn = !!quranGoal(S) && !S.days?.[key]?.excused && A.qgRead && key <= todayKey();
  const btns = [manual ? `<button type="button" class="z-gbtn gl-dbtn" data-f="gl-dchange" onclick="A.glManual('${key}','day')">${ic("pen")}${esc(G.changeDay)}</button>` : "", qOn ? `<button type="button" class="z-gbtn gl-dbtn" onclick="A.closeSheet();A.qgRead('${key}')">${ic("plus")}${esc(G.addRead)}</button>` : ""].filter(Boolean).join("");
  openSheet(`<div class="z-sh gl-sh"><div class="z-lhd"><div><h3>${esc(longDay(key))}</h3><p class="z-sub">${esc(judged.length ? G.daySub(met, judged.length, ex) : G.dayNone)}</p></div>${closeBtn()}</div>
    ${dHtml}${wHtml}${btns ? `<div class="gl-dbtns">${btns}</div>` : ""}</div>`);
};
const closeBtn = () => `<button class="z-cls" onclick="A.closeSheet()" aria-label="${esc(COMMON.close)}">${ic("x")}</button>`;

/* ---------- entering numbers by hand (the day sheet's Change, the Good deeds sheet's Count) ---------- */
let M = { key: "", back: "" };
A.glManual = (key = todayKey(), back = "") => {
  M = { key, back };
  const list = GD.liveGoals(S, key).filter(g => GL.isManual(g) && GD.startOf(g) <= key && !GD.pauseOn(g, key));
  const rows = list.map(g => {
    const v = GD.manualOn(S, g.id, key), name = GL.goalName(S, g), u = GL.unitOf(S, g, GD.targetOn(g, key));
    if (GL.isBinary(g)) return `<div class="gl-mrow2"><span class="t"><b>${esc(name)}</b></span><button type="button" class="z-nsw${v > 0 ? " z-on" : ""}" role="switch" aria-checked="${v > 0}" aria-label="${esc(name)}" data-gm="${g.id}" data-v="${v > 0 ? 1 : 0}" onclick="this.dataset.v=this.dataset.v==='1'?'0':'1';this.classList.toggle('z-on');this.setAttribute('aria-checked',this.dataset.v==='1')"></button></div>`;
    const step = stepOf(g);
    return `<div class="gl-mrow2"><span class="t"><b>${esc(name)}</b>${u ? `<small>${esc(u)}</small>` : ""}</span><span class="gl-stp"><button type="button" aria-label="${esc(G.stepAria(-step, u))}" onclick="A.glNudge('${g.id}',-${step})">−</button><input type="number" inputmode="numeric" min="0" id="glm-${g.id}" data-gm="${g.id}" value="${v}" aria-label="${esc(name)}"><button type="button" aria-label="${esc(G.stepAria(step, u))}" onclick="A.glNudge('${g.id}',${step})">+</button></span></div>`;
  }).join("");
  openSheet(`<div class="z-sh gl-sh"><div class="z-lhd"><div><h3>${esc(G.manualTitle)}</h3><p class="z-sub">${esc(key === todayKey() ? COMMON.today : longDay(key))}</p></div>${closeBtn()}</div>
    ${rows ? `<div class="gl-grp">${rows}</div>` : `<p class="z-fine">${esc(G.manualNone)}</p>`}
    <div class="z-shfoot"><button class="z-gbtn" onclick="${back === "day" ? `A.glDay('${key}')` : "A.closeSheet()"}">${esc(COMMON.cancel)}</button>${rows ? `<button class="z-pbtn" data-f="gl-msave" onclick="A.glManualSave()">${esc(G.manualSave)}</button>` : ""}</div></div>`);
};
/** The step of + / − for a goal entered by hand (minutes 5, pages 1, big counts 10 or 100). */
function stepOf(g) {
  const e = GD.currentTarget(g), u = g.src === "mutalaah" ? (g.p?.unit === "pages" ? "pages" : "min") : "";
  if (u === "min") return 5;
  return e.n >= 500 ? 100 : e.n >= 50 ? 10 : 1;
}
A.glNudge = (id, d) => { const el = document.getElementById("glm-" + id); if (el) el.value = Math.max(0, (parseInt(el.value, 10) || 0) + d); };
A.glManualSave = () => {
  const key = M.key;
  for (const el of document.querySelectorAll("#sheet [data-gm]")) {
    const v = el.tagName === "INPUT" ? parseInt(el.value, 10) || 0 : +el.dataset.v;
    if (v !== GD.manualOn(S, el.dataset.gm, key) || (v === 0 && S.days?.[key]?.g?.[el.dataset.gm] > 0)) GD.setManual(S, el.dataset.gm, key, v);
  }
  if (M.back === "day") A.glDay(key); else closeSheet();
  commit(); toast(G.saved);
};

/* ---------- the menu (⋯), Pause (x-pause) and Remove ---------- */
A.glMore = id => {
  const g = goalById(id); if (!g) return;
  const name = GL.goalName(S, g), paused = GD.pauseOn(g, todayKey());
  const row = (icon, label, act, f) => `<button type="button" class="gl-mrow3" data-f="${f}" onclick="${act}">${ic(icon)}<span>${esc(label)}</span>${ic("chev", "i gl-chev")}</button>`;
  openSheet(`<div class="z-sh gl-sh"><div class="z-lhd"><div><h3>${esc(name)}</h3><p class="z-sub">${esc(GL.targetText(S, g))}</p></div>${closeBtn()}</div>
    <div class="gl-grp">${row("pen", G.changeGoal, `A.glEdit('${id}')`, "gl-edit")}${paused ? row("undo", G.resume, `A.glResume('${id}')`, "gl-resume") : row("pause", G.pause, `A.glPause('${id}')`, "gl-pause")}${row("x", G.removeGoal, `A.glRemove('${id}')`, "gl-remove")}</div></div>`);
};
let PZ = { id: "", mode: "week", to: "" };
A.glPause = (id, draft = null) => {
  const g = goalById(id); if (!g) return;
  const todayK = todayKey(), week = dkey(addDays(parseKey(todayK), 6)); // a week: today and the 6 days after (to is inclusive)
  PZ = draft ? { ...PZ, ...draft } : { id, mode: "week", to: dkey(addDays(parseKey(todayK), 14)) };
  const opt = (k, label, sub, extra = "") => `<button type="button" role="radio" aria-checked="${PZ.mode === k}" class="gl-opt${PZ.mode === k ? " on" : ""}" data-f="gl-pz-${k}" onclick="A.glPause('${id}',{mode:'${k}'})"><span class="t"><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${PZ.mode === k ? ic("check", "i gl-ok") : extra}</button>`;
  const date = PZ.mode === "date" ? `<div class="z-field"><label for="glPzTo">${esc(G.pauseUntilDate.replace("…", ""))}</label><input id="glPzTo" type="date" min="${todayK}" value="${PZ.to}" onchange="A.glPause('${id}',{to:this.value||'${PZ.to}'})"></div>` : "";
  openSheet(`<div class="z-sh gl-sh"><div class="z-lhd"><div><h3>${esc(G.pauseTitle(GL.goalName(S, g)))}</h3><p class="z-sub">${esc(G.pauseLead)}</p></div>${closeBtn()}</div>
    <div class="gl-grp" role="radiogroup" aria-label="${esc(G.pause)}">${opt("week", G.pauseWeek, G.until(week))}${opt("date", G.pauseUntilDate, PZ.mode === "date" && PZ.to ? G.until(PZ.to) : "", ic("chev", "i gl-chev"))}${opt("open", G.pauseOpen, "")}</div>${date}
    <div class="z-shfoot"><button class="z-pbtn z-full gl-big-btn" data-f="gl-pz-go" onclick="A.glPauseGo()">${esc(G.pauseBtn)}</button></div>
    ${G.pauseFoot ? `<p class="z-fine gl-center">${esc(G.pauseFoot)}</p>` : ""}</div>`);
};
A.glPauseGo = () => {
  const todayK = todayKey(), to = PZ.mode === "week" ? dkey(addDays(parseKey(todayK), 6)) : PZ.mode === "date" ? (document.getElementById("glPzTo")?.value || PZ.to) : "";
  if (to && to < todayK) return;
  GD.pauseGoal(S, PZ.id, todayK, to);
  closeSheet(); commit(); toast(G.paused);
};
A.glResume = id => { GD.resumeGoal(S, id, todayKey()); closeSheet(); commit(); toast(G.resumed); };
A.glRemove = id => {
  const g = goalById(id); if (!g) return;
  const was = JSON.parse(JSON.stringify(GD.goalsOf(S)[id] || g)), q = id === "quran" ? quranGoal(S) : null;
  if (q) setQuranGoal(S, null, NOW()); // the reader's goal goes too (it is the same goal)
  else GD.removeGoal(S, id, todayKey());
  if (V.id === id) resetGoalsView();
  closeSheet(); commit();
  toast(G.removed, { undo: () => { if (q) setQuranGoal(S, q, NOW()); if (!was.virtual) GD.restoreGoal(S, was); commit(); } });
};

/* =================================================================================================
   New goal (C1): the templates, then the one set-goal sheet
   ================================================================================================= */
A.glNew = () => {
  const groups = GL.templates(S);
  const body = groups.map(gr => `<p class="gl-lsec">${esc(G.groups[gr.group])}</p><div class="gl-grp">${gr.items.map(it => {
    const [t, s] = G.tpl[it.id] || [it.id, ""];
    return `<button type="button" class="gl-trow" data-f="gl-t-${it.id}" onclick="A.glTpl('${it.id}')">${tile(it.icon)}<span class="t"><b>${esc(t)}</b><small>${esc(s)}</small></span>${ic("chev", "i gl-chev")}</button>`;
  }).join("")}</div>`).join("");
  openSheet(`<div class="z-sh gl-sh"><div class="z-lhd"><div><h3>${esc(G.newGoal)}</h3>${G.newSub ? `<p class="z-sub">${esc(G.newSub)}</p>` : ""}</div>${closeBtn()}</div>${body}</div>`);
};
A.glTpl = id => {
  const it = GL.templates(S).flatMap(g => g.items).find(x => x.id === id); if (!it) return;
  openSet({ ...it.spec, from: "progress", tpl: id }, { back: "new" });
};

/* the draft the set-goal sheet shows */
let D = null;
const PATTERN = e => (e.per === "week" ? "week" : e.dw ? "days" : "every");
function draftFrom(spec) {
  const d = { src: spec.src, p: spec.p ? JSON.parse(JSON.stringify(spec.p)) : undefined, name: spec.name || "", unit: spec.unit || "",
    n: spec.n || 1, s: spec.s || 0, sOn: !!spec.s, per: spec.per || "day", dw: spec.dw ? [...spec.dw] : null, mode: spec.mode || "",
    ex: spec.ex !== false, rem: spec.rem || "", from: spec.from || "", tpl: spec.tpl || "", un: spec.un || spec.p?.unit || "pages" };
  d.pattern = d.per === "week" ? "week" : d.dw ? "days" : "every";
  return d;
}
/** Open the set-goal sheet for a draft spec. A goal already running for the same thing opens to be changed instead. */
function openSet(spec, { back = "", edit = "" } = {}) {
  const key = todayKey();
  if (spec.src === "quran" && quranGoal(S)?.type === "khatm") { A.qgPlan?.(); return; }
  const same = edit ? goalById(edit) : GL.sameGoal(S, spec, key);
  if (same && !edit) return openSet(specOf(same), { back, edit: same.id });
  D = { ...draftFrom(spec), edit, back };
  drawSet();
}
/** A running goal as a draft spec (its current target and settings). */
function specOf(g) {
  const e = GD.currentTarget(g);
  const q = g.src === "quran" ? quranGoal(S) : null;
  return { src: g.src, p: g.p, name: g.name, unit: g.unit, n: q && q.type !== "khatm" ? q.n : e.n, s: e.s, per: q && q.type !== "khatm" ? q.per : e.per, dw: e.dw, mode: g.mode, ex: g.ex, rem: g.rem, from: g.from, un: q?.type !== "khatm" && q ? q.type : e.un };
}
A.glEdit = id => { const g = goalById(id); if (!g) return; closeSheet(); openSet(specOf(g), { edit: id }); };
/** Keep what was typed before the sheet redraws. */
function readInputs() {
  if (!D) return;
  const n = parseFloat(document.getElementById("glN")?.value), s = parseFloat(document.getElementById("glS")?.value);
  if (Number.isFinite(n) && n > 0) D.n = D.un === "juz" ? Math.round(n * 2) / 2 : Math.round(n);
  if (Number.isFinite(s) && s > 0) D.s = Math.round(s);
  const nm = document.getElementById("glName"), un = document.getElementById("glUnit"), rem = document.getElementById("glRem");
  if (nm) D.name = nm.value.trim().slice(0, 40);
  if (un) D.unit = un.value.trim().slice(0, 16);
  if (rem) D.rem = rem.value;
}
A.glSet = patch => { readInputs(); Object.assign(D, patch); fixDraft(); drawSet(); };
A.glSetP = patch => { readInputs(); D.p = { ...(D.p || {}), ...patch }; fixDraft(); drawSet(); };
A.glDw = d => { readInputs(); const s = new Set(D.dw || []); if (s.has(d)) s.delete(d); else s.add(d); D.dw = [...s].sort(); if (!D.dw.length) D.dw = [d]; drawSet(); };
A.glStep = (which, d) => {
  readInputs();
  const k = which === "s" ? "s" : "n", min = 1, max = maxOf();
  const step = D.un === "juz" && D.src === "quran" ? 0.5 : Math.abs(d);
  D[k] = Math.max(min, Math.min(k === "n" ? max : 1e5, Math.round((D[k] + Math.sign(d) * step) * 2) / 2));
  if (k === "n" && D.sOn && D.s <= D.n) D.s = D.n + stepFor(D.n);
  drawSet();
};
const stepFor = n => (n >= 500 ? 100 : n >= 50 ? 10 : n >= 20 ? 5 : 1);
/** The highest target: 5 prayers, 7 days a week, a day's sunnah measure; otherwise none. */
function maxOf() {
  const g = { src: D.src, p: D.p };
  if (D.pattern === "week" && GL.isBinary(g)) return 7;
  if (D.src === "prayers" && !D.p?.p) return 5;
  if (D.src === "adhkar") return D.p?.which ? 1 : 2;
  if (D.src === "tasbih" && GL.TB_SETS[D.p?.unit]) return GL.TB_SETS[D.p.unit].per - 1; // sets a day (33: plenty)
  return 1e5;
}
function fixDraft() {
  const bin = GL.isBinary({ src: D.src, p: D.p });
  if (D.pattern === "week") { D.per = "week"; D.dw = null; if (bin && D.n > 7) D.n = 3; }
  else if (D.pattern === "days") { D.per = "day"; if (!D.dw?.length) D.dw = [1, 4]; if (bin) D.n = 1; }
  else { D.per = "day"; D.dw = null; if (bin) D.n = 1; }
  if (D.src === "adhkar") D.n = Math.min(D.n, D.p?.which ? 1 : 2);
  if (D.src === "prayers" && !D.p?.p) D.n = Math.min(D.n, 5);
  if (D.src === "tasbih" && GL.TB_SETS[D.p?.unit] && D.n > maxOf()) { D.n = 1; if (D.s > maxOf()) D.s = 0; } // a count chip switched to the set
  if (D.s && D.s <= D.n) D.s = D.n + stepFor(D.n);
}
const seg = (opts, cur, act, label) => `<div class="gl-seg" role="radiogroup" aria-label="${esc(label)}">${opts.map(([k, l]) => `<button type="button" role="radio" aria-checked="${k === cur}" class="${k === cur ? "on" : ""}" data-f="gl-sg-${k}" onclick="${act(k)}">${esc(l)}</button>`).join("")}</div>`;
const chips = (opts, cur, act, label) => `<div class="gl-chips" role="radiogroup" aria-label="${esc(label)}">${opts.map(([k, l]) => `<button type="button" role="radio" aria-checked="${k === cur}" class="${k === cur ? "on" : ""}" onclick="${act(k)}">${esc(l)}</button>`).join("")}</div>`;
const sw = (on, act, label, f) => `<button type="button" class="gl-sw${on ? " on" : ""}" role="switch" aria-checked="${on}" aria-label="${esc(label)}" data-f="${f}" onclick="${act}"></button>`;

function drawSet() {
  const d = D, g = { src: d.src, p: d.p }, bin = GL.isBinary(g), src = GL.SOURCES[d.src] || GL.SOURCES.custom;
  const name = d.src === "custom" ? d.name || G.src.custom : d.src === "quran" ? G.tpl.quran[0] : GL.goalName(S, { ...g, name: d.name, unit: d.unit });
  const back = d.back === "new" ? `<button type="button" class="gl-shback" onclick="A.glNew()">${ic("back")}${esc(G.newGoal)}</button>` : "";
  let h = `${back}<div class="z-lhd"><div><h3>${esc(name)}</h3><p class="z-sub">${esc(G.desc[d.src] || "")}</p></div>${closeBtn()}</div>`;
  // what it counts
  if (d.src === "prayers") {
    if (d.p?.p) h += `<p class="gl-lab">${esc(G.prayerLabel)}</p>` + chips(PRAYERS.map(p => [p, prayerName(p)]), d.p.p, k => `A.glSetP({p:'${k}'})`, G.prayerLabel);
    h += `<p class="gl-lab">${esc(G.levelLabel)}</p>` + seg([["ontime", G.lvl.ontime], ["cong", G.lvl.cong], ["prayed", G.lvl.prayed]], d.p?.lvl || "ontime", k => `A.glSetP({lvl:'${k}'})`, G.levelLabel);
  } else if (d.src === "tasbih") {
    h += `<p class="gl-lab">${esc(G.tasbih)}</p>` + chips(GL.tasbihUnits(S).map(u => [u.unit, u.name]), d.p?.unit, k => `A.glSetP({unit:'${k}'})`, G.tasbih);
  } else if (d.src === "read") {
    const opts = GL.readingChoices(S);
    if (opts.length > 1 || !opts.includes(d.p?.id)) h += `<p class="gl-lab">${esc(G.readingLabel)}</p>` + chips(opts.map(id => [id, id === "durud" ? G.src.durud40 : READ.item[id]]), d.p?.id, k => `A.glSetP({id:'${k}'})`, G.readingLabel);
  } else if (d.src === "adhkar") {
    h += `<p class="gl-lab">${esc(G.whichLabel)}</p>` + seg([["", G.which.both], ["morning", G.which.morning], ["evening", G.which.evening]], d.p?.which || "", k => `A.glSetP({which:'${k}'})`, G.whichLabel);
  } else if (d.src === "mutalaah") {
    h += `<p class="gl-lab">${esc(G.unitLabel)}</p>` + seg([["pages", G.qUnit.pages], ["min", G.qUnit.min]], d.p?.unit === "min" ? "min" : "pages", k => `A.glSetP({unit:'${k}'})`, G.unitLabel);
  } else if (d.src === "quran") {
    h += `<p class="gl-lab">${esc(G.unitLabel)}</p>` + seg([["pages", G.qUnit.pages], ["juz", G.qUnit.juz], ["min", G.qUnit.min]], d.un, k => `A.glSet({un:'${k}',n:${({ pages: 5, juz: 1, min: 15 })[k]}})`, G.unitLabel);
  } else if (d.src === "custom") {
    h += `<div class="gl-fields"><div class="z-field"><label for="glName">${esc(G.nameLabel)}</label><input id="glName" maxlength="40" placeholder="${esc(G.namePh)}" value="${esc(d.name)}"></div>
      <div class="z-field"><label for="glUnit">${esc(G.unitLabel)}</label><input id="glUnit" maxlength="16" placeholder="${esc(G.unitPh)}" value="${esc(d.unit)}"></div></div>`;
  }
  // how often
  if (bin) h += `<div class="gl-gap"></div>` + seg([["every", G.pattern.every], ["days", G.pattern.days], ["week", G.pattern.week]], d.pattern, k => `A.glSet({pattern:'${k}'})`, G.pattern.every);
  else h += `<div class="gl-gap"></div>` + seg([["every", G.per.day], ["week", G.per.week]], d.pattern === "week" ? "week" : "every", k => `A.glSet({pattern:'${k}'})`, G.per.day);
  if (d.pattern === "days") {
    h += `<div class="gl-dws" role="group" aria-label="${esc(G.pattern.days)}">${[0, 1, 2, 3, 4, 5, 6].map(i => `<button type="button" class="${d.dw?.includes(i) ? "on" : ""}" aria-pressed="${!!d.dw?.includes(i)}" aria-label="${esc(G.dayName[i])}" onclick="A.glDw(${i})">${G.dayLetters[i]}</button>`).join("")}</div><p class="gl-hint">${esc(G.daysList(d.dw || []))}</p>`;
  }
  // the target
  const showTarget = !bin || d.pattern === "week";
  const u = d.src === "quran" ? G.unit[d.un] : GL.unitOf(S, { ...g, unit: d.unit }, { per: d.per, n: d.n });
  if (showTarget) {
    const perW = d.per === "week" ? G.aWeek : d.src === "prayers" && !d.p?.p ? G.ofFive : G.aDay;
    const sOk = !bin && d.src !== "prayers" && d.src !== "adhkar";
    h += `<p class="gl-lab">${esc(G.target)}</p><div class="gl-grp"><div class="gl-tg"><label class="gl-tn" for="glN"><input id="glN" type="number" inputmode="${d.un === "juz" ? "decimal" : "numeric"}" min="1" value="${d.n}" aria-label="${esc(G.target)}" style="width:${String(d.n).length + 0.6}ch" oninput="this.style.width=(this.value.length+0.6)+'ch'"><span>${esc(`${u ? u + " " : ""}${perW}`)}</span></label>
      <span class="gl-stp"><button type="button" aria-label="${esc(G.stepAria(-1, u))}" onclick="A.glStep('n',-${stepFor(d.n)})">−</button><button type="button" aria-label="${esc(G.stepAria(1, u))}" onclick="A.glStep('n',${stepFor(d.n)})">+</button></span></div>
      ${sOk ? `<div class="gl-srow"><span class="t"><b>${esc(G.stretch)}</b><small>${esc(G.stretchSub)}</small></span>${sw(d.sOn, `A.glSet({sOn:${!d.sOn},s:${d.sOn ? 0 : d.s > d.n ? d.s : d.n * 2}})`, G.stretch, "gl-str")}</div>
      ${d.sOn ? `<div class="gl-srow"><span class="t"><b>${esc(G.stretchTarget)}</b></span><label class="gl-sv"><input id="glS" type="number" inputmode="numeric" min="${d.n + 1}" value="${d.s}" aria-label="${esc(G.stretchTarget)}">${u ? `<span>${esc(u)}</span>` : ""}</label><span class="gl-stp sm"><button type="button" aria-label="${esc(G.stepAria(-1, u))}" onclick="A.glStep('s',-${stepFor(d.s)})">−</button><button type="button" aria-label="${esc(G.stepAria(1, u))}" onclick="A.glStep('s',${stepFor(d.s)})">+</button></span></div>` : ""}` : ""}</div>`;
  } else h += `<p class="gl-hint">${esc(d.pattern === "days" ? G.allDaysNote : G.goodWeekNote)}</p>`;
  // fills in by itself / you add it
  if (src.kind === "both") {
    h += `<p class="gl-lab">${esc(G.counted)}</p>` + seg([["", G.auto], ["manual", G.manual]], d.mode === "manual" ? "manual" : "", k => `A.glSet({mode:'${k}'})`, G.counted) + ((d.mode === "manual" ? G.manualHint : G.autoHint) ? `<p class="gl-hint">${esc(d.mode === "manual" ? G.manualHint : G.autoHint)}</p>` : "");
  }
  // excused days (only where they're offered), the reminder, pause
  const exOn = S.settings.excusedDays !== false;
  const rows = [];
  if (exOn) rows.push(`<div class="gl-srow"><span class="gl-ncm">${mark("nc", { size: 22 })}</span><span class="t"><b>${esc(G.excusedLabel)}</b><small>${esc(G.excusedSub)}</small></span>${sw(d.ex, `A.glSet({ex:${!d.ex}})`, G.excusedLabel, "gl-ex")}</div>`);
  rows.push(`<div class="gl-srow"><span class="t"><b><label for="glRem">${esc(G.reminder)}</label></b><small>${esc(d.rem ? "" : G.reminderOff)}</small></span><input id="glRem" class="gl-time" type="time" value="${esc(d.rem)}">${d.rem ? `<button type="button" class="gl-x" aria-label="${esc(G.reminderClear)}" onclick="A.glSet({rem:''});document.getElementById('glRem')&&(document.getElementById('glRem').value='')">${ic("x")}</button>` : ""}</div>`);
  if (d.edit) {
    const p = GD.pauseOn(goalById(d.edit) || {}, todayKey());
    rows.push(`<button type="button" class="gl-srow gl-pzr" onclick="A.glPause('${d.edit}')">${ic("pause", "i gl-pzi")}<span class="t"><b>${esc(G.pauseRow)}</b></span><span class="gl-val">${esc(p ? G.pausedUntil(p[1]).replace(/^Paused /, "") : COMMON.off)}</span>${ic("chev", "i gl-chev")}</button>`);
  }
  h += `<div class="gl-grp gl-extras">${rows.join("")}</div>`;
  if (exOn && d.ex) h += `<p class="z-fine">${esc(G.excusedNote)}</p>`;
  if (d.src === "quran") h += `<button type="button" class="zt-link gl-plan" onclick="A.qgPlan&&A.qgPlan()">${esc(G.finishQuran)}</button>`;
  h += `<div class="z-shfoot gl-foot"><button class="z-pbtn z-full gl-big-btn" data-f="gl-save" onclick="A.glSave()">${esc(d.edit ? G.saveGoal : G.addGoal)}</button></div>`;
  if (d.edit) h += `<div class="gl-center"><button type="button" class="zt-link mute" onclick="A.glRemove('${d.edit}')">${esc(G.removeGoal)}</button></div>`;
  openSheet(`<div class="z-sh gl-sh gl-set">${h}</div>`);
}

/** Save a spec as a goal (new, or the running one it matches). The Qurʾān goal goes through the reader's setGoal. */
function saveSpec(spec, editId = "") {
  const key = todayKey(), now = NOW();
  if (spec.src === "quran") {
    setQuranGoal(S, { type: spec.un || "pages", n: spec.n, per: spec.per }, now);
    GD.changeGoal(S, "quran", { s: spec.s || null, rem: spec.rem || "", ex: spec.ex !== false, ...(spec.from && !GD.goalsOf(S).quran?.from ? { from: spec.from } : {}) }, key);
    commit();
    return GD.goalsOf(S).quran;
  }
  let g;
  if (editId) {
    GD.changeGoal(S, editId, { n: spec.n, s: spec.s || null, per: spec.per, dw: spec.dw || null, mode: spec.mode || "", ex: spec.ex !== false, rem: spec.rem || "", name: spec.name, unit: spec.unit, p: spec.p }, key);
    g = GD.goalsOf(S)[editId];
  } else g = GD.addGoal(S, spec, key);
  if (g) commit();
  return g;
}
A.glSave = () => {
  readInputs();
  const d = D; if (!d) return;
  if (d.src === "custom" && !d.name) { document.getElementById("glName")?.focus(); return; }
  fixDraft();
  const spec = { src: d.src, p: d.p, name: d.src === "custom" ? d.name : undefined, unit: d.src === "custom" ? d.unit : undefined, n: d.n, s: d.sOn && d.s > d.n ? d.s : 0, per: d.per, dw: d.pattern === "days" ? d.dw : null, mode: d.mode, ex: d.ex, rem: d.rem, from: d.from, un: d.un };
  const g = saveSpec(spec, d.edit);
  if (!g) return;
  closeSheet();
  toast(d.edit ? G.saved : G.added(GL.goalName(S, g)));
  D = null;
};

/**
 * Open the set-goal sheet from another feature (see the API at the top). Returns nothing.
 */
export function openSetGoal(opts = {}) {
  const src = GL.SOURCES[opts.source] ? opts.source : "custom";
  const p = { ...(opts.p || {}) };
  for (const k of ["unit", "id", "k", "lvl", "which"]) if (opts[k] !== undefined && p[k] === undefined) p[k] = opts[k];
  if (opts.prayer && p.p === undefined) p.p = opts.prayer;
  if (src === "prayers" && !p.lvl) p.lvl = "ontime";
  // Tasbīḥ Fāṭimah counts whole sets (goals.TB_SETS): the set-done screen's 34 (its last step) is one set
  const set = src === "tasbih" ? GL.TB_SETS[p.unit] : null;
  if (set && opts.target >= set.per) opts = { ...opts, target: Math.max(1, Math.round(opts.target / set.per)) };
  const cands = GL.templates(S).flatMap(x => x.items).filter(x => x.spec.src === src);
  const tpl = cands.find(x => JSON.stringify(x.spec.p || {}) === JSON.stringify(p)) || cands.find(x => x.spec.p && Object.keys(p).every(k => x.spec.p[k] === p[k])) || cands[0];
  const base = tpl?.spec || { n: 1, per: "day" };
  const spec = { ...base, src, p: Object.keys(p).length ? p : base.p, n: opts.target > 0 ? opts.target : base.n, s: opts.stretch || 0, per: opts.per || base.per, dw: "dw" in opts ? opts.dw : opts.per === "week" ? null : base.dw, from: opts.from || (["tasbih", "durud"].includes(src) ? src : src === "quran" ? "reader" : ""), name: opts.name, unit: src === "custom" ? opts.unit : undefined, un: src === "quran" ? (p.unit || "pages") : undefined };
  if (src === "read" && p.id === "durud" && !opts.from) spec.from = "durud";
  openSet(spec, {});
}
A.openSetGoal = openSetGoal;

/** The goal running today for a thing (source and its settings), or null. */
export function goalFor(St, source, settings = {}) {
  return GL.sameGoal(St, { src: source, p: Object.keys(settings).length ? settings : undefined, name: settings.name }, dkey(NOW()));
}
/** A goal's line today ("64 of 100", "Done", "Paused until …"). */
export function goalLineFor(St, g) {
  const it = GL.todayGoals(St, NOW()).find(x => x.g.id === g.id);
  return it ? GL.progressText(St, it) : "";
}

/* =================================================================================================
   Today's Good deeds sheet (03): today's goals with their amounts, on top
   ================================================================================================= */
/**
 * The Goals group for the Good deeds sheet (home.js chosenSheet), unprefixed classes (the sheet prefixes them with z-).
 * "" when goals are off or there are none today.
 */
export function goalsDeedsGroup(key = todayKey()) {
  if (!GL.goalsOn(S) || key !== todayKey()) return "";
  const items = GL.todayGoals(S, NOW()).filter(it => !it.paused && it.res.state !== "off" && it.res.state !== "nc" && it.res.state !== "none");
  if (!items.length) return "";
  const rows = items.map(it => {
    const { g, res } = it, name = GL.goalName(S, g), line = GL.progressText(S, it);
    let right = "";
    if (it.weekly) right = GL.isManual(g) && GL.isBinary(g) ? tickBtn(g, key) : `<span class="glw">${esc(G.thisWeek)}</span>`;
    else if (GL.isDone(res.state) && !(GL.isManual(g) && !GL.isBinary(g))) right = `<span class="glmk">${markOf(res, 26)}</span>`;
    else if (GL.isManual(g)) right = GL.isBinary(g) ? tickBtn(g, key) : addBtn(g, key);
    else if (g.src === "durud" && (S.amalList || []).find(a => a.id === "salawat")?.detail === "count" && A.detailSheet) right = `<button type="button" class="cnt gladd" data-f="gl-cnt-${g.id}" aria-label="${esc(`${name}: ${G.countBtn}`)}" onclick="A.detailSheet('salawat','${key}','deeds')">${ic("plus", "")}${esc(G.countBtn)}</button>`;
    return `<div class="gl-row gl-in" role="group" aria-label="${esc(`${name}: ${line}`)}">${ring(fracOf(it), { size: 38, w: 4, icon: GL.iconOf(g) })}<span class="t"><b>${esc(name)}</b><small>${esc(line)}</small></span>${right}</div>`;
  }).join("");
  return `<div class="lsec">${esc(G.inDeeds)}</div><div class="drows glgrp">${rows}</div>`;
}
/** The footnote under the Good deeds sheet when it lists goals. */
export const goalsDeedsFoot = (key = todayKey()) => (G.deedsFoot && goalsDeedsGroup(key) ? `<p class="note2 glfoot">${esc(G.deedsFoot)}</p>` : "");
function addBtn(g, key) {
  const st = stepOf(g) === 5 ? 15 : stepOf(g), u = GL.unitOf(S, g);
  const lbl = st === 1 && !u ? G.addStep(1, "") : G.addStep(st, u === "min" ? "min" : "");
  return `<button type="button" class="cnt gladd" data-f="gl-add-${g.id}" aria-label="${esc(`${GL.goalName(S, g)}: ${G.stepAria(st, u)}`)}" onclick="A.glAdd('${g.id}',${st},'${key}')">${ic("plus", "")}${esc(lbl)}</button>`;
}
function tickBtn(g, key) {
  const on = GD.manualOn(S, g.id, key) > 0;
  return `<button type="button" class="tick" role="checkbox" aria-checked="${on}" aria-label="${esc(GL.goalName(S, g))}" data-f="gl-tick-${g.id}" onclick="A.glTick('${g.id}','${key}')"><span class="bx${on ? " on" : ""}">${on ? ic("check", "") : ""}</span></button>`;
}
A.glAdd = (id, step, key = todayKey()) => {
  const before = GD.manualOn(S, id, key), g = goalById(id); if (!g) return;
  const v = GD.setManual(S, id, key, before + step);
  commit();
  toast(G.addedN(GL.goalName(S, g), G.ofN(v, GD.targetOn(g, key)?.n || v, GL.unitOf(S, g))), { undo: () => { GD.setManual(S, id, key, before); commit(); } });
};
A.glTick = (id, key = todayKey()) => {
  const before = GD.manualOn(S, id, key);
  GD.setManual(S, id, key, before > 0 ? 0 : 1);
  commit();
};

/* =================================================================================================
   Where the deed is done: the Qurʾān reader's offer
   ================================================================================================= */
const OFFER = "zad-goal-offer";
/**
 * Leaving the Qurʾān reader after reading today, with no Qurʾān goal: once a week at most, a toast offers "Make it a
 * goal" (the set-goal sheet, with today's pages as the number). Kept on this phone only.
 */
export function offerReaderGoal(now = NOW()) {
  try {
    if (!GL.goalsOn(S) || quranGoal(S)) return;
    const n = Math.round(dayReading(S, dkey(now)).pages);
    if (n < 2) return;
    const last = localStorage.getItem(OFFER) || "";
    if (last && dkey(addDays(parseKey(last), 7)) > dkey(now)) return;
    localStorage.setItem(OFFER, dkey(now));
    toast(G.readerOffer(n), { action: { label: G.makeGoal, run: () => openSetGoal({ source: "quran", unit: "pages", target: Math.max(1, Math.min(n, 20)), from: "reader" }) } });
  } catch (e) { /* storage blocked: no offer */ }
}

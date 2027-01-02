/*
 * Personal goals: the data (Dec 2026; free feature, design chosen by the owner: design-review/mockups2/redesign/goals
 * and goals-options, P1+P3 · C1+C3 · V2+V1 · x-options · x-pause). Pure: no DOM, no storage, no store import (store.js
 * imports this for normalize and the cloud merge). What a goal counts and whether a day met it: src/goals.js. Screens:
 * src/views/goals.js.
 *
 * KEEP THE BACKUP SMALL. Only settings and hand-entered numbers are stored; met / exceeded / not counted are always worked
 * out again from the logs the app already keeps (prayers, sunnah, day.reads, day.quran, day.tb, qada.dayLog ...).
 *
 * S.goals = {                                   (in the main document; absent until the first goal is made)
 *   list: { [id]: goal },
 *   nn?: "YYYY-MM-DD",                          "Not now" on A small start: not offered again for a while
 * }
 * goal = {                                      generic and serialisable, so a teacher's checklist (Zad Plus, later) can
 *                                               be a list of these sent to a student
 *   id, src,                                    what it counts: a key of goals.SOURCES ("prayers", "quran", "tasbih", ...)
 *   p?: { ... },                                the source's own settings: { lvl: "ontime", p: "Fajr" }, { unit: "three.istighfar" }
 *   name?, unit?,                               a custom goal's own name and unit word
 *   t: [{ f, n, s?, per, dw?, un?, pl? }],      targets by date: from day f on, n (stretch s) a day or a week (per "day" |
 *                                               "week"); dw: the days of the week counted (0 = Sunday) for "Mon + Thu";
 *                                               un: the Qurʾān goal's unit then; pl: { sk, tr } a "Finish the Qurʾān" plan
 *                                               (its first day, pages to read: once read, later days aren't judged).
 *                                               A past day is judged by the entry it had.
 *   off?: [[from, to]],                         days it wasn't running (removed, then started again: addGoal), not judged
 *   mode?: "manual",                            "You add it" (numbers by hand in day.g) instead of "Fills in by itself"
 *   ex?: false,                                 excused days counted (default: not counted, never "missed")
 *   rem?: "HH:MM",                              a daily reminder (src/notify.js, inside its budget)
 *   pz?: [[from, to]],                          paused days, to "" = until I resume. Nothing resets.
 *   from?: "reader" | "durud" | "tasbih" | "progress" | "suggest",  where it was set (shown in the Progress list)
 *   end?: "YYYY-MM-DD",                         removed: counted until the day before; its past days stay in history
 *   sg?: "YYYY-MM",                             the month a raise / lower suggestion was last shown for it (at most one)
 *   del?: ms,                                   deleted outright (made by mistake the same day): a tombstone for the merge
 *   u: ms,                                      last change, for the merge
 * }
 * Hand-entered numbers ("You add it": mutālaʿah minutes, fasts, a custom count) live in the day log, so they sync with
 * the day and are cut into the year documents with it:
 *   S.days[key].g  = { [goalId]: n }            small integers; a number put back to 0 stays as 0, so a merge can't revive it
 *   S.days[key].gu = ms                         when g last changed: g's own clock for the merge (mergeDayG)
 *   S.days[key].gs = { [goalId]: [ms, n] }      each goal's own stamp, with the number it stamped (1 Jan 2027): a number
 *                                               changed since by an older version (which doesn't stamp) goes by gu
 *
 * MERGE (two phones): goals one by one by their own u (a deletion too: its u is when); "Not now" keeps the later date; a day's
 * g like day.tb (src/tasbih.js mergeTb), goal by goal: the later of the goal's own stamps (gs) wins when both copies have
 * one, else the copy with the later gu (numbers from before gs); a goal only one copy has is kept. So a number changed on
 * one phone and another goal's on the other, the same day, both stay.
 * Goals never add Provisions points (points.js knows nothing of them): the deeds they count already earn theirs, and
 * counting them twice would reward the same deed twice.
 */
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const isKey = k => typeof k === "string" && /^\d{4}-\d{2}-\d{2}$/.test(k);
const pad = n => String(n).padStart(2, "0");
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const addDaysKey = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dkey(d); };

/** Tombstones (del) are dropped this long after the deletion: every phone has synced by then. */
export const TOMBSTONE_MS = 400 * 864e5; // a phone left in a drawer for a year still syncs without bringing it back
/** At most this many goals (a sane cap for the list, the reminders and the backup). */
export const MAX_GOALS = 40;
export const PERS = ["day", "week"];

/* ---------- reading ---------- */
/** The goals as stored, or an empty list. */
export const goalsOf = S => (isObj(S?.goals?.list) ? S.goals.list : {});
/** Every goal that isn't deleted (ended ones too: their past days still show), oldest first. */
export function allGoals(S) {
  const list = Object.values(goalsOf(S));
  if (!goalsOf(S).quran) { const q = quranEntry(S); if (q) list.push(q); } // the reader's goal from before goals existed
  return list.filter(g => g && !g.del && Array.isArray(g.t) && g.t.length).sort((a, b) => (a.t[0].f < b.t[0].f ? -1 : a.t[0].f > b.t[0].f ? 1 : a.id < b.id ? -1 : 1));
}
/** The goals still running on day `key` (not removed by then), oldest first. */
export const liveGoals = (S, key) => allGoals(S).filter(g => !g.end || g.end > key);
/** The target entry day `key` is judged by (null before the goal began). */
export function targetOn(g, key) {
  let cur = null;
  for (const e of g?.t || []) { if (e.f <= key) cur = e; else break; }
  return cur;
}
export const currentTarget = g => (g?.t?.length ? g.t[g.t.length - 1] : null);
export const startOf = g => g?.t?.[0]?.f || "";
/** Whether day `key` is in a gap when the goal wasn't running (g.off: removed, then started again). */
export const offOn = (g, key) => (g?.off || []).some(r => r[0] <= key && key <= r[1]);
/** The pause covering day `key`, or null. */
export function pauseOn(g, key) {
  for (const r of g?.pz || []) if (r[0] <= key && (!r[1] || key <= r[1])) return r;
  return null;
}

/* ---------- normalize (store.normalize) ---------- */
function cleanTarget(e) {
  if (!isObj(e) || !isKey(e.f) || !(Number(e.n) > 0) || !PERS.includes(e.per)) return null;
  const out = { ...e, n: Number(e.n) };
  if (!(Number(out.s) > out.n)) delete out.s; else out.s = Number(out.s);
  if (Array.isArray(out.dw)) { out.dw = [...new Set(out.dw.map(Number).filter(x => Number.isInteger(x) && x >= 0 && x <= 6))].sort(); if (!out.dw.length || out.dw.length === 7 || out.per !== "day") delete out.dw; } else delete out.dw;
  if (out.pl !== undefined) { if (isObj(out.pl) && isKey(out.pl.sk) && Number(out.pl.tr) > 0) out.pl = { sk: out.pl.sk, tr: Number(out.pl.tr) }; else delete out.pl; }
  return out;
}
function cleanGoal(id, x) {
  if (!isObj(x)) return null;
  if (x.del) return { id, del: Number(x.del) || 1, u: Number(x.u) || 0 };
  if (typeof x.src !== "string" || !x.src) return null;
  const t = (Array.isArray(x.t) ? x.t : []).map(cleanTarget).filter(Boolean).sort((a, b) => (a.f < b.f ? -1 : a.f > b.f ? 1 : 0));
  // one entry per day: the last one written for a day wins
  const byDay = [];
  for (const e of t) { if (byDay.length && byDay[byDay.length - 1].f === e.f) byDay[byDay.length - 1] = e; else byDay.push(e); }
  if (!byDay.length) return null;
  const out = { ...x, id, t: byDay, u: Number(x.u) || 0 };
  if (out.pz !== undefined) {
    out.pz = (Array.isArray(out.pz) ? out.pz : []).filter(r => Array.isArray(r) && isKey(r[0]) && (r[1] === "" || isKey(r[1])) && (!r[1] || r[1] >= r[0])).map(r => [r[0], r[1]]);
    if (!out.pz.length) delete out.pz;
  }
  if (out.off !== undefined) {
    out.off = (Array.isArray(out.off) ? out.off : []).filter(r => Array.isArray(r) && isKey(r[0]) && isKey(r[1]) && r[1] >= r[0]).map(r => [r[0], r[1]]);
    if (!out.off.length) delete out.off;
  }
  if (out.end !== undefined && !isKey(out.end)) delete out.end;
  if (out.rem !== undefined && !/^\d{2}:\d{2}$/.test(out.rem)) delete out.rem;
  if (out.p !== undefined && !isObj(out.p)) delete out.p;
  // (Tasbīh Fātimah goals are made in whole sets by the set-goal sheet, views/goals.js openSetGoal. Their targets are kept
  // as stored: no build that made them in counts ever reached anyone, so nothing is converted on load or merge.)
  return out;
}
/**
 * The goals part of a state: unknown fields kept (a newer app version's), broken goals dropped, target entries sorted.
 * Returns undefined for undefined (a state without goals stays without the key).
 */
export function normalizeGoals(g) {
  if (g === undefined) return undefined;
  if (!isObj(g)) return { list: {} };
  const out = { ...g, list: {} };
  for (const [id, x] of Object.entries(isObj(g.list) ? g.list : {})) { const n = cleanGoal(id, x); if (n) out.list[id] = n; }
  if (out.nn !== undefined && !isKey(out.nn)) delete out.nn;
  return out;
}

/* ---------- merge (store.mergeCore) ---------- */
/** Deterministic order of two copies with the same u, so both phones keep the same one. */
const heavier = (a, b) => (JSON.stringify(a) >= JSON.stringify(b) ? a : b);
/**
 * Two phones' goals joined: each goal by its own u (the later change, a deletion included), "Not now" the later
 * date; tombstones older than TOMBSTONE_MS are dropped. Undefined when neither side has goals.
 */
export function mergeGoals(a, b, now = Date.now()) {
  if (a === undefined && b === undefined) return undefined;
  const A = normalizeGoals(a) || { list: {} }, B = normalizeGoals(b) || { list: {} };
  const out = { ...B, ...A, list: {} };
  for (const id of [...new Set([...Object.keys(A.list), ...Object.keys(B.list)])].sort()) {
    const x = A.list[id], y = B.list[id];
    let g = !x ? y : !y ? x : null;
    // the later change wins, a deletion included (its u is when it was deleted); a goal made again after a deletion
    // (the Qurʾān goal keeps its id) is later still. Same time: the deletion, else the same copy on both phones.
    if (!g) g = x.u > y.u ? x : y.u > x.u ? y : x.del || y.del ? (x.del ? x : y) : heavier(x, y);
    if (g.del && now - g.del > TOMBSTONE_MS) continue;
    out.list[id] = JSON.parse(JSON.stringify(g));
  }
  const nn = [A.nn, B.nn].filter(isKey).sort().pop();
  if (nn) out.nn = nn; else delete out.nn;
  return out;
}

/**
 * One entry of two copies (x, y: the values, null when a copy hasn't it; sx, sy: their own stamps or null; ua, ub: the
 * copies' whole stamps, gu / tbu): [value, stamp]. Only one copy has it: that one. Both stamped: the later stamp (equal:
 * the higher value). Otherwise the later whole stamp, as before there were entry stamps (equal: the higher value). The
 * stamp is the winner's own, else its copy's whole stamp. Symmetric. Used for day.g here and day.tb (src/tasbih.js).
 */
export function pickEntry(x, y, sx, sy, ua, ub) {
  const ex = sx ?? ua, ey = sy ?? ub;
  if (y == null) return [x, ex];
  if (x == null) return [y, ey];
  const [ca, cb] = sx != null && sy != null ? [sx, sy] : [ua, ub];
  if (ca !== cb) return ca > cb ? [x, ex] : [y, ey];
  return x !== y ? (x > y ? [x, ex] : [y, ey]) : [x, Math.max(ex, ey)];
}
/**
 * A goal's own stamp on day `d` (ms), or null: none, or the number it stamped isn't the number there now (an older app
 * version, which doesn't stamp goals, changed it since: it goes by gu then, as before).
 */
export function goalStamp(d, id) {
  const s = isObj(d?.gs) ? d.gs[id] : undefined;
  return Array.isArray(s) && Number.isFinite(s[0]) && s[0] > 0 && Number.isFinite(d.g?.[id]) && d.g[id] === s[1] ? s[0] : null;
}
/**
 * Two copies of a day's hand-entered numbers ({ g, gu, gs? }), goal by goal: by the goals' own stamps (day.gs) when both
 * copies have one, else the later gu as before; a goal only one copy has is kept (two phones offline: neither entry is
 * lost); equal stamps keep the higher number. gs only when a copy has some. Null when neither has g.
 */
export function mergeDayG(a, b) {
  const ga = isObj(a?.g) ? a.g : null, gb = isObj(b?.g) ? b.g : null;
  if (!ga && !gb) return null;
  const ua = Number(a?.gu) || 0, ub = Number(b?.gu) || 0;
  const stamped = (ga && isObj(a.gs)) || (gb && isObj(b.gs));
  const g = {}, gs = {};
  for (const id of [...new Set([...Object.keys(ga || {}), ...Object.keys(gb || {})])].sort()) {
    const va = Number.isFinite(ga?.[id]) ? ga[id] : null, vb = Number.isFinite(gb?.[id]) ? gb[id] : null;
    if (va == null && vb == null) continue;
    const [v, s] = pickEntry(va, vb, va == null ? null : goalStamp(a, id), vb == null ? null : goalStamp(b, id), ua, ub);
    g[id] = v;
    if (stamped && s > 0) gs[id] = [s, v];
  }
  return stamped ? { g, gu: Math.max(ua, ub), gs } : { g, gu: Math.max(ua, ub) };
}

/* ---------- changes (all take S and change it in place; the caller saves with commit()) ---------- */
/** A merge stamp that never goes back: the clock, or one past the stamp it replaces (a clock that was ahead, put right). */
const later = (prev, now) => Math.max(Number(now) || 0, (Number(prev) || 0) + 1);
let seq = 0;
/** A short id: time in base 36 and a little randomness (two phones making a goal the same second still differ). */
export const newGoalId = (now = Date.now()) => `g${now.toString(36).slice(-6)}${(seq++ % 36).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const listOf = S => { S.goals = isObj(S.goals) ? S.goals : { list: {} }; if (!isObj(S.goals.list)) S.goals.list = {}; return S.goals.list; };

/**
 * Make a goal starting on day `key`. spec: { src, p?, name?, unit?, n, s?, per, dw?, un?, mode?, ex?, rem?, from?, id? }.
 * Returns the goal, or null (bad spec or too many goals). A goal with that id that was removed is started again (its old
 * target entries stay, so its past days are still judged by them).
 */
export function addGoal(S, spec, key, now = Date.now()) {
  const list = listOf(S);
  if (!spec?.src || !(Number(spec.n) > 0)) return null;
  if (allGoals(S).filter(g => !g.end).length >= MAX_GOALS) return null;
  const id = spec.id || newGoalId(now);
  const entry = cleanTarget({ f: key, n: Number(spec.n), s: spec.s, per: spec.per || "day", dw: spec.dw, ...(spec.un ? { un: spec.un } : {}), ...(spec.pl ? { pl: spec.pl } : {}) });
  if (!entry) return null;
  const old = list[id] && !list[id].del ? list[id] : null;
  const g = { id, src: spec.src, t: old ? [...old.t.filter(e => e.f < key), entry] : [entry], u: now };
  if (old?.pz) g.pz = old.pz.filter(r => r[0] < key).map(r => [r[0], r[1] && r[1] < key ? r[1] : addDaysKey(key, -1)]);
  // started again after it was removed: the days between weren't running (not judged by the old target)
  if (old) {
    const off = (old.off || []).filter(r => r[0] < key).map(r => [r[0], r[1] < key ? r[1] : addDaysKey(key, -1)]);
    if (old.end && old.end < key) off.push([old.end, addDaysKey(key, -1)]);
    if (off.length) g.off = off;
  }
  for (const k of ["p", "name", "unit", "mode", "rem", "from"]) if (spec[k] !== undefined && spec[k] !== "" && spec[k] !== null) g[k] = typeof spec[k] === "object" ? JSON.parse(JSON.stringify(spec[k])) : spec[k];
  if (spec.ex === false) g.ex = false;
  list[id] = cleanGoal(id, g);
  return list[id];
}

/**
 * Change a goal from day `key` on. Target fields (n, s, per, dw, un) add a dated entry (or replace today's), so the days
 * before keep the target they had; the others (name, unit, mode, ex, rem, from) simply change. s: 0 / null clears the
 * stretch; rem: "" clears the reminder. Returns false if there is no such goal.
 */
export function changeGoal(S, id, patch, key, now = Date.now()) {
  const g = goalsOf(S)[id];
  if (!g || g.del) return false;
  const cur = currentTarget(g);
  const T = ["n", "s", "per", "dw", "un", "pl"];
  if (T.some(k => k in patch)) {
    const next = { ...cur, f: key };
    for (const k of T) if (k in patch) { if (patch[k] === null || patch[k] === undefined || patch[k] === 0 || patch[k] === "") delete next[k]; else next[k] = patch[k]; }
    if (!next.n) next.n = cur.n;
    const e = cleanTarget(next);
    if (e) {
      const same = JSON.stringify({ ...e, f: "" }) === JSON.stringify({ ...cur, f: "" });
      if (!same) g.t = [...g.t.filter(x => x.f < key), e];
    }
  }
  for (const k of ["name", "unit", "mode", "rem", "from", "p", "sg"]) {
    if (!(k in patch)) continue;
    if (patch[k] === "" || patch[k] === null || patch[k] === undefined) delete g[k];
    else g[k] = typeof patch[k] === "object" ? JSON.parse(JSON.stringify(patch[k])) : patch[k];
  }
  if ("ex" in patch) { if (patch.ex === false) g.ex = false; else delete g.ex; }
  g.u = later(g.u, now);
  return true;
}

/**
 * Pause a goal from day `from` to day `to` inclusive ("" = until I resume). A pause that overlaps another is joined to it.
 * Paused days are left out of every count; nothing resets.
 */
export function pauseGoal(S, id, from, to = "", now = Date.now()) {
  const g = goalsOf(S)[id];
  if (!g || g.del || !isKey(from) || (to && (!isKey(to) || to < from))) return false;
  const all = [...(g.pz || []), [from, to]].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const out = [];
  for (const r of all) {
    const last = out[out.length - 1];
    if (last && (!last[1] || addDaysKey(last[1], 1) >= r[0])) last[1] = !last[1] || !r[1] ? "" : (r[1] > last[1] ? r[1] : last[1]);
    else out.push([r[0], r[1]]);
  }
  g.pz = out;
  g.u = later(g.u, now);
  return true;
}
/** Resume today (`key`): a pause running now ends yesterday; one that only starts today or later is taken away. */
export function resumeGoal(S, id, key, now = Date.now()) {
  const g = goalsOf(S)[id];
  if (!g || g.del || !g.pz) return false;
  const y = addDaysKey(key, -1);
  g.pz = g.pz.map(r => (r[0] >= key ? null : (!r[1] || r[1] >= key) ? [r[0], y] : r)).filter(Boolean);
  if (!g.pz.length) delete g.pz;
  g.u = later(g.u, now);
  return true;
}
/**
 * Remove a goal on day `key`. It stops counting from that day; its past days stay in the history (the day sheet still
 * shows them). A goal made today with nothing entered by hand is deleted outright (a tombstone for the merge).
 * Returns "ended" | "deleted" | false.
 */
export function removeGoal(S, id, key, now = Date.now()) {
  const list = goalsOf(S), g = list[id];
  if (!g || g.del) return false;
  const hand = Object.values(S.days || {}).some(d => isObj(d?.g) && d.g[id] > 0);
  if (startOf(g) >= key && !hand) { const u = later(g.u, now); list[id] = { id, del: u, u }; return "deleted"; }
  g.end = key;
  g.u = later(g.u, now);
  return "ended";
}
/** Put back a goal exactly as it was (the Undo of a removal). */
export function restoreGoal(S, goal, now = Date.now()) {
  if (!goal?.id) return;
  const cur = listOf(S)[goal.id];
  listOf(S)[goal.id] = { ...JSON.parse(JSON.stringify(goal)), u: later(Math.max(Number(cur?.u) || 0, Number(goal.u) || 0), now) };
}

/**
 * The number entered by hand for goal `id` on day `key` (0 when none).
 */
export const manualOn = (S, id, key) => { const v = S?.days?.[key]?.g?.[id]; return Number.isFinite(v) ? v : 0; };
/**
 * Set the number entered by hand for goal `id` on day `key` (a whole number, 0 or more; 0 stays as 0 so a sync can't
 * bring the old number back). A user log of the day (day.first), like the other logs. `now`: when it was entered (a
 * widget's tap: the tap's time); the goal's stamp (day.gs) never goes back past the one it replaces, and the day's
 * other numbers are stamped too (with gu when they have no stamp of their own yet). Caller commits.
 */
export function setManual(S, id, key, n, now = Date.now()) {
  const v = Math.max(0, Math.min(100000, Math.round(Number(n) || 0)));
  S.days ||= {};
  const day = (S.days[key] ||= { prayers: {}, amal: {}, note: "" });
  if (manualOn(S, id, key) === v && day.g && id in day.g) return v;
  const prev = isObj(day.g) ? day.g : {}, gu = Number(day.gu) || 0, gs = {};
  for (const k of Object.keys(prev)) {
    if (k === id || !Number.isFinite(prev[k])) continue;
    const s = goalStamp(day, k) ?? gu;
    if (s > 0) gs[k] = [s, prev[k]];
  }
  const own = goalStamp(day, id) ?? (Number.isFinite(prev[id]) ? gu : 0);
  gs[id] = [later(own, now), v];
  day.g = { ...prev, [id]: v };
  day.gs = gs;
  day.gu = Math.max(later(gu, now), gs[id][0]);
  if (v > 0 && !(day.first > 0)) day.first = now;
  day.u = later(day.u, Date.now());
  return v;
}
/** "Not now" on A small start, on day `key`. */
export function dismissStart(S, key) { listOf(S); S.goals.nn = key; }

/* ---------- the Qurʾān goal (src/quran-goal.js) ----------
 * The reader's reading goal (S.settings.quranGoal: pages / juzʾ / minutes a day or a week, or "Finish the Qurʾān") is the
 * one Qurʾān goal: Progress → Goals shows it as goal id "quran", and both the reader's sheet and the Goals sheet change it
 * through quran-goal.setGoal, which calls noteQuran here so its dated targets are kept. A goal set before goals existed
 * (no entry yet) shows from S.createdKey with its current target (quranEntry), until it is next changed.
 * ONE SOURCE: the goal entry keeps the reader's goal itself as p.q, and quran-goal.goalOf reads that (quranStored), not
 * S.settings.quranGoal: the settings sync whole by S.updatedAt and the goal by its own u, so after two phones merge they
 * could otherwise disagree. S.settings.quranGoal is still written (data from before, an older app version).
 */
/**
 * The reader's goal as stored (unchecked; quran-goal.goalOf checks it): goal "quran"'s p.q; null when that goal was
 * removed (ended or deleted); else, no such goal or one made before p.q was kept, S.settings.quranGoal.
 */
export function quranStored(S) {
  const g = goalsOf(S).quran;
  if (isObj(g)) {
    if (g.del || g.end) return null;
    if (isObj(g.p?.q)) return g.p.q;
  }
  return isObj(S?.settings?.quranGoal) ? S.settings.quranGoal : null;
}
const QUNITS = ["pages", "juz", "min"];
/** The target entry fields for a reader goal (a plan: its first pace in pages a day). */
function quranSpec(q) {
  if (!isObj(q)) return null;
  if (q.type === "khatm") {
    // as quran-goal.khatmPages: the Ramadan preset's extra khatms (q.times 2 or 3) each add the whole mushaf
    const toRead = Math.max(1, (Number(q.total) || 610) - (Number(q.start) || 1) + 1) + ([2, 3].includes(q.times) ? (q.times - 1) * (Number(q.total) || 610) : 0);
    const days = q.days > 0 ? q.days : isKey(q.endKey) && isKey(q.startKey) ? Math.max(1, Math.round((parseKey(q.endKey) - parseKey(q.startKey)) / 864e5) + 1) : 30;
    return { n: Math.max(1, Math.ceil(toRead / days)), per: "day", un: "pages", plan: true, ...(isKey(q.startKey) ? { pl: { sk: q.startKey, tr: toRead } } : {}) };
  }
  return QUNITS.includes(q.type) && q.n > 0 && PERS.includes(q.per) ? { n: q.n, per: q.per, un: q.type } : null;
}
/** The entry Progress → Goals shows for the reader's goal: the stored one, else one made up from the settings. */
export function quranEntry(S) {
  const g = goalsOf(S).quran;
  if (g) return g.del ? null : g;
  const sp = quranSpec(S?.settings?.quranGoal);
  if (!sp) return null;
  const f = S.settings.quranGoal.type === "khatm" && isKey(S.settings.quranGoal.startKey) ? S.settings.quranGoal.startKey : (isKey(S.createdKey) ? S.createdKey : "2000-01-01");
  return { id: "quran", src: "quran", p: { unit: sp.un }, from: "reader", t: [{ f, n: sp.n, per: sp.per, un: sp.un, ...(sp.pl ? { pl: sp.pl } : {}) }], u: 0, virtual: true };
}
/**
 * The reader's goal changed from `prev` to `next` (null: cleared) on day `key`: keep goal "quran" in step (a dated
 * target, started again, or removed). Called by quran-goal.setGoal. Caller commits.
 */
export function noteQuran(S, prev, next, key, now = Date.now()) {
  const list = listOf(S), sp = quranSpec(next);
  let cur = list.quran && !list.quran.del ? list.quran : null;
  if (!cur && quranSpec(prev) && !list.quran) {
    // a goal from before goals existed: keep its past as it was shown (quranEntry), then change it from today
    const v = quranEntry({ ...S, goals: { list: {} }, settings: { ...S.settings, quranGoal: prev } });
    if (v) { delete v.virtual; v.u = now; list.quran = v; cur = v; }
  }
  if (!sp) { if (cur && !(cur.end && cur.end <= key)) removeGoal(S, "quran", key, now); return; }
  // p.q: the reader's goal itself, so the goal (merged by its own u) is the one place both screens read (quranStored)
  const fields = { n: sp.n, per: sp.per, un: sp.un, dw: null, pl: sp.pl || null }, p = { unit: sp.un, q: JSON.parse(JSON.stringify(next)) };
  if (cur && !(cur.end && cur.end <= key)) { changeGoal(S, "quran", { ...fields, p }, key, now); return; }
  addGoal(S, { id: "quran", src: "quran", p, ...fields, from: cur?.from || "reader" }, key, now);
  if (list.quran) delete list.quran.end;
}

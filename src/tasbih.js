/*
 * Tasbīh counter: the model (31 Dec 2026). Design chosen by the owner from design-review/mockups2/redesign/
 * tasbih-layouts and tasbih-beads: entries E1 (a Tasbīh chip in Adhkār) + E2 (the carry-on card on Read → Adhkār),
 * counter L1 (bead ring, tap pad) with L4 (Night), bead styles B1 (simple dots) and B3 (wood misbaha).
 * The views are views/tools/tasbih.js; Provisions count finished sets through setsDone (points.js); the cloud merge
 * joins two phones' counts with mergeTb (store.mergeCore). The widgets and the notification "+1" (src/tasbih-widget.js,
 * native ports of its model) count the same way, through a queue the app merges with addCount.
 *
 * Pure: no DOM, no storage, no clock (callers pass `now`). Functions that count change S in place, like the store's
 * setters; the caller saves (store.save / commit).
 *
 * ---------------------------------------------------------------------------------------------------------------
 * WHAT IS COUNTED
 *   A tasbīh ("def") is a list of steps said in order. Each step is one dhikr (a "unit"), said `target` times a round
 *   for `rounds` rounds (presets: one round). One pass through every step is a "set".
 *     fatimah  Tasbīh Fātimah      fatimah.subhan 33 → fatimah.hamd 33 → fatimah.takbir 34
 *     three    The three tasbīhāt  three.kalimah 100 → three.durud 100 → three.istighfar 100
 *     tahlil   Lā ilāha illallāh   tahlil 100
 *     c-<id>   a custom tasbīh     one step; target any whole number 1–100,000 (quick picks TARGETS 33 | 100 | 500 |
 *                                  1000) or null (a free count, no end); rounds
 *   HOW MANY (settings.tasbih.amounts, 31 Dec 2026): each step of the three tasbīhāt and Lā ilāha illallāh can be said
 *   a chosen number of times instead of 100 (Durūd 300, Istighfār 70, Lā ilāha illallāh 1,000), step by step.
 *   PRESETS stays the defaults; presetDefs / defOf / allDefs hand out the presets with the chosen amounts applied,
 *   so the counter, the list, shape(), the widgets (their snapshot carries each step's target), goals and Provisions
 *   all follow. Tasbīh Fātimah is fixed (fixed: true) at 33 · 33 · 34: its number is the hadīth's, so no amount is
 *   offered for it and any stored one is dropped. Changing an amount keeps the counts (where the counter stands is
 *   worked out from them) and re-counts today only: each day keeps the amounts it was said at (day.tba, below), so a
 *   past day's Provisions never change with a later amount (owner, 1 Jan 2027: "if it changes something, then let's
 *   not change it"). The same for a custom tasbīh's changed target or rounds.
 *   The Arabic, transliteration and translation are not here: src/tools/data/tasbih.js, by unit.
 *
 * WHERE THE COUNTS LIVE (the day log, so they sync with it and stay small)
 *   S.days[key].tb  = { "<unit>": n }   that day's count of each unit: small integers, only units counted that day.
 *                                       A unit undone back to 0 stays, as 0, so a merge can't bring its count back.
 *   S.days[key].tbu = ms                when tb last changed: tb's own clock for the merge (day.u moves too, so an
 *                                       older app version, which merges whole days by u, still takes the new counts).
 *   S.days[key].tbs = { "<unit>": [ms, n] }   each unit's own stamp, with the count it stamped (1 Jan 2027; addCount
 *                                       writes it for every unit of the day, with tbu for one that has none yet). A
 *                                       count changed since by an older version (which doesn't stamp units) no longer
 *                                       matches it, so that unit goes by tbu, as before.
 *   S.days[key].tba = { "<unit>": n | [n, rounds] }   the amounts in effect that day (1 Jan 2027), for the units in
 *                                       tb only: a preset step only when not its default (Durūd 300), a custom tasbīh
 *                                       always (n its target, [n, rounds] with rounds over 1, 0 a free count). Written
 *                                       with every count (addCount, from the settings of the moment) and when an
 *                                       amount changes while that day is today (stampAmounts). {} = every preset at
 *                                       its default. A day from before tba (no field) goes by the current settings.
 *                                       amountsOn / defsOn: a PAST day (before today's tasbīh day) by its tba; today
 *                                       and later by the settings.
 *   Counts add up over the day: a second Tasbīh Fātimah takes fatimah.subhan to 66, and so on. Where the counter is
 *   (which step, how far) is worked out from the counts alone (positionOf), so the counter, the list, a widget and
 *   another phone all agree without a stored position. The only stored place is settings.tasbih.last.
 *
 * THE DAY A COUNT BELONGS TO: dayKey(S, now). The calendar day, except that before Fajr it is the day before: the
 *   rule of the night readings (reading.itemDayKey). The tasbīh after a late ʿIshāʾ stays with that evening, and a
 *   counter in use at midnight doesn't drop back to 0 half way through a round.
 *
 * MERGE (mergeTb, called by store.mergeDay for each day): each unit has its own stamp (tbs). Of two copies of a day's
 *   tb, the later stamp wins for each unit both have (one copy without a stamp for it, counts from before tbs: the copy
 *   with the later tbu, as before); a unit only one copy has is kept (counting on two phones offline: neither phone's
 *   dhikr is lost); with equal stamps the higher count. So Tasbīh Fātimah on one phone and Durūd on the other, the same
 *   day, both stay. Not "max per unit" always: Undo lowers a count, and the cloud still holds the count from before
 *   the Undo, which max would put back.
 *   Two phones counting the same unit offline on the same day: the later phone's count of that unit wins (counts
 *   can't be summed without a count per phone, which isn't worth its size). tba goes whole with the later tbu (an
 *   amount stamp bumps tbu too); with equal stamps the two are joined, the higher number per unit (symmetric). A copy
 *   without tba (an older version) beside one with it: the later tbu's, as for the counts.
 *
 * SETTINGS: S.settings.tasbih (synced with the other settings, whole, from the side saved last: store.mergeCore;
 *   settingsOf fills the defaults; setSettings keeps fields it doesn't know, so a newer version's survive this one)
 *   { custom: [{ id, name, ar?, target, rounds, goal?, del? }],  // del: deleted, kept (no text) so history still counts
 *     style: "dots" | "wood", night: bool, vibrate: "every" | "round" | "off", sound: bool, keepAwake: bool,
 *     amounts: { "<unit>": n },                                // how many: only AMOUNT_UNITS, only if not the default
 *     hideName: bool,                                          // widgets / notifications show "Tasbīh 21/33"
 *     notify: bool,                                            // Android: count from an ongoing notification
 *     volume: bool,                                            // count with the volume buttons while the counter is
 *                                                              // open (on unless switched off; the app only)
 *     remind: "HH:MM" | null,                                  // a daily "Tasbīh" reminder (src/notify.js, ids 8000+)
 *     last: { id, step } | null }                              // the counter last used; step: a step chosen by hand
 *
 * PROVISIONS (setsDone; owner agreed 31 Dec 2026 and approved it on 1 Jan 2027, with no minimum amount: a step set to
 *   any number, even 1, counts once said that many times):
 *   a finished set is one good deed, inside the good deeds' daily cap (points.js, deeds cap 10): Tasbīh Fātimah = 1;
 *   each of the three tasbīhāt = 1 each, once said its chosen number of times (100 unless changed: Durūd at 300 counts
 *   at 300, Istighfār at 70 at 70); Lā ilāha illallāh = 1 at its chosen number (100 unless changed); a custom tasbīh
 *   = 1 once target × rounds is reached (a free count never counts). Partial counts don't count; the same set twice a
 *   day counts once. A past day counts at its own amounts (day.tba).
 *   Counts on excused days too (dhikr). The after-salāh tasbīh stays in After salāh and is not counted here.
 * ---------------------------------------------------------------------------------------------------------------
 */
import { timesFor } from "./times.js";
import { dkey, addDays } from "./util.js";
import { pickEntry } from "./goals-data.js";

/** The presets, in list order. counts: "set" (the whole set is one good deed) or "step" (each step is one). */
export const PRESETS = [
  { id: "fatimah", name: "Tasbīh Fātimah", counts: "set", fixed: true, steps: [
    { unit: "fatimah.subhan", name: "Subhānallāh", target: 33, rounds: 1 },
    { unit: "fatimah.hamd", name: "Alhamdulillāh", target: 33, rounds: 1 },
    { unit: "fatimah.takbir", name: "Allāhu akbar", target: 34, rounds: 1 },
  ] },
  { id: "three", name: "The three tasbīhāt", counts: "step", steps: [
    { unit: "three.kalimah", name: "Third kalimah", target: 100, rounds: 1 },
    { unit: "three.durud", name: "Durūd", target: 100, rounds: 1 },
    { unit: "three.istighfar", name: "Istighfār", target: 100, rounds: 1 },
  ] },
  { id: "tahlil", name: "Lā ilāha illallāh", counts: "set", steps: [
    { unit: "tahlil", name: "Lā ilāha illallāh", target: 100, rounds: 1 },
  ] },
];
export const PRESET_IDS = PRESETS.map(p => p.id);
/** Every preset unit key. */
export const PRESET_UNITS = PRESETS.flatMap(p => p.steps.map(s => s.unit));
/** The quick picks for a custom tasbīh's target (null: no target, a free count); any whole number 1–MAX_AMOUNT too. */
export const TARGETS = [33, 100, 500, 1000, null];
export const MAX_ROUNDS = 99, MAX_CUSTOM = 30, NAME_MAX = 60, AR_MAX = 400, MAX_AMOUNT = 100000;
/** The preset steps whose number can be chosen (settings.tasbih.amounts): all but Tasbīh Fātimah's. */
export const AMOUNT_UNITS = PRESETS.filter(p => !p.fixed).flatMap(p => p.steps.map(s => s.unit));
/** The quick picks on the How many sheet. */
export const AMOUNT_PICKS = [33, 100, 300, 500, 1000];
/** A preset step's own number (100; Tasbīh Fātimah's 33 / 34), or null for an unknown unit. */
export const defaultAmount = unit => PRESETS.flatMap(p => p.steps).find(s => s.unit === unit)?.target ?? null;
/** A whole number 1–MAX_AMOUNT, or null (anything else: a fraction, 0, a string, too big). */
export const cleanAmount = v => (Number.isInteger(v) && v >= 1 && v <= MAX_AMOUNT ? v : null);
/** The generic name widgets and notifications use when settings.tasbih.hideName is on. */
export const GENERIC_NAME = "Tasbīh";

/* ---------- settings ---------- */
export const DEFAULT_SETTINGS = Object.freeze({ custom: [], amounts: Object.freeze({}), style: "dots", night: false, vibrate: "every", sound: false, keepAwake: true, hideName: false, notify: false, volume: true, remind: null, last: null });
/** A reminder time "HH:MM" (24 h), else null. */
export const cleanTime = v => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);
const STYLES = ["dots", "wood"], VIBRATE = ["every", "round", "off"];
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const isId = v => typeof v === "string" && /^[a-z0-9]{1,16}$/.test(v);

function cleanCustom(c) {
  if (!isObj(c) || !isId(c.id)) return null;
  const target = cleanAmount(c.target); // any whole number 1–MAX_AMOUNT (the old quick picks too); else a free count
  const out = { id: c.id, name: String(c.name || "").trim().slice(0, NAME_MAX) || GENERIC_NAME, target, rounds: target ? Math.min(MAX_ROUNDS, Math.max(1, Math.floor(c.rounds) || 1)) : 1 };
  if (typeof c.ar === "string" && c.ar.trim()) out.ar = c.ar.trim().slice(0, AR_MAX);
  if (c.goal) out.goal = true;
  if (c.del) { out.del = 1; delete out.ar; }
  return out;
}
/** settings.tasbih with every default filled in and anything malformed dropped (a copy; S is not changed). */
export function settingsOf(S) {
  const r = isObj(S?.settings?.tasbih) ? S.settings.tasbih : {};
  const seen = new Set();
  const custom = (Array.isArray(r.custom) ? r.custom : []).map(cleanCustom).filter(c => c && !seen.has(c.id) && seen.add(c.id));
  const last = isObj(r.last) && typeof r.last.id === "string" ? { id: r.last.id, step: Number.isInteger(r.last.step) && r.last.step >= 0 ? r.last.step : null } : null;
  const amounts = {};
  if (isObj(r.amounts)) for (const u of AMOUNT_UNITS) { const n = cleanAmount(r.amounts[u]); if (n && n !== defaultAmount(u)) amounts[u] = n; }
  return {
    custom,
    amounts,
    style: STYLES.includes(r.style) ? r.style : DEFAULT_SETTINGS.style,
    night: r.night === true,
    vibrate: VIBRATE.includes(r.vibrate) ? r.vibrate : DEFAULT_SETTINGS.vibrate,
    sound: r.sound === true,
    keepAwake: r.keepAwake !== false,
    hideName: r.hideName === true,
    notify: r.notify === true,
    volume: r.volume !== false,
    remind: cleanTime(r.remind),
    last,
  };
}
const KNOWN = ["custom", "amounts", "style", "night", "vibrate", "sound", "keepAwake", "hideName", "notify", "volume", "remind", "last"];
/**
 * Change settings.tasbih (merged into the current, cleaned). Fields this version doesn't know are kept as they are, so
 * a setting added by a newer version (on another phone, synced here) isn't lost when this one changes another. Caller
 * saves.
 */
export function setSettings(S, patch) {
  S.settings ||= {};
  const raw = isObj(S.settings.tasbih) ? S.settings.tasbih : {}, extra = {};
  for (const k of Object.keys(raw)) if (!KNOWN.includes(k)) extra[k] = raw[k];
  const clean = settingsOf({ settings: { tasbih: { ...settingsOf(S), ...patch } } });
  S.settings.tasbih = { ...extra, ...clean };
  return clean;
}
/** How many times a preset step is said: the chosen number, else its own (100; Tasbīh Fātimah's stay 33 / 34). */
export const amountOf = (S, unit) => settingsOf(S).amounts[unit] ?? defaultAmount(unit);
/**
 * Choose how many times a preset step (AMOUNT_UNITS) is said; n null (or the default) goes back to the default.
 * Today's counts stay. opts.key: today's tasbīh day, whose stored amounts (day.tba) follow the change; past days keep
 * theirs. Returns the number now in force, or null for a unit that can't be changed. Caller saves.
 */
export function setAmount(S, unit, n, { key = null, now = Date.now() } = {}) {
  if (!AMOUNT_UNITS.includes(unit)) return null;
  const amounts = { ...settingsOf(S).amounts }, v = cleanAmount(n);
  if (v && v !== defaultAmount(unit)) amounts[unit] = v; else delete amounts[unit];
  keepAmounts(S);
  setSettings(S, { amounts });
  if (key) stampAmounts(S, key, now);
  return amountOf(S, unit);
}

/* ---------- the amounts a day was said at (day.tba, see the header) ---------- */
/** What a day keeps for `unit` under settings `st`: undefined (a preset step at its default, an unknown unit). */
function amountNow(st, unit) {
  if (AMOUNT_UNITS.includes(unit)) return st.amounts[unit];
  const c = unit.startsWith("c-") ? st.custom.find(x => `c-${x.id}` === unit) : null;
  if (!c) return undefined;
  return !c.target ? 0 : c.rounds > 1 ? [c.target, c.rounds] : c.target;
}
/** day.tba for counts `tb` under the current settings (only the units counted; sorted, so copies compare equal). */
function amountsNow(S, tb) {
  const st = settingsOf(S), out = {};
  for (const u of Object.keys(isObj(tb) ? tb : {}).sort()) { const v = amountNow(st, u); if (v !== undefined) out[u] = v; }
  return out;
}
/** One stored amount cleaned: a whole number 1–MAX_AMOUNT, 0 (a free count), [n, rounds 2–MAX_ROUNDS]; else undefined. */
function cleanTbaValue(v) {
  if (v === 0) return 0;
  if (cleanAmount(v)) return v;
  if (Array.isArray(v) && v.length === 2 && cleanAmount(v[0]) && Number.isInteger(v[1]) && v[1] >= 1 && v[1] <= MAX_ROUNDS) return v[1] > 1 ? [v[0], v[1]] : v[0];
  return undefined;
}
/** A day's stored amounts (a cleaned copy), or null when it has none (a day from before tba, or not a day). */
export function tbaOf(day) {
  if (!isObj(day?.tba)) return null;
  const out = {};
  for (const u of Object.keys(day.tba).sort()) { const v = cleanTbaValue(day.tba[u]); if (v !== undefined) out[u] = v; }
  return out;
}
/**
 * Day `key`'s stored amounts set from the current settings (for the units it has counts of; nothing when it has
 * none). Used when an amount or a custom target changes while `key` is today. A change stamps tbu and u, so the
 * merge carries it to the other phone. Returns whether it changed. Caller saves.
 */
export function stampAmounts(S, key, now = Date.now()) {
  const day = S?.days?.[key];
  if (!isObj(day) || !isObj(day.tb)) return false;
  const next = amountsNow(S, day.tb);
  if (isObj(day.tba) && canon(tbaOf(day)) === canon(next)) return false;
  // never back past the stamps they replace (a clock that was ahead, put right), as every merge stamp (store.nextStamp)
  day.tba = next; day.tbu = nextStamp(day.tbu, now); day.u = nextStamp(day.u, now);
  return true;
}
/** store.nextStamp (not imported: the store imports this module): the later of `now` and one past `prev`. */
const nextStamp = (prev, now) => Math.max(Number(now) || 0, (Math.abs(Number(prev)) || 0) + 1);
/**
 * Before an amount or a custom target changes: every day with counts but no stored amounts (from before tba) keeps
 * the amounts of the moment, the ones it has been counted at so far, so the change doesn't re-count it. No stamp:
 * the merge keeps it beside a copy without (equal tbu: joined). Caller saves.
 */
export function keepAmounts(S) {
  for (const day of Object.values(S?.days || {})) if (isObj(day) && isObj(day.tb) && !isObj(day.tba)) day.tba = amountsNow(S, day.tb);
}
/** The amounts and the custom targets as one string (provisions.scoringSig: a change is a scoring change). */
export function amountsSig(S) {
  const st = settingsOf(S);
  return JSON.stringify([Object.entries(st.amounts), st.custom.map(c => [c.id, c.target, c.rounds])]);
}
/** Whether `key` is before today's tasbīh day (dayKey at `now`): a past day, which goes by its own amounts. */
export function isPastDay(S, key, now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  return key < dkey(addDays(d, -1)) || key < dayKey(S, d);
}
/**
 * The amounts day `key` goes by: its stored ones (tbaOf) when it is a past day that has them, else null (the current
 * settings: today, a later day, a day from before tba).
 */
export function amountsOn(S, key, now = new Date()) {
  const a = tbaOf(S?.days?.[key]);
  return a && isPastDay(S, key, now) ? a : null;
}
/** A def with a day's amounts `a` (amountsOn) laid over: a preset's steps at a[unit] or their default, a custom's. */
function withAmounts(def, a) {
  if (!a) return def;
  if (def.custom) {
    const u = def.steps[0].unit;
    if (!(u in a)) return def; // not counted that day: its count is 0 whatever the target
    const v = a[u], t = Array.isArray(v) ? v[0] : v || null, r = Array.isArray(v) ? v[1] : 1;
    return { ...def, free: !t, steps: [{ ...def.steps[0], target: t, rounds: t ? r : 1 }] };
  }
  const base = PRESETS.find(p => p.id === def.id) || def;
  return { ...def, steps: base.steps.map(s => ({ ...s, target: cleanAmount(a[s.unit]) || s.target })) };
}
/**
 * Tasbīh `id` as day `key` counts it: a past day at its own amounts (day.tba), today at the settings' (defOf). For
 * positionOf / setsDone on another day than today. null if unknown.
 */
export function defOn(S, id, key, now = new Date()) {
  const def = defOf(S, id);
  return def && withAmounts(def, amountsOn(S, key, now));
}

/* ---------- the tasbīhāt ---------- */
/** A custom tasbīh as a def (one step). */
export function customDef(c) {
  const id = `c-${c.id}`;
  return { id, name: c.name, ar: c.ar || null, custom: true, free: !c.target, goal: !!c.goal, del: !!c.del, counts: "set",
    steps: [{ unit: id, name: c.name, target: c.target || null, rounds: c.target ? c.rounds : 1 }] };
}
/** The custom tasbīhāt still in use (not deleted), as defs. */
export const customDefs = S => settingsOf(S).custom.filter(c => !c.del).map(customDef);
/** The presets with the person's chosen amounts applied (copies where changed; PRESETS itself stays the defaults). */
export function presetDefs(S) {
  const a = settingsOf(S).amounts;
  return PRESETS.map(p => (p.steps.some(s => a[s.unit]) ? { ...p, steps: p.steps.map(s => (a[s.unit] ? { ...s, target: a[s.unit] } : s)) } : p));
}
/** Every tasbīh the list shows: the presets (at their chosen amounts), then the person's own. */
export const allDefs = S => [...presetDefs(S), ...customDefs(S)];
/** A tasbīh by id ("fatimah", "c-k3f9"), deleted customs included (history); null if unknown. */
export function defOf(S, id) {
  const p = presetDefs(S).find(x => x.id === id);
  if (p) return p;
  if (typeof id !== "string" || !id.startsWith("c-")) return null;
  const c = settingsOf(S).custom.find(x => `c-${x.id}` === id);
  return c ? customDef(c) : null;
}
/** "33 · 33 · 34", "100 · 100 · 100", "1,000 × 3", "No target". */
export function shape(def) {
  if (def.free) return null;
  if (def.steps.length > 1) return def.steps.map(s => fmt(s.target)).join(" · ");
  const s = def.steps[0];
  return s.rounds > 1 ? `${fmt(s.target)} × ${s.rounds}` : fmt(s.target);
}
export const fmt = n => (n == null ? "" : Number(n).toLocaleString("en-US"));

/* ---------- the day ---------- */
/** The day a count at `now` belongs to, given that day's Fajr (Date): before Fajr, the day before. */
export function dayKeyAt(now, fajr) {
  return fajr && now < fajr ? dkey(addDays(now, -1)) : dkey(now);
}
/** The day a count at `now` belongs to (see the header): before Fajr it is the day before. */
export function dayKey(S, now = new Date()) {
  let fajr = null;
  try { fajr = timesFor(now, S?.settings || {}).Fajr; } catch { /* no times: the calendar day */ }
  return dayKeyAt(now, fajr);
}

/* ---------- counts ---------- */
const canon = tb => JSON.stringify(Object.keys(tb || {}).sort().map(k => [k, tb[k]]));
const cleanCount = v => (Number.isFinite(v) && v > 0 ? Math.min(1e7, Math.floor(v)) : 0);
/** A day's counts { unit: n } (a cleaned copy; {} when none). */
export function countsFor(S, key) {
  const tb = S?.days?.[key]?.tb, out = {};
  if (isObj(tb)) for (const [u, v] of Object.entries(tb)) if (typeof u === "string" && Number.isFinite(v)) out[u] = cleanCount(v);
  return out;
}
/**
 * Add `delta` (+1 a tap, −1 an Undo) to a unit's count for day `key`. Never below 0; an Undo of a unit with no count
 * changes nothing (and creates no day record). Stamps tbu and u, and keeps the unit's amount of the moment in tba
 * (a day without tba gets every counted unit's). Returns the new count. Caller saves.
 */
export function addCount(S, unit, delta, key, now = Date.now()) {
  if (typeof unit !== "string" || !unit || !Number.isFinite(delta) || !delta) return countsFor(S, key)[unit] || 0;
  S.days ||= {};
  const had = countsFor(S, key)[unit];
  if (delta < 0 && !had) return 0;
  const day = (S.days[key] ||= { prayers: {}, amal: {}, note: "" });
  const n = Math.max(0, (had || 0) + Math.trunc(delta));
  // each unit's own stamp (day.tbs, the merge): the day's other units keep theirs (with tbu when they have none yet)
  const prev = isObj(day.tb) ? day.tb : {}, tbu = Number(day.tbu) || 0, tbs = {};
  for (const u of Object.keys(prev)) {
    if (u === unit) continue;
    const s = unitStamp(day, u) ?? tbu;
    if (s > 0) tbs[u] = [s, cleanCount(prev[u])];
  }
  // stamps never go back: after a clock that was ahead is put right, the new count is still the later one (merge)
  tbs[unit] = [laterStamp(unitStamp(day, unit) ?? (unit in prev ? tbu : 0), now), n];
  day.tb = { ...prev, [unit]: n };
  day.tbs = tbs;
  if (isObj(day.tba)) {
    const a = tbaOf(day), v = amountNow(settingsOf(S), unit);
    if (v === undefined) delete a[unit]; else a[unit] = v;
    day.tba = a;
  } else day.tba = amountsNow(S, day.tb);
  day.tbu = Math.max(laterStamp(day.tbu, now), tbs[unit][0]);
  day.u = laterStamp(day.u, now);
  return n;
}
/** `now`, or one past `prev` when prev is later (the clock was ahead when prev was written). */
const laterStamp = (prev, now) => (Number(prev) > now ? Number(prev) + 1 : now);

/**
 * Where a tasbīh stands, from the day's counts:
 * { sets (whole sets finished today), step (index now), n (count in this step), total (this step's target × rounds),
 *   target (a round), round (rounds finished in this step), rounds, inRound (count in this round), stepsDone
 *   (steps finished in the set under way), free }.
 * prefer: a step chosen by hand (the three tasbīhāt can be said in any order); used while it isn't finished.
 */
export function positionOf(def, counts = {}, prefer = null) {
  const c = def.steps.map(s => cleanCount(counts[s.unit]));
  if (def.free) return { sets: 0, step: 0, n: c[0], total: null, target: null, round: 0, rounds: 1, inRound: c[0], stepsDone: 0, free: true };
  const T = def.steps.map(s => s.target * s.rounds);
  const sets = Math.min(...c.map((x, i) => Math.floor(x / T[i])));
  const open = i => c[i] < (sets + 1) * T[i];
  let step = Number.isInteger(prefer) && prefer >= 0 && prefer < c.length && open(prefer) ? prefer : c.findIndex((x, i) => open(i));
  if (step < 0) step = 0;
  const s = def.steps[step], n = c[step] - sets * T[step];
  return { sets, step, n, total: T[step], target: s.target, round: Math.floor(n / s.target), rounds: s.rounds, inRound: n % s.target,
    stepsDone: c.filter((x, i) => !open(i)).length, free: false };
}
/** How far the set under way is, 0..1 (for the list's little ring); 1 once a set is finished today. */
export function fraction(def, counts) {
  if (def.free) return 0;
  const p = positionOf(def, counts);
  if (p.sets > 0) return 1;
  let said = 0, all = 0;
  def.steps.forEach(s => { const t = s.target * s.rounds; all += t; said += Math.min(cleanCount(counts[s.unit]), t); });
  return all ? said / all : 0;
}

/**
 * One tap on tasbīh `id` (the counter's pad; later a widget or the notification's "+1"): adds 1 to the unit of the
 * step under way. opts: { key (default dayKey), now (ms), prefer (a step chosen by hand) }.
 * Returns { unit, count, before, after, event } or null (unknown tasbīh). event:
 *   "tick" an ordinary bead · "round" a round of a step finished · "step" a step finished (the next one starts) ·
 *   "set" the whole set finished.
 */
export function tap(S, id, { key, now = Date.now(), prefer = null } = {}) {
  const def = defOf(S, id); if (!def) return null;
  key ||= dayKey(S, new Date(now));
  const before = positionOf(def, countsFor(S, key), prefer);
  const unit = def.steps[before.step].unit;
  const count = addCount(S, unit, 1, key, now);
  const after = positionOf(def, countsFor(S, key), prefer);
  let event = "tick";
  if (!def.free) {
    if (after.sets > before.sets) event = "set";
    else if (before.n + 1 >= before.total) event = "step";
    else if ((before.inRound + 1) % before.target === 0) event = "round";
  }
  return { unit, count, before, after, event };
}
/**
 * Undo the last bead of tasbīh `id`: −1 on `unit` when given (the unit last tapped, if the caller knows it), else on
 * the step under way, else the step before it (a step just finished). Returns { unit, from, to } or null.
 */
export function undo(S, id, { key, now = Date.now(), prefer = null, unit = null } = {}) {
  const def = defOf(S, id); if (!def) return null;
  key ||= dayKey(S, new Date(now));
  const counts = countsFor(S, key);
  if (!unit || !def.steps.some(s => s.unit === unit) || !counts[unit]) {
    const p = positionOf(def, counts, prefer), k = def.steps.length;
    unit = null;
    for (let back = 0; back <= k && !unit; back++) {
      const i = (p.step - back + k * 2) % k, u = def.steps[i].unit;
      if (back === 0 ? p.n > 0 : counts[u] > 0) unit = u;
    }
    if (!unit) return null;
  }
  const from = counts[unit] || 0;
  const to = addCount(S, unit, -1, key, now);
  return { unit, from, to };
}

/* ---------- counted on one's own (no tapping) ---------- */
/*
 * COUNTED ON YOUR OWN (1 Jan 2027, owner's request): a tasbīh said on a misbaha or the fingers can be put in without
 * a tap per bead. Three ways, all through addCount (so Provisions, goals, widgets, sync and the before-Fajr day rule
 * follow as for taps): markDone fills one step of the set under way to its number (target × rounds), markDone with
 * all fills every step (the whole set), addTo adds a typed number to one step (partial counts, a free count). Neither
 * ever lowers a count. Each returns the changes [{ unit, from, to }], which restoreCounts puts back exactly (Undo).
 */
const stepIndex = (def, pos, step) => (Number.isInteger(step) && step >= 0 && step < def.steps.length ? step : pos.step);
function applyTo(S, def, key, now, want, before) {
  const counts = countsFor(S, key), changes = [];
  for (const [unit, to] of want) {
    const from = counts[unit] || 0;
    if (to > from) { addCount(S, unit, to - from, key, now); changes.push({ unit, from, to }); }
  }
  if (!changes.length) return null;
  const after = positionOf(def, countsFor(S, key));
  return { changes, before, after, set: after.sets > before.sets };
}
/**
 * Mark tasbīh `id` done without tapping. opts: { key, now, step (the step to fill; default the one under way, or
 * settings' hand-chosen step via prefer), prefer, all (every step: the whole set) }. Each step is brought up to the end
 * of the set under way ((sets + 1) × its number), never lowered. A free count has no end: null. Returns
 * { changes, before, after, set (a whole set was finished) } or null when nothing changed. Caller saves.
 */
export function markDone(S, id, { key, now = Date.now(), step = null, prefer = null, all = false } = {}) {
  const def = defOf(S, id); if (!def || def.free) return null;
  key ||= dayKey(S, new Date(now));
  const counts = countsFor(S, key), before = positionOf(def, counts, prefer);
  const end = s => (before.sets + 1) * s.target * s.rounds;
  const steps = all ? def.steps : [def.steps[stepIndex(def, before, step)]];
  return applyTo(S, def, key, now, steps.map(s => [s.unit, Math.max(counts[s.unit] || 0, end(s))]), before);
}
/**
 * Add `n` (a whole number 1–MAX_AMOUNT, as typed) to one step of tasbīh `id`: opts.step, else the step under way. Works
 * for a free count too. Returns as markDone, or null (a bad number, an unknown tasbīh). Caller saves.
 */
export function addTo(S, id, n, { key, now = Date.now(), step = null, prefer = null } = {}) {
  const def = defOf(S, id), v = cleanAmount(n); if (!def || !v) return null;
  key ||= dayKey(S, new Date(now));
  const counts = countsFor(S, key), before = positionOf(def, counts, prefer), s = def.steps[stepIndex(def, before, step)];
  return applyTo(S, def, key, now, [[s.unit, (counts[s.unit] || 0) + v]], before);
}
/** Undo of markDone / addTo: every changed unit back to the count it had (`from`), by addCount. Caller saves. */
export function restoreCounts(S, changes, { key, now = Date.now() } = {}) {
  key ||= dayKey(S, new Date(now));
  for (const { unit, from } of changes || []) {
    const cur = countsFor(S, key)[unit] || 0;
    if (cur !== from) addCount(S, unit, from - cur, key, now);
  }
}

/* ---------- Provisions ---------- */
/**
 * The finished sets that count as good deeds on day `key` (see the header), each at most once: "fatimah",
 * "three.kalimah", "three.durud", "three.istighfar", "tahlil", "c-<id>". Deleted custom tasbīhāt still count on the
 * days they were said. A past day counts at its own amounts (day.tba: amountsOn), today at the settings'. `now`: for
 * which day is today (default the clock). Pure otherwise.
 */
export function setsDone(S, key, now = new Date()) {
  const c = countsFor(S, key), out = [];
  if (!Object.keys(c).length) return out;
  const a = amountsOn(S, key, now);
  for (const p of presetDefs(S).map(d => withAmounts(d, a))) { // at the chosen amounts (that day's)
    const done = s => (c[s.unit] || 0) >= s.target * s.rounds;
    if (p.counts === "step") { for (const s of p.steps) if (done(s)) out.push(s.unit); }
    else if (p.steps.every(done)) out.push(p.id);
  }
  for (const cu of settingsOf(S).custom) {
    const s = withAmounts(customDef(cu), a).steps[0];
    if (!s.target) continue;
    if ((c[s.unit] || 0) >= s.target * s.rounds) out.push(s.unit);
  }
  return out;
}

/** The name of a setsDone id: "Tasbīh Fātimah", "Durūd" (a step of the three tasbīhāt), a custom tasbīh's name. */
export function doneName(S, id) {
  const p = PRESETS.find(x => x.id === id);
  if (p) return p.name;
  const st = PRESETS.flatMap(x => x.steps).find(s => s.unit === id);
  if (st) return st.name;
  return defOf(S, id)?.name || GENERIC_NAME;
}

/* ---------- merge ---------- */
/** A stored amount's size, to pick the higher of two (n, or n × rounds; a free count 0). */
const tbaSize = v => (Array.isArray(v) ? v[0] * v[1] : v);
/** Two days' stored amounts with equal stamps: every unit of both, the higher amount where both have one (symmetric). */
function joinTba(x, y) {
  if (!x || !y) return x || y || null;
  const out = {};
  for (const u of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) {
    if (!(u in x) || !(u in y)) { out[u] = u in x ? x[u] : y[u]; continue; }
    const sx = tbaSize(x[u]), sy = tbaSize(y[u]);
    out[u] = sx !== sy ? (sx > sy ? x[u] : y[u]) : JSON.stringify(x[u]) >= JSON.stringify(y[u]) ? x[u] : y[u];
  }
  return out;
}
/**
 * Two copies of a day's counts joined (see the header): { tb, tbu, tbs?, tba? }, or null when neither copy has any.
 * Symmetric: mergeTb(a, b) and mergeTb(b, a) give the same, so two phones merging the same copies agree. Each unit by
 * its own stamp (unitStamp) when both copies have one, else by tbu as before; tbs only when a copy has some (then for
 * every unit: the winner's stamp, or its copy's tbu). tba (the day's amounts) is the later tbu's copy (with equal
 * stamps both joined); left out when that copy has none.
 */
export function mergeTb(a, b) {
  const ta = isObj(a?.tb) ? a.tb : null, tb = isObj(b?.tb) ? b.tb : null;
  if (!ta && !tb) return null;
  const ua = Number(a?.tbu) || 0, ub = Number(b?.tbu) || 0, out = {}, st = {};
  const stamped = (ta && isObj(a.tbs)) || (tb && isObj(b.tbs));
  for (const u of [...new Set([...Object.keys(ta || {}), ...Object.keys(tb || {})])].sort()) {
    const x = ta && u in ta ? cleanCount(ta[u]) : null, y = tb && u in tb ? cleanCount(tb[u]) : null;
    const [v, s] = pickEntry(x, y, x == null ? null : unitStamp(a, u), y == null ? null : unitStamp(b, u), ua, ub);
    out[u] = v;
    if (stamped && s > 0) st[u] = [s, v];
  }
  // a copy with no counts has no say in the amounts either
  const xa = ta ? tbaOf(a) : null, xb = tb ? tbaOf(b) : null;
  const tba = !ta ? xb : !tb ? xa : ua > ub ? xa : ub > ua ? xb : joinTba(xa, xb);
  const m = { tb: out, tbu: Math.max(ua, ub) };
  if (stamped) m.tbs = st;
  if (tba) m.tba = tba;
  return m;
}
/**
 * A unit's own stamp on day `d` (ms), or null: none, or the count it stamped isn't the count there now (an older app
 * version, which doesn't stamp units, changed it since: it goes by tbu then, as before).
 */
export function unitStamp(d, u) {
  const s = isObj(d?.tbs) ? d.tbs[u] : undefined;
  return Array.isArray(s) && Number.isFinite(s[0]) && s[0] > 0 && isObj(d.tb) && u in d.tb && cleanCount(d.tb[u]) === s[1] ? s[0] : null;
}

/* ---------- custom tasbīhāt ---------- */
const newId = () => (Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6)).replace(/[^a-z0-9]/g, "");
/** Add a custom tasbīh; returns its def id ("c-…"), or null when the list is full. Caller saves. */
export function addCustom(S, { name, ar, target, rounds, goal } = {}, id = newId()) {
  const st = settingsOf(S);
  if (st.custom.filter(c => !c.del).length >= MAX_CUSTOM) return null;
  const c = cleanCustom({ id, name, ar, target, rounds, goal });
  if (!c || st.custom.some(x => x.id === c.id)) return null;
  setSettings(S, { custom: [...st.custom, c] });
  return `c-${c.id}`;
}
/**
 * Change a custom tasbīh (by def id). A changed target or rounds re-counts today only (opts.key: today's tasbīh day,
 * whose stored amounts follow, as setAmount); past days keep the amounts they were said at (day.tba).
 */
export function updateCustom(S, defId, patch, { key = null, now = Date.now() } = {}) {
  const st = settingsOf(S);
  const custom = st.custom.map(c => (`c-${c.id}` === defId && !c.del ? cleanCustom({ ...c, ...patch, id: c.id }) : c));
  keepAmounts(S);
  setSettings(S, { custom });
  if (key) stampAmounts(S, key, now);
  return custom.some(c => `c-${c.id}` === defId);
}
/** Delete a custom tasbīh: hidden everywhere, kept (name, target, rounds) so the days it was said still count. */
export function deleteCustom(S, defId) {
  const st = settingsOf(S);
  const last = st.last?.id === defId ? null : st.last;
  setSettings(S, { custom: st.custom.map(c => (`c-${c.id}` === defId ? cleanCustom({ ...c, del: 1 }) : c)), last });
}

/* ---------- the place, and what a widget shows ---------- */
/** The tasbīh to carry on with: settings.tasbih.last if it still exists, else Tasbīh Fātimah. */
export function lastOf(S) {
  const l = settingsOf(S).last, def = l && defOf(S, l.id);
  return def && !def.del ? { id: def.id, step: l.step } : { id: "fatimah", step: null, none: !l };
}
/** Remember the counter in use (and a step chosen by hand, or null). Caller saves. */
export const setLast = (S, id, step = null) => setSettings(S, { last: { id, step: Number.isInteger(step) ? step : null } });

/**
 * What a widget or the notification shows for the counter in use (the place in settings.tasbih.last):
 * { id, key, name, dhikr, step, steps, count, target, round, rounds, n, total, sets, free, hidden }.
 * count / target: this round ("21" of "33"; target null for a free count). With settings.tasbih.hideName on, name
 * is GENERIC_NAME and dhikr is null, so nothing outside the app says which dhikr it is.
 */
export function snapshot(S, now = new Date(), { key } = {}) {
  const st = settingsOf(S), l = lastOf(S), def = defOf(S, l.id);
  key ||= dayKey(S, now);
  const p = positionOf(def, countsFor(S, key), l.step);
  const hidden = st.hideName;
  return { id: def.id, key, name: hidden ? GENERIC_NAME : def.name, dhikr: hidden ? null : def.steps[p.step].name,
    step: p.step, steps: def.steps.length, count: p.inRound, target: p.target, round: p.round, rounds: p.rounds,
    n: p.n, total: p.total, sets: p.sets, free: !!def.free, hidden };
}

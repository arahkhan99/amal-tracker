/*
 * Tasbīh counter views (31 Dec 2026), built to the owner's chosen mockups (design-review/mockups2/redesign/
 * tasbih-layouts and tasbih-beads):
 * - E1: the Tasbīh chip in Adhkār (next to Morning · Evening): presets, your own, "+ Custom tasbīh", today's progress
 *   (tasbihListView, drawn by adhkar.js when T.set is "tasbih"); E2: the carry-on card at the top of Read → Adhkār and
 *   of that list (tasbihCard), with the Change sheet that keeps your place.
 * - L1: the counter (screen "tasbih"): the dhikr on top, step dots, the bead ring round a big number, the lower part one
 *   big tap pad, a separate Undo; L4 Night (the moon in the top bar): very dim, number, name and a hairline.
 * - B1 / B3 bead styles (simple dots, the default; wood misbaha), chosen in the counter's settings.
 * - States: end of a round (two firm pulses), set done ("Counts in today's good deeds", Again / Done, "Make it a daily
 *   goal"), 100-bead rings for 100-count steps, pocket lock (press and hold to unlock), the undo toast after a double tap.
 * - Counted on your own (1 Jan 2027): "Counted on your own?" under the tap pad (Mark <step> done · Mark all done · Add a
 *   number), and "✓ Done" / "+ Add" at the end of each list row; all through the model's markDone / addTo, with Undo.
 * - 1 Jan 2027: Count with volume buttons (the app: ZadVolume plugin, on by default, works with the pocket lock), a
 *   daily reminder (the counter's settings → Daily reminder, a time; src/notify.js), Keep screen on through the
 *   keep-awake plugin; an amount changed re-counts today only (the view passes today's key: day.tba in src/tasbih.js).
 * The model, the counts and their day are src/tasbih.js; the texts src/tools/data/tasbih.js (never typed here).
 * Everything follows Settings → Features: with the Adhkār tool hidden, nothing here shows (tools/index.js TOOL_OF).
 */
import "../../css/tasbih.css";
import { A, S, NOW, esc, I, T, open, redraw, persist, openSheet, closeSheet, toast, COMMON, readerHead } from "./core.js";
import { commit } from "../../app.js";
import { toolVisible } from "../../features.js";
import { tick as hTick, twice as hTwice } from "../../haptics.js";
import { cleanTime, PRESETS, TARGETS, MAX_ROUNDS, AMOUNT_UNITS, AMOUNT_PICKS, defaultAmount, cleanAmount, amountOf, setAmount, presetDefs, customDefs, defOf, settingsOf, setSettings, dayKey, countsFor, positionOf, fraction, tap, undo, markDone, addTo, restoreCounts, setsDone, shape, fmt, lastOf, setLast, addCustom, updateCustom, deleteCustom } from "../../tasbih.js";
import { textOf } from "../../tools/data/tasbih.js";
import { goalsOn } from "../../goals.js";
import { goalFor, openSetGoal } from "../goals.js";
import { TT } from "./strings-tools.js";
import { Capacitor } from "@capacitor/core";
import { isNative, requestNotifications } from "../../platform.js";
import { markCounting } from "../../tasbih-widget.js";
import { SETTINGS_X } from "../../strings.js";
import { fmt12 } from "../../util.js";
import { edgeStart } from "../../gestures.js";

const W = TT.tb;

/* ---------- icons ---------- */
const ic = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  lock: ic('<rect x="5" y="10.5" width="14" height="10" rx="2.6"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
  undo: ic('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  x: ic('<path d="M6 6l12 12M18 6L6 18"/>', 2),
  down: ic('<path d="M6 9.5l6 6 6-6"/>', 2.2),
  plus: ic('<path d="M12 5v14M5 12h14"/>', 2),
  leaf: ic('<path d="M5 19c0-8 5-13 14-14 0 9-5 14-13 14z"/><path d="M5 19l7-7"/>'),
  again: ic('<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>'),
  // the tasbīh chip: eight beads round a circle
  beads: ic(Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4 - Math.PI / 2; return `<circle cx="${(12 + 7.4 * Math.cos(a)).toFixed(2)}" cy="${(12 + 7.4 * Math.sin(a)).toFixed(2)}" r="1.9"/>`; }).join("")),
};
export const TB_ICON = IC.beads;

/* ---------- the bead ring (SVG; geometry after the mockups' tasbih-beads/screens-beads.js) ---------- */
let gid = 0;
const f2 = v => (+v).toFixed(2);
const pt = (cx, cy, R, deg) => [cx + R * Math.cos(deg * Math.PI / 180), cy + R * Math.sin(deg * Math.PI / 180)];
/** Centre angles (deg) for items of the given widths round a circle, the first item centred at the top. */
function lay(units) {
  const tot = units.reduce((a, b) => a + b, 0), k = 360 / tot; let acc = 0;
  return { k, a: units.map(u => { const a = -90 - units[0] / 2 * k + (acc + u / 2) * k; acc += u; return a; }) };
}
const grad = (id, v) => `<radialGradient id="${id}" cx=".36" cy=".3" r=".8"><stop offset="0" style="stop-color:var(--tb-${v}-a)"/><stop offset=".55" style="stop-color:var(--tb-${v}-b)"/><stop offset="1" style="stop-color:var(--tb-${v}-c)"/></radialGradient>`;
/**
 * The ring: n beads, the first `on` counted. style "dots" (B1: counted filled, the rest outlined) or "wood" (B3:
 * wooden beads on a thread, the imām bead and tassel at the top, separators in thirds). cur: ring the next bead;
 * seps: bead indexes a small marker follows (33 and 66 on a 100 ring); pop: the newest bead pops in.
 */
export function ringSvg({ size = 320, n = 33, on = 0, style = "dots", cur = true, seps = [], pop = false } = {}) {
  const c = size / 2, sw = Math.max(1.1, size / 190);
  let g = "", defs = "";
  if (style === "wood") {
    const id = `tbw${++gid}`, R = size * .37, cy = c + size * .03;
    defs = grad(`${id}o`, "wd") + grad(`${id}p`, "wp") + grad(`${id}j`, "jd");
    const t1 = Math.floor(n / 3), t2 = Math.floor(2 * n / 3), units = [1.3], kinds = ["imam"];
    for (let i = 0; i < n; i++) { if (n >= 9 && (i === t1 || i === t2)) { units.push(.62); kinds.push("s"); } units.push(1); kinds.push(i); }
    const { a, k } = lay(units), br = Math.min(size * .05, R * Math.sin(k / 2 * Math.PI / 180) * .9), big = br >= 4; // a few beads (a small target) stay bead-sized
    g = `<circle class="th" cx="${c}" cy="${f2(cy)}" r="${f2(R)}" stroke-width="${f2(sw * .8)}"/>`;
    a.forEach((d, j) => {
      const kind = kinds[j]; if (kind === "imam") return;
      const [x, y] = pt(c, cy, R, d);
      if (kind === "s") { g += `<ellipse cx="${f2(x)}" cy="${f2(y)}" rx="${f2(br * 1.02)}" ry="${f2(br * .4)}" fill="url(#${id}j)" transform="rotate(${f2(d)} ${f2(x)} ${f2(y)})"/>`; return; }
      const isOn = kind < on, cls = isOn ? (pop && kind === on - 1 ? "wb pop" : "wb") : "wb off";
      g += `<g class="${cls}">${isOn && big ? `<circle cx="${f2(x)}" cy="${f2(y + br * .2)}" r="${f2(br)}" class="sh"/>` : ""}<circle cx="${f2(x)}" cy="${f2(y)}" r="${f2(br)}" fill="url(#${id}${isOn ? "o" : "p"})"/>${big ? `<ellipse cx="${f2(x - br * .34)}" cy="${f2(y - br * .4)}" rx="${f2(br * .3)}" ry="${f2(br * .19)}" fill="#fff" opacity="${isOn ? .5 : .7}" transform="rotate(-32 ${f2(x - br * .34)} ${f2(y - br * .4)})"/>` : ""}${cur && kind === on ? `<circle cx="${f2(x)}" cy="${f2(y)}" r="${f2(br + 1.6)}" class="cr"/>` : ""}</g>`;
    });
    // the imām bead, its knot and the tassel, above the gap at the top
    const b = Math.max(br, size * .03), top = cy - R, y1 = top - b * .15, y2 = y1 - b * 1.95, yt = y2 - b * 1.3;
    const strands = [-5, -3.5, -2, -0.6, 0.6, 2, 3.5, 5].map(dx => `<path d="M${f2(c + dx * b * .05)} ${f2(yt + b * .2)}Q${f2(c + dx * b * .16)} ${f2(yt - size * .03)} ${f2(c + dx * b * .26)} ${f2(yt - size * .06)}" class="ts" stroke-width="${f2(sw * 1.1)}"/>`).join("");
    g += `<path d="M${f2(c - b * 1.2)} ${f2(top + b * .15)}L${c} ${f2(y1)}L${f2(c + b * 1.2)} ${f2(top + b * .15)}" class="th" stroke-width="${f2(sw * .8)}"/>${strands}
      <rect x="${f2(c - b * .38)}" y="${f2(yt - b * .05)}" width="${f2(b * .76)}" height="${f2(b * .55)}" rx="${f2(b * .2)}" class="tk"/>
      <ellipse cx="${c}" cy="${f2(y2 + b * .02)}" rx="${f2(b * .62)}" ry="${f2(b * 1.32)}" fill="url(#${id}o)"/>
      <ellipse cx="${f2(c - b * .2)}" cy="${f2(y2 - b * .55)}" rx="${f2(b * .16)}" ry="${f2(b * .42)}" fill="#fff" opacity=".45"/>
      <circle cx="${c}" cy="${f2(y1 + b * .1)}" r="${f2(b * .62)}" fill="url(#${id}j)"/>`;
  } else {
    const units = [], kinds = [];
    for (let i = 0; i < n; i++) { units.push(1); kinds.push(i); if (seps.includes(i) && i < n - 1) { units.push(.7); kinds.push("s"); } }
    // a small target (a custom 7, or 1) has few beads: they keep a bead's size (one or two beads: the sine is no guide)
    const R = size * .43, { a, k } = lay(units), br = n < 3 ? size * .045 : Math.min(size * .045, R * Math.sin(k / 2 * Math.PI / 180) * .74);
    a.forEach((d, j) => {
      const kind = kinds[j], [x, y] = pt(c, c, R, d);
      if (kind === "s") { g += `<circle class="sp" cx="${f2(x)}" cy="${f2(y)}" r="${f2(br * .62)}"/>`; return; }
      if (kind < on) g += `<circle class="on${pop && kind === on - 1 ? " pop" : ""}" cx="${f2(x)}" cy="${f2(y)}" r="${f2(br)}"/>`;
      else g += `<circle class="off${cur && kind === on ? " cur" : ""}" cx="${f2(x)}" cy="${f2(y)}" r="${f2(br - sw / 2)}" stroke-width="${f2(sw * 1.3)}"/>`;
    });
  }
  return `<svg class="tb-rsvg" viewBox="0 0 ${size} ${size}" aria-hidden="true" focusable="false">${defs ? `<defs>${defs}</defs>` : ""}${g}</svg>`;
}
/** Beads for a place: a step's round (100 beads for a target over 100, each bead a hundredth); a free count loops 33. */
function ringModel(def, pos, flash = null) {
  if (def.free) return { n: 33, on: pos.n ? ((pos.n - 1) % 33) + 1 : 0 };
  const t = flash ? flash.target : pos.target, inR = flash ? flash.target : pos.inRound;
  if (t > 100) return { n: 100, on: Math.floor(inR * 100 / t) };
  return { n: t, on: inR, seps: t === 100 ? [32, 65] : [] };
}

/* ---------- state ---------- */
/** What lives only while the counter is open: the round-end and set-done screens, the lock, the toast, the last unit. */
const V = { flash: null, done: null, locked: false, lastUnit: null, lastTap: 0, toast: null, live: "", pop: false };
let toastTimer = 0;
function resetV() { Object.assign(V, { flash: null, done: null, locked: false, lastUnit: null, lastTap: 0, toast: null, live: "", pop: false }); clearTimeout(toastTimer); }
const key = () => dayKey(S, NOW());
function state() {
  const l = lastOf(S), def = defOf(S, l.id) || defOf(S, PRESETS[0].id), counts = countsFor(S, key());
  return { l, def, counts, pos: positionOf(def, counts, l.step) };
}
/** "100 each" when every step has one number, else the shape ("100 · 300 · 100"). */
const eachOf = def => (def.steps.every(s => s.target === def.steps[0].target) ? W.each(fmt(def.steps[0].target)) : shape(def));
/** The list's sub line: "33 · 33 · 34 · done", "100 each · 1 of 3", "100 · 300 · 100 · 1 of 3", "40 of 100", "Daily goal · 320 of 1,000". */
function subLine(def, counts) {
  const p = positionOf(def, counts), goal = hasGoal(def) ? `${W.dailyGoal} · ` : "";
  if (def.free) return goal + (p.n ? W.counted(fmt(p.n)) : W.noTarget);
  if (def.counts === "step") return p.sets ? W.threeDone(eachOf(def)) : W.threeSub(eachOf(def), p.stepsDone);
  if (p.sets) return goal + W.done(shape(def));
  const said = def.steps.reduce((a, s) => a + (counts[s.unit] || 0), 0);
  if (!said) return goal + shape(def);
  if (def.steps.length > 1) return goal + W.stepOf(def.steps[p.step].name, fmt(p.n), fmt(p.total));
  return goal + W.ofN(fmt(p.n), fmt(p.total));
}

/* ---------- E1: the list (Adhkār → Tasbīh) ---------- */
function mark(f, done) {
  if (done) return `<span class="tb-mk on">${I.check}</span>`;
  const r = 14, C = 2 * Math.PI * r;
  return `<span class="tb-mk"><svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="${r}" class="tr"/>${f > 0 ? `<circle cx="17" cy="17" r="${r}" class="fl" stroke-dasharray="${f2(C * Math.min(1, f))} ${f2(C)}" transform="rotate(-90 17 17)"/>` : ""}</svg></span>`;
}
/**
 * A row: opens the counter. Said on one's own: "✓ Done" at its end marks the whole tasbīh done at once (Undo in the
 * toast); a free count has "+ Add" (the Add a number sheet) instead; a tasbīh done today has neither (just the chevron).
 */
function row(def, counts) {
  const done = positionOf(def, counts).sets > 0;
  const own = done ? "" : def.free
    ? `<button type="button" class="tb-rdone" onclick="A.tbOwn('${def.id}')" aria-label="${esc(W.rowAddLabel(def.name))}">${IC.plus}${esc(W.rowAdd)}</button>`
    : `<button type="button" class="tb-rdone" onclick="A.tbRowDone('${def.id}')" aria-label="${esc(W.rowDoneLabel(def.name))}">${I.check}${esc(W.rowDone)}</button>`;
  return `<div class="tb-rw"><button type="button" class="rd-row link tb-row" onclick="A.tbOpen('${def.id}')">${mark(fraction(def, counts), done)}<span class="t"><b>${esc(def.name)}</b><small>${esc(subLine(def, counts))}</small></span>${own ? "" : `<span class="rd-cv">${I.chev}</span>`}</button>${own}</div>`;
}

/** The Tasbīh chip's page (chips: Adhkār's Morning · Evening · Tasbīh chips, from adhkar.js). */
export function tasbihListView(chips = "") {
  const k = key(), counts = countsFor(S, k), n = setsDone(S, k).length;
  const mine = customDefs(S).map(d => row(d, counts)).join("");
  const add = `<button type="button" class="rd-row link tb-add" onclick="A.tbCustom()"><span class="tb-addi">${IC.plus}</span><span class="t"><b>${esc(W.custom)}</b></span></button>`;
  return `${readerHead({ title: W.adhkar, cls: "tl-rd tb-band", lead: esc(W.lead(n)), right: `<button type="button" class="zb-ib" aria-label="${esc(W.settings)}" onclick="A.tbSettings()">${I.sliders}</button>`, extra: chips })}
    <div class="tb-list">${tasbihCard({ inList: true })}
      <h2 class="tb-sec">${esc(W.presets)}</h2><div class="zt-card list rd-list">${presetDefs(S).map(d => row(d, counts)).join("")}</div>
      <h2 class="tb-sec">${esc(W.yours)}</h2><div class="zt-card list rd-list">${mine}${add}</div>
      <p class="tb-foot">${esc(W.foot)}</p></div><div class="space"></div>`;
}

/* ---------- E2: the carry-on card (Read → Adhkār, and the top of the list while a count is under way) ---------- */
export function tasbihCard({ inList = false } = {}) {
  if (!toolVisible(S, "adhkar")) return "";
  const { l, def, pos } = state();
  if (inList && (l.none || !pos.n)) return "";
  const step = def.steps[pos.step], m = ringModel(def, pos);
  const sub = def.free ? W.counted(fmt(pos.n)) : `${step.name} · ${W.ofN(fmt(pos.inRound), fmt(pos.target))}`;
  const num = def.free ? pos.n : pos.inRound;
  return `<div class="zt-card tb-card"><button type="button" class="tb-go" data-f="tb-card" onclick="A.tbOpen('${def.id}','card')" aria-label="${esc(`${W.kicker}: ${def.name}, ${sub}`)}">
      <span class="tb-mini">${ringSvg({ size: 64, n: m.n, on: m.on, cur: false, seps: m.seps })}<b>${fmt(num)}</b></span>
      <span class="t"><small>${esc(W.kicker)}</small><b>${esc(def.name)}</b><span>${esc(sub)}</span></span></button>
    <button type="button" class="tb-chg" onclick="A.tbChange()">${esc(W.change)}</button></div>
    ${(l.none || !pos.n ? W.start : W.carry) ? `<p class="tb-cfoot">${esc(l.none || !pos.n ? W.start : W.carry)}</p>` : ""}`;
}

/* ---------- L1 / L4: the counter ---------- */
function dhikrHtml(def, step, label) {
  const tx = textOf(step.unit, def.ar), lab = label ? `<p class="tb-lab">${esc(label)}</p>` : "";
  if (!tx.ar) return `${lab}<p class="tb-big">${esc(step.name)}</p>`; // no Arabic yet (or none typed): the name, large
  const long = tx.ar.length > 34 ? " long" : "";
  return `${lab}<p class="tb-ar${long}" lang="ar" dir="rtl">${esc(tx.ar)}</p>
    ${def.custom ? `<p class="tb-tr">${esc(def.name)}</p>` : tx.transliteration ? `<p class="tb-tr">${esc(tx.transliteration)}</p>` : ""}
    ${tx.translation ? `<p class="tb-en">${esc(tx.translation)}</p>` : ""}`;
}
function stepsHtml(def, pos, counts) {
  if (def.steps.length < 2) return "";
  const pick = def.counts === "step"; // the three tasbīhāt can be said in any order: a tap on a step goes to it
  return `<div class="tb-steps" aria-label="${esc(W.steps)}">${def.steps.map((s, i) => {
    const done = (counts[s.unit] || 0) >= (pos.sets + 1) * s.target * s.rounds;
    const cls = done ? "ok" : i === pos.step ? "now" : "", m = done ? I.check : "<i></i>";
    return pick && !done ? `<button type="button" class="${cls}" onclick="A.tbStep(${i})"${i === pos.step ? ' aria-current="step"' : ""}>${m}${esc(s.name)}</button>`
      : `<span class="${cls}"${i === pos.step ? ' aria-current="step"' : ""}>${m}${esc(s.name)}</span>`;
  }).join("")}</div>`;
}
const bigNum = (n, extra = "") => { const s = fmt(n); return `<b class="${s.length > 3 ? "sm" : ""}${extra}">${s}</b>`; };
function centreHtml(def, pos) {
  const f = V.flash;
  if (f) return `<span class="tb-ok">${I.check}</span>${bigNum(f.target, " f")}<small>${esc(f.kind === "step" ? W.stepDone(f.name) : W.roundDone(f.round, f.rounds))}</small>`;
  if (def.free) return `${bigNum(pos.n)}<small>${esc(W.countedLabel)}</small>`;
  return `${bigNum(pos.inRound)}<small>${esc(pos.rounds > 1 ? W.ofRound(fmt(pos.target), pos.round + 1, pos.rounds) : W.of(fmt(pos.target)))}</small>`;
}
const toastHtml = () => (V.toast ? `<div class="tb-toast" role="status"><span>${esc(W.undoAsk)}</span><button type="button" onclick="A.tbUndo()">${esc(W.undoBtn(V.toast.a, V.toast.b))}</button></div>` : "");
function padLabel(def, pos) {
  const what = def.steps[pos.step].name;
  return def.free ? W.padLabel(what, fmt(pos.n)) : W.padLabel(what, fmt(pos.inRound), fmt(pos.target));
}

function l1Html(st, def, pos, counts) {
  const f = V.flash, step = def.steps[pos.step], m = ringModel(def, pos, f);
  const hint = f ? `<p class="tb-hint">${esc(f.kind === "step" ? W.nextStarts(step.name) : W.nextRound(f.round + 1))}</p>`
    : `<p class="tb-hint">${I.hand}<span>${esc(W.tapHere)}</span></p>`;
  const r = 30, C = 2 * Math.PI * r;
  const lock = `<div class="tb-lockw"><button type="button" class="tb-hold" data-tb="hold" aria-label="${esc(W.holdUnlock)}"><svg viewBox="0 0 68 68" aria-hidden="true"><circle cx="34" cy="34" r="${r}" class="tr"/><circle cx="34" cy="34" r="${r}" class="pr" stroke-dasharray="${f2(C)}" stroke-dashoffset="${f2(C)}" transform="rotate(-90 34 34)"/></svg>${IC.lock}</button><b>${esc(W.locked)}</b><small>${esc(W.holdUnlock)}</small></div>`;
  return `<div class="tb-top">
      <button type="button" class="tb-ib" onclick="A.tlBack()" aria-label="${esc(W.back)}">${I.back}</button>
      <button type="button" class="tb-ttl" onclick="A.tbChange()" aria-haspopup="dialog"><span>${esc(def.name)}</span>${IC.down}</button>
      <button type="button" class="tb-ib" onclick="A.tbNight()" aria-pressed="false" aria-label="${esc(W.night)}">${I.moon}</button>
      <button type="button" class="tb-ib${V.locked ? " on" : ""}" onclick="A.tbLock()" aria-pressed="${V.locked}" aria-label="${esc(W.lock)}">${IC.lock}</button>
      <button type="button" class="tb-ib" onclick="A.tbSettings()" aria-label="${esc(W.settings)}">${I.sliders}</button></div>
    <div class="tb-dk">${dhikrHtml(def, step, f?.kind === "step" ? W.next : "")}${stepsHtml(def, pos, counts)}</div>
    <div class="tb-pad" data-tb="pad" role="button" tabindex="0" aria-label="${esc(padLabel(def, pos))}"${V.locked ? ' aria-disabled="true"' : ""}>
      <div class="tb-ring">${ringSvg({ size: 320, n: m.n, on: m.on, style: st.style, cur: !f, seps: m.seps, pop: V.pop })}<div class="tb-num">${centreHtml(def, pos)}</div></div>
      ${V.locked ? lock : `${hint}<button type="button" class="tb-undo" onclick="A.tbUndo()" aria-label="${esc(W.undoLabel)}">${IC.undo}</button>`}
      ${V.locked ? "" : toastHtml()}</div>
    ${V.locked ? "" : `<button type="button" class="tb-own" onclick="A.tbOwn()" aria-haspopup="dialog">${esc(W.own)}</button>`}`;
}
function nightHtml(def, pos) {
  const f = V.flash, step = def.steps[pos.step];
  const sub = f ? (f.kind === "step" ? W.stepDone(f.name) : W.roundDone(f.round, f.rounds))
    : def.steps.length > 1 ? `${step.name} · ${W.ofN(pos.step + 1, def.steps.length)}`
    : pos.rounds > 1 ? `${def.name} · ${W.ofN(pos.round + 1, pos.rounds)}` : def.name;
  const n = f ? f.target : def.free ? pos.n : pos.inRound, pct = f ? 100 : def.free ? 0 : 100 * pos.inRound / pos.target;
  return `<button type="button" class="tb-ib tb-nx" onclick="A.tbNight()" aria-label="${esc(W.nightOff)}">${IC.x}</button>
    <div class="tb-npad" data-tb="pad" role="button" tabindex="0" aria-label="${esc(padLabel(def, pos))}">
      <div class="tb-nw"><b class="tb-nn">${fmt(n)}</b><p>${esc(sub)}</p>${def.free ? "" : `<i class="tb-nl"><u style="width:${f2(pct)}%"></u></i>`}</div>
      <p class="tb-nh">${esc(W.tapAnywhere)}</p>${toastHtml()}</div>`;
}
function doneHtml(st, def) {
  const s0 = def.steps[def.steps.length - 1], t = s0.target > 100 ? 100 : s0.target;
  const line = V.done.already ? W.alreadyCounted : def.counts === "step" ? W.eachCounts : W.countsDeeds;
  return `<div class="tb-top"><button type="button" class="tb-ib" onclick="A.tbFinish()" aria-label="${esc(W.close)}">${IC.x}</button></div>
    <div class="tb-dbody"><div class="tb-dring">${ringSvg({ size: 220, n: t, on: t, style: st.style, cur: false, seps: t === 100 ? [32, 65] : [] })}<span class="tb-dok">${I.check}</span></div>
      <h2>${esc(W.setDone(def.name))}</h2><p class="tb-dsh">${esc(shape(def))}</p>
      <p class="tb-dline">${IC.leaf}<span>${esc(line)}</span></p>
      ${!goalsOn(S) || hasGoal(def) ? "" : `<button type="button" class="tb-golink" onclick="A.tbMakeGoal('${def.id}')">${esc(W.makeGoal)}</button>`}</div>
    <div class="tb-dbtns"><button type="button" class="tb-btn soft" onclick="A.tbAgain()">${IC.again}${esc(W.again)}</button><button type="button" class="tb-btn pri" onclick="A.tbFinish()">${esc(W.doneBtn)}</button></div>`;
}
const cntCls = st => `tb-cnt${st.night && !V.done ? " night" : ""}${V.locked ? " locked" : ""}${V.done ? " done" : ""}${V.flash ? " flash" : ""} st-${st.style}`;
function innerHtml() {
  const st = settingsOf(S), { def, counts, pos } = state();
  return V.done ? doneHtml(st, def) : st.night ? nightHtml(def, pos) : l1Html(st, def, pos, counts);
}
/** The counter screen (tools/index.js, screen "tasbih"). */
export function tasbihView() {
  const st = settingsOf(S);
  return `<div class="${cntCls(st)}" id="tb-cnt"><div class="tb-in" id="tb-in">${innerHtml()}</div><span class="tb-sr" id="tb-live" aria-live="polite"></span></div>`;
}
/** Redraw the counter in place (a tap must not rebuild the page: the listeners and the focus stay). */
function paint(pop = false) {
  const root = document.getElementById("tb-cnt"), box = document.getElementById("tb-in");
  if (!root || !box) return;
  const focus = root.contains(document.activeElement) ? document.activeElement.dataset?.tb : null;
  V.pop = pop && !reduced();
  root.className = cntCls(settingsOf(S));
  box.innerHTML = innerHtml();
  V.pop = false;
  nightPhone(root.classList.contains("night"));
  fitRing();
  const live = document.getElementById("tb-live");
  if (live && V.live && live.textContent !== V.live) live.textContent = V.live;
  if (focus) root.querySelector(`[data-tb="${focus}"]`)?.focus({ preventScroll: true });
}
/**
 * The ring fits the pad both ways: its width, and the height left above the Undo row (a short phone, long Arabic).
 * First, with the ring at its smallest: if the counter still doesn't fit the screen's height (a small phone at a large
 * Text size), it goes .tight (css/tasbih.css: smaller Arabic, a lower pad), so the page never scrolls.
 */
function fitRing() {
  const root = document.getElementById("tb-cnt"), pad = root?.querySelector(".tb-pad"), ring = pad?.querySelector(".tb-ring");
  if (!ring || !pad.clientHeight) return;
  const sc = document.getElementById("screen");
  root.classList.remove("tight");
  ring.style.width = "150px";
  if (sc && sc.scrollHeight > sc.clientHeight + 1) root.classList.add("tight");
  ring.style.width = `${Math.round(Math.max(150, Math.min(330, pad.clientWidth - 40, pad.clientHeight - 132)))}px`;
}
if (typeof addEventListener === "function") addEventListener("resize", () => fitRing());
/** The status-bar cover goes dark with Night (css: .phone.tb-night). */
const nightPhone = on => document.getElementById("phone")?.classList.toggle("tb-night", !!on);
const reduced = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };

/* ---------- feel and sound ---------- */
function feel(kind) {
  const v = settingsOf(S).vibrate;
  if (v === "off") return;
  if (kind === "end") hTwice();
  else if (v === "every") hTick(10);
}
let ac = null;
function sound(kind) {
  if (!settingsOf(S).sound) return;
  try {
    ac ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = ac.currentTime;
    const beep = (at, hz, dur, vol) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = hz;
      g.gain.setValueAtTime(vol, t + at); g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
      o.connect(g).connect(ac.destination); o.start(t + at); o.stop(t + at + dur + 0.02);
    };
    if (kind === "end") { beep(0, 660, 0.12, 0.12); beep(0.16, 880, 0.16, 0.12); } else beep(0, 1250, 0.03, 0.05);
  } catch { /* no audio: silent */ }
}

/*
 * ---------- keep the screen on ----------
 * The app: @capacitor-community/keep-awake (Android FLAG_KEEP_SCREEN_ON, iOS isIdleTimerDisabled), only while the
 * counter is open with Keep screen on. The web, or an older native build without the plugin: the Wake Lock API, where
 * the browser has it. Calls are chained, so a quick leave and come back can't end in the wrong state.
 */
let wl = null, kaOn = false, wakeQ = Promise.resolve();
const wake = on => (wakeQ = wakeQ.then(() => wakeNow(on)).catch(() => {}));
async function wakeNow(on) {
  const want = !!on && settingsOf(S).keepAwake && T.screen === "tasbih" && document.visibilityState === "visible";
  if (isNative()) {
    try {
      const { KeepAwake } = await import("@capacitor-community/keep-awake");
      if (want && !kaOn) { await KeepAwake.keepAwake(); kaOn = true; } else if (!want && kaOn) { await KeepAwake.allowSleep(); kaOn = false; }
      return;
    } catch { /* no plugin in this build: the web API below */ }
  }
  try {
    if (want) {
      if (!wl && navigator.wakeLock?.request) { wl = await navigator.wakeLock.request("screen"); wl.addEventListener?.("release", () => { wl = null; }); }
    } else if (wl) { const w = wl; wl = null; await w.release(); }
  } catch { wl = null; /* refused or not available: the screen sleeps as usual */ }
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && document.getElementById("tb-cnt")) wake(true); });

/*
 * ---------- count with the volume buttons (settings.tasbih.volume, on unless switched off; the app only) ----------
 * While the counter is open, each press of volume up or down is one count (the common tasbīh-app way), even with the
 * pocket lock on (that is what it is for); elsewhere the buttons set the volume as usual. Native side: the ZadVolume
 * plugin (Android MainActivity.dispatchKeyEvent, only while enabled; iOS the system volume watched with a hidden
 * MPVolumeView and put back after each press, ZadBridgeViewController.swift). It sends "press" events. A press while a
 * sheet is open over the counter, behind the app lock or the age screen, or on the set-done screen, counts nothing
 * (volumeCounts). Calls chained, as wake().
 */
let volP = null, volL = null, volQ = Promise.resolve();
const volumeKeys = on => (volQ = volQ.then(() => volumeNow(on)).catch(() => {}));
async function volumeNow(on) {
  if (!isNative()) return;
  const want = !!on && settingsOf(S).volume && T.screen === "tasbih";
  try {
    if (!volP) { const { registerPlugin } = await import("@capacitor/core"); volP = registerPlugin("ZadVolume"); }
    if (want) {
      if (!volL) volL = await volP.addListener("press", () => onVolume());
      await volP.enable({ on: true });
    } else {
      await volP.enable({ on: false });
      if (volL) { const l = volL; volL = null; await l.remove(); }
    }
  } catch (e) { console.warn("tasbih volume", e); } // an older native build without the plugin: the buttons set the volume
}
/** Whether a volume press counts now: the counter is open and in front (no sheet over it, not behind the app lock or
 *  the age screen, views/age-gate.js). */
export function volumeCounts() {
  if (T.screen !== "tasbih" || !document.getElementById("tb-cnt")) return false;
  if (document.getElementById("scrim")?.classList.contains("on")) return false; // a sheet is open over the counter
  return document.getElementById("lock")?.hidden !== false && document.getElementById("agegate")?.hidden !== false;
}
function onVolume() { if (volumeCounts()) doTap({ key: true }); }

/* ---------- counting ---------- */
/**
 * After a change the widgets and the counting notification show (src/tasbih-widget.js): event "tick" / "round" /
 * "step" / "undo" / "open" keeps the notification's session going, "set" ends it, null only redraws them.
 */
function outside(event) {
  if (event) markCounting(S, event);
  if (isNative()) import("../../widget-bridge.js").then(m => m.nudgeWidgets()).catch(() => {});
}
/** One count. opts.key: a volume button (counts with the pocket lock on; never the double-tap Undo toast). */
function doTap({ key: byKey = false } = {}) {
  if (V.done) return; // the set-done screen: only its buttons
  if (V.locked && !byKey) { V.live = W.holdUnlock; paint(); return; }
  const now = Date.now(), k = key(), l = lastOf(S), def = defOf(S, l.id); if (!def) return;
  const before = setsDone(S, k);
  const r = tap(S, l.id, { key: k, now, prefer: l.step });
  if (!r) return;
  outside(r.event);
  const dbl = !byKey && now - V.lastTap < 140;
  V.lastTap = now; V.lastUnit = r.unit; V.flash = null;
  if ((r.event === "step" || r.event === "set") && l.step != null) setLast(S, l.id, null); // a step chosen by hand is done
  const newly = setsDone(S, k).some(x => !before.includes(x));
  if (r.event === "set") {
    V.done = { already: !newly }; V.toast = null; V.live = W.setDone(def.name);
    feel("end"); sound("end");
    commit(); // Provisions, the lists and the card change: the whole page is drawn again
    return;
  }
  if (r.event === "step" || r.event === "round") {
    const s = def.steps[r.before.step];
    V.flash = { kind: r.event, name: s.name, target: r.before.target, round: r.before.round + 1, rounds: r.before.rounds };
    V.live = r.event === "step" ? W.stepDone(s.name) : W.roundDone(V.flash.round, V.flash.rounds);
    feel("end"); sound("end");
  } else { feel("tick"); sound("tick"); V.live = ""; }
  if (dbl && r.count > 0) {
    V.toast = { a: r.count, b: r.count - 1 };
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { V.toast = null; paint(); }, 4000);
  }
  if (newly) commit(); else { persist(); paint(true); }
}
function startHold(btn, e) {
  e.preventDefault();
  try { btn.setPointerCapture(e.pointerId); } catch { /* fine */ }
  btn.classList.add("holding");
  const t = setTimeout(unlock, 900);
  const end = () => { clearTimeout(t); btn.classList.remove("holding"); btn.removeEventListener("pointerup", end); btn.removeEventListener("pointercancel", end); };
  btn.addEventListener("pointerup", end); btn.addEventListener("pointercancel", end);
}
/**
 * A touch on the pad that starts within the app's back-swipe edge (gestures.EDGE_PX from the left, as nav.js) is left
 * to that swipe and never counts. A mouse has no edge swipe. x: clientX; left: the app's left edge.
 */
export const edgeTouch = (x, left = 0, type = "touch") => type !== "mouse" && edgeStart(x - left);
const fromEdge = e => edgeTouch(e.clientX, document.getElementById("phone")?.getBoundingClientRect().left || 0, e.pointerType);
function unlock() { if (!V.locked) return; V.locked = false; V.live = TT.tb.unlocked; feel("tick"); paint(); }

/** After the counter is drawn: one set of listeners on its root (the pad, the hold to unlock, the keys), keep awake, the volume buttons. */
export function tasbihAfter() {
  const root = document.getElementById("tb-cnt");
  if (!root || root._tb) return;
  root._tb = true;
  root.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button > 0) return;
    const hold = e.target.closest?.('[data-tb="hold"]');
    if (hold) { startHold(hold, e); return; }
    if (e.target.closest?.("button, a, input, textarea") || !e.target.closest?.('[data-tb="pad"]')) return;
    if (fromEdge(e)) return; // the app's swipe in from the left edge (back, nav.js): not a count
    e.preventDefault(); // counts on touch down (fast counting), no text selection or double-tap zoom
    doTap();
  });
  root.addEventListener("keydown", e => {
    const onHold = e.target.closest?.('[data-tb="hold"]');
    if (onHold && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); unlock(); return; } // keyboards aren't pockets
    if (!e.target.closest?.('[data-tb="pad"]')) return;
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (!e.repeat) doTap(); }
    else if (e.key === "Backspace") { e.preventDefault(); A.tbUndo(); }
  });
  nightPhone(root.classList.contains("night"));
  fitRing();
  wake(true);
  volumeKeys(true);
}
/** Leaving the counter: the screen may sleep again, the volume buttons set the volume again; the round-end, set-done, lock and toast are dropped. */
export function tasbihLeave() { wake(false); volumeKeys(false); resetV(); nightPhone(false); }

/* ---------- actions ---------- */
/** Open the counter on tasbīh `id` (from: "card" = the carry-on card on Read, whose Back returns to Read). */
A.tbOpen = (id, from = "list") => {
  if (!toolVisible(S, "adhkar") || !defOf(S, id)) return;
  if (lastOf(S).id !== id || lastOf(S).none) { setLast(S, id, null); persist(); outside(null); }
  resetV();
  T.entry = from === "card" ? "tasbih" : null;
  open("tasbih");
};
A.tbUndo = () => {
  const l = lastOf(S), k = key(), before = setsDone(S, k);
  const r = undo(S, l.id, { key: k, prefer: l.step, unit: V.lastUnit });
  V.toast = null; V.flash = null; V.done = null; clearTimeout(toastTimer);
  if (!r) { paint(); return; }
  V.live = W.undone(r.from, r.to);
  feel("tick");
  outside("undo");
  if (setsDone(S, k).length !== before.length) commit(); else { persist(); paint(); }
};
A.tbStep = i => { const l = lastOf(S); setLast(S, l.id, i); V.flash = null; V.lastUnit = null; persist(); paint(); outside(null); };
A.tbNight = () => { setSettings(S, { night: !settingsOf(S).night }); persist(); paint(); };
A.tbLock = () => {
  if (V.locked) { V.live = W.holdUnlock; paint(); return; } // only a press and hold unlocks
  V.locked = true; V.toast = null; V.live = W.locked; paint();
};
A.tbAgain = () => { V.done = null; V.flash = null; paint(); };
A.tbFinish = () => { V.done = null; A.tlBack(); };

/*
 * Counted on your own (1 Jan 2027): the counter's "Counted on your own?" link (under the tap pad) opens this sheet;
 * the list's "+ Add" on a free count opens it too. "Mark <step> done" fills the step to its number, "Mark all done"
 * (two or more steps) the whole set, "Add a number" adds what was typed to the step. The three tasbīhāt (any order)
 * get "Which one" chips. Everything goes through the model's markDone / addTo (addCount), and the toast's Undo puts
 * back exactly the counts there were (restoreCounts). A set finished this way shows the set-done screen once (no
 * round-end or step-end flash for each step).
 */
let own = null; // the sheet's tasbīh and chosen step: { id, step }
function ownPlace(id) {
  const def = defOf(S, id), l = lastOf(S), counts = countsFor(S, key());
  const pos = positionOf(def, counts, l.id === id ? l.step : null);
  const i = Number.isInteger(own?.step) ? own.step : pos.step;
  const end = s => (pos.sets + 1) * s.target * s.rounds;
  return { def, counts, pos, i, s: def.steps[i], end, prefer: l.id === id ? l.step : null };
}
function ownHtml() {
  const { def, counts, i, s, end } = ownPlace(own.id), cur = counts[s.unit] || 0;
  const pick = def.counts === "step" && def.steps.length > 1;
  const chips = pick ? `<p class="tb-lsec">${esc(W.ownWhich)}</p><div class="tb-chips" role="radiogroup" aria-label="${esc(W.ownWhich)}">${def.steps.map((x, j) => {
    const ok = (counts[x.unit] || 0) >= end(x);
    return `<button type="button" role="radio" aria-checked="${j === i}" class="${j === i ? "on" : ""}" onclick="A.tbOwnStep(${j})">${ok ? `<span class="tb-cok">${I.check}</span>` : ""}${esc(x.name)}</button>`;
  }).join("")}</div>` : "";
  let marks = "";
  if (!def.free) {
    const stepOk = cur >= end(s);
    marks = `<div class="tb-grp"><button type="button" class="tb-opt tb-mark" onclick="A.tbOwnMark()"${stepOk ? " disabled" : ""}><span class="tb-oi">${I.check}</span><span class="t"><b>${esc(W.markStep(s.name))}</b><small>${esc(stepOk ? W.markAlready : W.markSub(fmt(cur), fmt(end(s))))}</small></span></button>
      ${def.steps.length > 1 ? `<button type="button" class="tb-opt tb-mark" onclick="A.tbOwnAll()"><span class="tb-oi">${I.check}</span><span class="t"><b>${esc(W.markAll)}</b><small>${esc(W.markAllSub(shape(def)))}</small></span></button>` : ""}</div>`;
  }
  return `<div class="z-sh tb-sh tb-ownsh"><div class="z-lhd"><h3>${esc(W.own)}</h3>${closeBtn()}</div>
    <p class="tb-olead">${esc(W.ownLead ? `${def.name} · ${W.ownLead}` : def.name)}</p>
    ${chips}${marks}
    <label class="tb-lsec" for="tb-own-n">${esc(W.addNum)}</label>
    <div class="tb-oadd"><input id="tb-own-n" class="tb-field" type="number" inputmode="numeric" min="1" max="100000" step="1" autocomplete="off" placeholder="${esc(W.addPh)}" oninput="this.removeAttribute('aria-invalid')" onkeydown="if(event.key==='Enter'){event.preventDefault();A.tbOwnAdd()}">
      <button type="button" class="tb-btn pri" onclick="A.tbOwnAdd()" aria-label="${esc(W.addLabel(s.name))}">${esc(W.addBtn)}</button></div>
    <p class="tb-foot">${esc(W.addFoot(s.name, fmt(cur)))}</p></div>`;
}
/** The sheet for tasbīh `id` (default: the counter in use). */
A.tbOwn = id => {
  id ||= lastOf(S).id;
  if (!defOf(S, id)) return;
  own = { id, step: null };
  openSheet(ownHtml());
};
A.tbOwnStep = j => { if (!own) return; own.step = j; openSheet(ownHtml()); };
/**
 * After markDone / addTo: save, redraw, the toast with Undo. On the counter (this tasbīh in use) a finished set shows
 * the set-done screen once; a step chosen by hand that is now done is let go, as after a tap.
 */
function ownApply(def, change, msgOf) {
  own = null; closeSheet();
  const k = key(), l = lastOf(S), before = setsDone(S, k), r = change(k);
  if (!r) return;
  const msg = msgOf(), newly = setsDone(S, k).some(x => !before.includes(x));
  const onCounter = T.screen === "tasbih" && l.id === def.id, prevStep = l.id === def.id ? l.step : null;
  if (prevStep != null && r.changes.some(c => c.unit === def.steps[prevStep]?.unit)) setLast(S, def.id, null);
  V.flash = null; V.lastUnit = null; V.toast = null; clearTimeout(toastTimer);
  if (onCounter && r.set) V.done = { already: !newly };
  V.live = msg;
  outside(r.set ? "set" : null);
  commit();
  toast(msg, { undo: () => {
    restoreCounts(S, r.changes, { key: k });
    if (prevStep != null && lastOf(S).id === def.id) setLast(S, def.id, prevStep);
    V.done = null; V.flash = null; V.live = W.ownUndone;
    outside(null);
    commit();
    toast(W.ownUndone); liftToast();
  } });
  liftToast();
}
/** On the counter the toast sits above the set-done screen's Again / Done (the done bar's lift, css tools.css). */
const liftToast = () => { if (T.screen === "tasbih") document.getElementById("toast")?.classList.add("lift"); };
const ownMark = all => {
  if (!own) return;
  const { def, s, i, prefer } = ownPlace(own.id);
  ownApply(def, k => markDone(S, def.id, { key: k, step: i, prefer, all }), () => W.markedDone(all ? def.name : s.name));
};
A.tbOwnMark = () => ownMark(false);
A.tbOwnAll = () => ownMark(true);
A.tbOwnAdd = () => {
  if (!own) return;
  const f = document.getElementById("tb-own-n"), n = cleanAmount(Number(f?.value.trim() || ""));
  if (!n) { toast(W.amountBad); f?.setAttribute("aria-invalid", "true"); f?.focus(); return; }
  const { def, s, i, prefer } = ownPlace(own.id);
  ownApply(def, k => addTo(S, def.id, n, { key: k, step: i, prefer }), () => W.added(fmt(n), s.name, fmt(countsFor(S, key())[s.unit] || 0)));
};
/** The list's "✓ Done": the whole tasbīh (every step of the set under way) at once, with Undo. */
A.tbRowDone = id => {
  const def = defOf(S, id); if (!def || def.free) return;
  const l = lastOf(S);
  ownApply(def, k => markDone(S, id, { key: k, all: true, prefer: l.id === id ? l.step : null }), () => W.markedDone(def.name));
};

/*
 * Goals (src/views/goals.js, the personal goals' API). A tasbīh goal counts one unit's count a day (goals.SOURCES.tasbih),
 * so "Make it a daily goal" opens the set-goal sheet on: a custom tasbīh's unit at target × rounds; Lā ilāha illallāh at
 * its chosen number (100 unless changed); Tasbīh Fātimah on its last step, Allāhu akbar 34 (reached only once the whole set is said, the steps being in
 * order); the three tasbīhāt on the third kalimah at its number (the sheet's chips switch to Durūd or Istighfār). A custom
 * tasbīh also keeps goal: true in settings.tasbih.custom (the person's wish, kept if goals are off). Goals add no
 * Provisions points; the finished set still counts once as a good deed (setsDone).
 */
function goalSpec(def) {
  const last = def.steps[def.steps.length - 1], s = def.counts === "step" ? def.steps[0] : last;
  return { source: "tasbih", unit: s.unit, target: s.target ? s.target * s.rounds : undefined, from: "tasbih" };
}
function hasGoal(def) {
  try { return !!goalFor(S, "tasbih", { unit: goalSpec(def).unit }); } catch { return !!def.goal; }
}
function goalHook(id) {
  const d = defOf(S, id); if (!d) return false;
  if (!goalsOn(S)) return false;
  try { openSetGoal(goalSpec(d)); return true; } catch (e) { console.warn("tasbih goal", e); return false; }
}
A.tbMakeGoal = id => {
  const d = defOf(S, id);
  if (d?.custom) { updateCustom(S, id, { goal: true }); persist(); }
  if (!goalHook(id) && !d?.custom) toast(W.goalSoon);
};

/* ---------- the Change sheet (E2) ---------- */
function changeSub(d) {
  const s = shape(d) || W.noTarget;
  return hasGoal(d) ? `${s} · ${W.dailyGoal.toLowerCase()}` : s;
}
function changeHtml() {
  const { l, def, pos } = state();
  const r = d => `<button type="button" role="radio" aria-checked="${d.id === l.id}" class="tb-opt" onclick="A.tbPick('${d.id}')"><span class="t"><b>${esc(d.name)}</b><small>${esc(changeSub(d))}</small></span>${d.id === l.id ? `<span class="tb-tick">${I.check}</span>` : ""}</button>`;
  const place = !l.none && pos.n > 0 && !def.free ? W.placeKept(def.steps[pos.step].name, fmt(pos.inRound), fmt(pos.target)) : "";
  return `<div class="z-sh tb-sh"><div class="z-lhd"><h3>${esc(W.changeTitle)}</h3>${closeBtn()}</div>
    <p class="tb-lsec">${esc(W.presets)}</p><div class="tb-grp" role="radiogroup" aria-label="${esc(W.presets)}">${presetDefs(S).map(r).join("")}</div>
    <p class="tb-lsec">${esc(W.yours)}</p><div class="tb-grp">${customDefs(S).map(r).join("")}<button type="button" class="tb-opt tb-addl" onclick="A.tbCustom()">${IC.plus}<b>${esc(W.custom)}</b></button></div>
    ${place ? `<p class="tb-foot">${esc(place)}</p>` : ""}</div>`;
}
const closeBtn = () => `<button type="button" class="z-cls" onclick="A.closeSheet()" aria-label="${esc(COMMON.close)}">${IC.x}</button>`;
A.tbChange = () => openSheet(changeHtml());
A.tbPick = id => {
  if (!defOf(S, id)) return;
  setLast(S, id, null); resetV(); persist(); closeSheet(); outside(null);
  if (T.screen === "tasbih") paint(); else redraw();
};

/* ---------- the counter's settings (31 + bead styles, 05) ---------- */
function settingsHtml() {
  const st = settingsOf(S), def = T.screen === "tasbih" ? defOf(S, lastOf(S).id) : null;
  const radio = (v, label, sub = "") => `<button type="button" role="radio" aria-checked="${st.vibrate === v}" class="tb-opt" onclick="A.tbSet('vibrate','${v}')"><span class="t"><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${st.vibrate === v ? `<span class="tb-tick">${I.check}</span>` : ""}</button>`;
  const sw = (k, label, sub = "", off = false) => `<div class="tb-opt${off ? " dis" : ""}"><span class="t"><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span><button type="button" class="switch${st[k] && !off ? " on" : ""}" role="switch" aria-checked="${!!st[k] && !off}" aria-label="${esc(label)}"${off ? " disabled" : ` onclick="A.tbSet('${k}')"`}></button></div>`;
  const sty = (v, label) => `<button type="button" role="radio" aria-checked="${st.style === v}" class="tb-sty${st.style === v ? " on" : ""}" onclick="A.tbSet('style','${v}')"><span class="tb-sring">${ringSvg({ size: 96, n: 33, on: 21, style: v, cur: false })}<b>21</b></span><span>${esc(label)}</span></button>`;
  return `<div class="z-sh tb-sh"><div class="z-lhd"><h3>${esc(W.counterTitle)}</h3>${closeBtn()}</div>
    ${howManyHtml()}
    <p class="tb-lsec">${esc(W.beadStyle)}</p><div class="tb-stys" role="radiogroup" aria-label="${esc(W.beadStyle)}">${sty("dots", W.dots)}${sty("wood", W.wood)}</div>
    <p class="tb-lsec">${esc(W.vibrate)}</p><div class="tb-grp" role="radiogroup" aria-label="${esc(W.vibrate)}">${radio("every", W.vibEvery, W.vibEverySub)}${radio("round", W.vibRound)}${radio("off", W.vibOff)}</div>
    <div class="tb-grp">${sw("sound", W.sound)}${sw("keepAwake", W.keepAwake)}${sw("volume", W.volume, W.volumeSub)}</div>
    <div class="tb-grp"><button type="button" class="tb-opt" onclick="A.tbRemind()" aria-label="${esc(`${W.remind}, ${remindVal(st)}`)}"><span class="t"><b>${esc(W.remind)}</b></span><span class="tb-val${st.remind ? " on" : ""}">${esc(remindVal(st))}</span><span class="rd-cv">${I.chev}</span></button></div>
    <div class="tb-grp">${sw("hideName", W.hideName, W.hideNameSub)}${Capacitor.getPlatform() === "android" ? sw("notify", W.notify, W.notifySub) : ""}</div>
    ${def?.custom ? `<div class="tb-grp"><button type="button" class="tb-opt" onclick="A.tbCustom('${def.id}')"><span class="t"><b>${esc(W.editThis(def.name))}</b></span><span class="rd-cv">${I.chev}</span></button></div>` : ""}
    ${W.motionNote ? `<p class="tb-foot">${esc(W.motionNote)}</p>` : ""}</div>`;
}
A.tbSettings = () => openSheet(settingsHtml());

/*
 * The daily reminder (1 Jan 2027, opt-in): one "Tasbīh" notification a day at the chosen time (settings.tasbih.remind,
 * scheduled by src/notify.js tasbihReminders with the other reminders; commit reschedules). A time field (the phone's
 * own time picker), Turn on / Save, Turn off. Needs notification permission in the app.
 */
const timeDate = hm => { const [h, m] = hm.split(":").map(Number); return new Date(2000, 0, 1, h, m); };
const remindVal = st => (st.remind ? fmt12(timeDate(st.remind)) : W.remindOff);
function remindHtml() {
  const at = settingsOf(S).remind;
  return `<div class="z-sh tb-sh tb-rem"><div class="z-lhd"><h3>${esc(W.remind)}</h3>${closeBtn()}</div>
    <label class="tb-lsec" for="tb-rem-t">${esc(W.remindTime)}</label>
    <input id="tb-rem-t" class="tb-field tb-time" type="time" step="60" value="${at || "21:00"}">
    <p class="tb-foot">${esc(W.remindFoot)}</p>
    <button type="button" class="tb-btn pri tb-save" onclick="A.tbRemSave()">${esc(at ? W.save : W.remindOn)}</button>
    ${at ? `<button type="button" class="tb-reset" onclick="A.tbRemOff()">${esc(W.remindStop)}</button>` : ""}</div>`;
}
A.tbRemind = () => openSheet(remindHtml());
A.tbRemSave = async () => {
  const f = document.getElementById("tb-rem-t"), at = cleanTime(f?.value || "");
  if (!at) { toast(W.remindBad); f?.focus(); return; }
  if (isNative() && !(await requestNotifications())) { toast(SETTINGS_X.notifDenied); return; }
  setSettings(S, { remind: at });
  commit(); // the reschedule plans it
  openSheet(settingsHtml());
  toast(W.remindSaved(fmt12(timeDate(at))));
};
A.tbRemOff = () => {
  setSettings(S, { remind: null });
  commit();
  openSheet(settingsHtml());
  toast(W.remindGone);
};

/*
 * How many times (settings.tasbih.amounts): a row for each step of the three tasbīhāt and for Lā ilāha illallāh, at the
 * top of the counter's settings, opening the amount sheet: quick picks, a number field, "Reset to 100". Tasbīh
 * Fātimah is fixed at 33 · 33 · 34 (its number is the hadīth's): no row (the line saying so went, 1 Jan 2027).
 */
const stepName = unit => PRESETS.flatMap(p => p.steps).find(s => s.unit === unit)?.name || unit;
function howManyHtml() {
  const rows = AMOUNT_UNITS.map(u => {
    const n = amountOf(S, u), name = stepName(u), changed = n !== defaultAmount(u);
    return `<button type="button" class="tb-opt" onclick="A.tbAmount('${u}')" aria-label="${esc(W.howManyRow(name, fmt(n)))}"><span class="t"><b>${esc(name)}</b>${changed ? `<small>${esc(W.amountDefault(fmt(defaultAmount(u))))}</small>` : ""}</span><span class="tb-val${changed ? " on" : ""}">${fmt(n)}</span><span class="rd-cv">${I.chev}</span></button>`;
  }).join("");
  return `<p class="tb-lsec">${esc(W.howMany)}</p><div class="tb-grp">${rows}</div>`;
}
let amt = null; // the amount sheet's draft: { unit, n }
const isPick = n => AMOUNT_PICKS.includes(n);
function amountHtml() {
  const { unit, n } = amt, def = defaultAmount(unit), name = stepName(unit), typed = n != null && !isPick(n);
  const chips = AMOUNT_PICKS.map(t => `<button type="button" role="radio" data-t="${t}" aria-checked="${n === t}" class="${n === t ? "on" : ""}" onclick="A.tbAmtPick(${t})">${fmt(t)}</button>`).join("");
  return `<div class="z-sh tb-sh tb-amt"><div class="z-lhd"><h3>${esc(name)}</h3>${closeBtn()}</div>
    <p class="tb-lsec">${esc(W.howMany)}</p><div class="tb-chips" role="radiogroup" aria-label="${esc(W.howMany)}">${chips}</div>
    <label class="tb-lsec" for="tb-amt">${esc(W.amountType)}</label>
    <input id="tb-amt" class="tb-field${typed ? " on" : ""}" type="number" inputmode="numeric" min="1" max="100000" step="1" autocomplete="off" value="${typed ? n : ""}" placeholder="${esc(W.amountPh)}" oninput="A.tbAmtType(this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();A.tbAmtSave()}">
    <p class="tb-foot">${esc(W.amountFoot(fmt(def)))}</p>
    <button type="button" class="tb-btn pri tb-save" onclick="A.tbAmtSave()">${esc(W.save)}</button>
    ${amountOf(S, unit) !== def ? `<button type="button" class="tb-reset" onclick="A.tbAmtReset()">${esc(W.amountReset(fmt(def)))}</button>` : ""}</div>`;
}
/** The amount sheet for a preset step ("three.durud"), from the counter's settings. */
A.tbAmount = unit => {
  if (!AMOUNT_UNITS.includes(unit)) return;
  amt = { unit, n: amountOf(S, unit) };
  openSheet(amountHtml());
};
A.tbAmtPick = t => { if (!amt) return; amt.n = t; openSheet(amountHtml()); };
/** Typing: the chips follow (none lit for a number of one's own); the sheet isn't redrawn, so the field keeps focus. */
A.tbAmtType = v => {
  if (!amt) return;
  const n = cleanAmount(Number(v));
  if (n) amt.n = n;
  document.querySelectorAll(".tb-amt .tb-chips button").forEach(b => { const on = !!n && +b.dataset.t === n; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
  const f = document.getElementById("tb-amt");
  f?.setAttribute("aria-invalid", String(v !== "" && !n));
  f?.classList.toggle("on", !!n && !isPick(n)); // a number of one's own: the field is the choice
};
function applyAmount(n) {
  const { unit } = amt, name = stepName(unit);
  const now = setAmount(S, unit, n, { key: key() }); // today re-counts; past days keep theirs (day.tba)
  amt = null; V.flash = null; V.done = null;
  commit(); // the counter, the list, Provisions (a step may be finished or not any more at the new number)
  outside(null);
  openSheet(settingsHtml());
  toast(W.amountSaved(name, fmt(now)));
}
A.tbAmtSave = () => {
  if (!amt) return;
  const f = document.getElementById("tb-amt"), v = f ? f.value.trim() : "";
  const n = v === "" ? amt.n : cleanAmount(Number(v));
  if (!n) { toast(W.amountBad); f?.focus(); return; }
  applyAmount(n);
};
A.tbAmtReset = () => { if (amt) applyAmount(null); };
A.tbSet = async (k, v) => {
  const st = settingsOf(S), val = v === undefined ? !st[k] : v;
  // The counting notification needs notification permission (Android 13+) first
  if (k === "notify" && val && !(await requestNotifications())) { toast(SETTINGS_X.notifDenied); return; }
  setSettings(S, { [k]: val });
  persist();
  if (k === "notify" || k === "hideName") outside(k === "notify" && val && T.screen === "tasbih" ? "open" : null);
  openSheet(settingsHtml());
  if (T.screen === "tasbih") paint(); else redraw();
  if (k === "keepAwake") wake(settingsOf(S).keepAwake);
  if (k === "volume") volumeKeys(settingsOf(S).volume);
};

/* ---------- the custom tasbīh sheet (30) ---------- */
let draft = null;
/** The target: the quick-pick chips (TARGETS) or any whole number typed in the field under them (1–100,000). */
function customHtml() {
  const d = draft, all = d.target ? d.target * d.rounds : 0;
  const chips = TARGETS.map(t => `<button type="button" role="radio" data-t="${t ?? ""}" aria-checked="${d.target === t}" class="${d.target === t ? "on" : ""}" onclick="A.tbDraft('target',${t === null ? "null" : t})">${t === null ? esc(W.noTarget) : fmt(t)}</button>`).join("");
  const typed = d.typed ?? (d.target && !TARGETS.includes(d.target) ? String(d.target) : "");
  // always drawn, hidden with no target: typing a number shows it without redrawing the sheet (the field keeps focus)
  const rounds = `<div class="tb-grp" id="tb-rg"${d.target ? "" : " hidden"}><div class="tb-opt"><span class="t"><b>${esc(W.rounds)}</b><small id="tb-rsub">${d.target ? esc(W.roundsSub(fmt(d.target), d.rounds, fmt(all))) : ""}</small></span><span class="tb-rv" aria-hidden="true">${d.rounds}</span>
    <span class="tb-stp"><button type="button" aria-label="${esc(W.fewer)}" onclick="A.tbDraft('rounds',-1)"${d.rounds <= 1 ? " disabled" : ""}>−</button><button type="button" aria-label="${esc(W.more)}" onclick="A.tbDraft('rounds',1)"${d.rounds >= MAX_ROUNDS ? " disabled" : ""}>+</button></span></div></div>`;
  return `<div class="z-sh tb-sh"><div class="z-lhd"><h3>${esc(d.id ? W.editTitle : W.customTitle)}</h3>${closeBtn()}</div>
    <label class="tb-lsec" for="tb-name">${esc(W.name)}</label><input id="tb-name" class="tb-field" maxlength="60" autocomplete="off" value="${esc(d.name)}" placeholder="${esc(W.namePh)}" oninput="A.tbDraftText('name',this.value)">
    <label class="tb-lsec" for="tb-ar">${esc(W.arabic)} <span>${esc(W.optional)}</span></label><textarea id="tb-ar" class="tb-field tb-ta" lang="ar" dir="rtl" maxlength="400" placeholder="${esc(W.arabicPh)}" oninput="A.tbDraftText('ar',this.value)">${esc(d.ar)}</textarea>
    <p class="tb-lsec">${esc(W.target)}</p><div class="tb-chips" role="radiogroup" aria-label="${esc(W.target)}">${chips}</div>
    <input id="tb-tgt" class="tb-field tb-tgt${typed && cleanAmount(Number(typed)) && !TARGETS.includes(Number(typed)) ? " on" : ""}" type="number" inputmode="numeric" min="1" max="100000" step="1" autocomplete="off" value="${esc(typed)}" placeholder="${esc(W.targetPh)}" aria-label="${esc(W.targetLabel)}" oninput="A.tbDraftNum(this.value)">
    ${rounds}
    <div class="tb-grp"><div class="tb-opt"><span class="t"><b>${esc(W.makeGoal)}</b></span><button type="button" class="switch${d.goal ? " on" : ""}" role="switch" aria-checked="${d.goal}" aria-label="${esc(W.makeGoal)}" onclick="A.tbDraft('goal')"></button></div></div>
    <p class="tb-foot" id="tb-cfoot"${(d.target ? W.customFoot : W.freeFoot) ? "" : " hidden"}>${esc(d.target ? W.customFoot : W.freeFoot)}</p>
    <button type="button" class="tb-btn pri tb-save" onclick="A.tbSaveCustom()">${esc(W.save)}</button>
    ${d.id ? `<button type="button" class="tb-del" onclick="A.tbDelCustom()">${esc(W.del)}</button>` : ""}</div>`;
}
/** The custom tasbīh sheet: a new one, or edit `id` ("c-…"). */
A.tbCustom = id => {
  const c = id ? settingsOf(S).custom.find(x => `c-${x.id}` === id && !x.del) : null;
  draft = c ? { id, name: c.name, ar: c.ar || "", target: c.target, rounds: c.rounds, goal: !!c.goal || hasGoal(defOf(S, id)), typed: null } : { id: null, name: "", ar: "", target: 100, rounds: 1, goal: false, typed: null };
  openSheet(customHtml());
};
A.tbDraftText = (k, v) => { if (draft) draft[k] = v; };
A.tbDraft = (k, v) => {
  if (!draft) return;
  if (k === "target") { draft.target = v; draft.typed = null; if (!v) draft.rounds = 1; }
  else if (k === "rounds") draft.rounds = Math.min(MAX_ROUNDS, Math.max(1, draft.rounds + v));
  else if (k === "goal") draft.goal = !draft.goal;
  openSheet(customHtml());
};
/** Typing a target: the chips, the rounds line and the foot follow in place (no redraw, so the field keeps focus). */
A.tbDraftNum = v => {
  if (!draft) return;
  const n = cleanAmount(Number(v));
  draft.typed = v;
  if (n) draft.target = n;
  else if (v === "" && draft.target && !TARGETS.includes(draft.target)) draft.target = 100; // cleared: back to the default pick
  const d = draft, q = id => document.getElementById(id);
  document.querySelectorAll(".tb-sh .tb-chips button").forEach(b => { const on = b.dataset.t === String(d.target ?? ""); b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
  q("tb-tgt")?.setAttribute("aria-invalid", String(v !== "" && !n));
  q("tb-tgt")?.classList.toggle("on", !!n && !TARGETS.includes(n));
  const rg = q("tb-rg"); if (rg) rg.hidden = !d.target;
  const rs = q("tb-rsub"); if (rs && d.target) rs.textContent = W.roundsSub(fmt(d.target), d.rounds, fmt(d.target * d.rounds));
  const f = q("tb-cfoot"); if (f) { f.textContent = d.target ? W.customFoot : W.freeFoot; f.hidden = !f.textContent; }
};
A.tbSaveCustom = () => {
  const d = draft; if (!d) return;
  const name = d.name.trim();
  if (!name) { toast(W.needName); document.getElementById("tb-name")?.focus(); return; }
  const typed = document.getElementById("tb-tgt")?.value.trim() ?? d.typed ?? "";
  if (typed !== "" && !cleanAmount(Number(typed))) { toast(W.amountBad); document.getElementById("tb-tgt")?.focus(); return; }
  if (typed !== "") d.target = cleanAmount(Number(typed));
  const fields = { name, ar: d.ar.trim() || undefined, target: d.target, rounds: d.rounds, goal: d.goal };
  let id = d.id;
  if (id) updateCustom(S, id, { ...fields, ar: fields.ar || null }, { key: key() }); // today re-counts; past days keep theirs
  else { id = addCustom(S, fields); if (!id) { toast(W.full); return; } }
  draft = null;
  closeSheet();
  commit();
  if (d.goal && !hasGoal(defOf(S, id))) goalHook(id); // the set-goal sheet, filled in, takes over
  else toast(W.saved(name));
};
A.tbDelCustom = () => {
  const d = draft; if (!d?.id) return;
  const name = defOf(S, d.id)?.name || "";
  deleteCustom(S, d.id);
  draft = null;
  closeSheet();
  if (T.screen === "tasbih") { resetV(); T.screen = "adhkar"; T.set = "tasbih"; }
  commit();
  toast(W.deleted(name));
};

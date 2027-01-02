// How big the cloud backup's Firestore documents get for a heavy user (src/cloud.js doSync). Firestore refuses a
// document over 1 MiB, so a document over it would make every sync fail ("Couldn't sync"). Budget: 700 KB per document.
// Builds the users from tests/helpers/heavy-state.js; prints the numbers (run with `npx vitest run tests/doc-size.test.js`).
//
// The two tests marked it.fails show what the cloud merge ALONE does to the readers' history (store.mergeTools joins
// both copies' maps, so pruned keys come back and the main document grows): they pass while that is so, by design.
// cloud.js never uploads the merge alone: it runs cloud-docs.trimTools on the merged state first, and the tests next
// to them check that path stays under budget (fixed 24 Dec 2026: every counted reading now lives in day.reads).
import { describe, it, expect, beforeAll, vi } from "vitest";
import * as store from "../src/store.js";
import { setReadDone } from "../src/reading.js";
import { readsByDay } from "../src/points.js";
import { heavyState, docSizes, PRUNE_LIMITS } from "./helpers/heavy-state.js";
import { yearDocs, trimTools, byteSize, DOC_WARN_BYTES } from "../src/cloud-docs.js";

// Heavy users (5 and 10 years of every reader every day) take seconds to build and measure, more when the whole suite
// runs at once: room beyond the 5 s default.
vi.setConfig({ testTimeout: 30000, hookTimeout: 120000 });

/** The biggest document cloud.js actually writes for these days (years split when big, src/cloud-docs.js yearDocs). */
const maxWritten = S => Math.max(...yearDocs(S.days).map(d => byteSize(d.json)));

const KB = 1000, MiB = 1048576, BUDGET = 700 * KB;
const kb = n => `${(n / KB).toFixed(1)} KB`;
const enc = new TextEncoder();
const bytes = v => (v === undefined ? 0 : enc.encode(JSON.stringify(v)).length);

function report(label, r, years, toolsGrow = !/pruned/.test(label)) {
  const ys = Object.entries(r.years).map(([y, b]) => `${y}: ${kb(b)}`).join(", ");
  console.log(`\n[doc-size] ${label}\n  main users/{uid}: ${kb(r.mainBytes)} (${(r.mainBytes / MiB * 100).toFixed(0)}% of 1 MiB)`
    + `\n  years/{yyyy}: max ${kb(r.maxYearBytes)} (${(r.maxYearBytes / MiB * 100).toFixed(0)}% of 1 MiB) · ${ys}`
    + `\n  main by key: ${Object.entries(r.mainByKey).filter(([, b]) => b > 100).map(([k, b]) => `${k} ${kb(b)}`).join(", ")}`
    + `\n  tools.*: ${Object.entries(r.toolsByKey).map(([k, b]) => `${k} ${kb(b)}${years && toolsGrow ? ` (${kb(b / years)}/yr)` : ""}`).join(", ")}`
    + `\n  qada.*: ${Object.entries(r.qadaByKey).filter(([, b]) => b > 100).map(([k, b]) => `${k} ${kb(b)}${years ? ` (${kb(b / years)}/yr)` : ""}`).join(", ")}`);
}

/** Average JSON bytes per day of each day-record field (the year documents), split normal / excused days. */
function dayFields(S) {
  const sum = {}, n = { normal: 0, excused: 0 };
  for (const d of Object.values(S.days)) {
    const kind = d.excused ? "excused" : "normal";
    n[kind]++;
    for (const [f, v] of Object.entries(d)) (sum[kind] ||= {})[f] = (sum[kind][f] || 0) + bytes(v) + f.length + 3;
  }
  const avg = kind => Object.fromEntries(Object.entries(sum[kind] || {}).map(([f, b]) => [f, Math.round(b / n[kind])]).sort((a, b) => b[1] - a[1]));
  return { normal: avg("normal"), excused: avg("excused") };
}

let heavy, heavyPruned, extreme, extremePruned, light;
beforeAll(() => {
  heavy = heavyState({ years: 5, noteLen: 500 });
  heavyPruned = heavyState({ years: 5, noteLen: 500, toolHistory: "pruned" });
  extreme = heavyState({ years: 10, noteLen: 2000 });
  extremePruned = heavyState({ years: 10, noteLen: 2000, toolHistory: "pruned" });
  light = heavyState({ years: 5, noteLen: 120, toolHistory: "pruned" });
});

describe("Firestore document sizes for a heavy user", () => {
  it("builds the heavy user through the store (every day logged)", () => {
    expect(Object.keys(heavy.days)).toHaveLength(1826); // 2022–2026
    const day = heavy.days["2026-03-10"];
    expect(Object.keys(day.prayers)).toHaveLength(5);
    expect(day.witr).toBe("done");
    expect(Object.keys(day.sunnah).length).toBeGreaterThan(8);
    expect(day.quran.manual.some(m => m.del)).toBe(true);
    expect(heavy.days["2026-03-02"].excused).toBe(true);
    expect(Object.keys(heavy.qada.dayLog)).toHaveLength(1826);
  });

  it("main document with tool history pruned as the readers intend: under 700 KB (5 years, 500-char notes)", () => {
    const r = docSizes(heavyPruned);
    report("heavy 5 y · 500-char notes · tools pruned (as intended)", r, 5);
    expect(r.mainBytes).toBeLessThan(BUDGET);
  });

  it("main document, extreme 10 years with tools pruned: under 700 KB", () => {
    const r = docSizes(extremePruned);
    report("extreme 10 y · 2000-char notes · tools pruned (as intended)", r, 10);
    expect(r.mainBytes).toBeLessThan(BUDGET);
    // qada.dayLog / addedLog are the only per-day maps left in the main document once tools are pruned
    const perYear = (r.qadaByKey.dayLog + r.qadaByKey.addedLog + r.qadaByKey.monthLog) / 10;
    console.log(`  qada logs grow ${kb(perYear)}/yr → 700 KB after ~${Math.round(BUDGET / perYear)} years`);
    expect(BUDGET / perYear).toBeGreaterThan(20);
  });

  it("year documents: per-field bytes of a day", () => {
    const f = dayFields(heavy);
    console.log(`\n[doc-size] bytes per day by field (heavy, 500-char notes)\n  normal day: ${JSON.stringify(f.normal)}\n  excused day: ${JSON.stringify(f.excused)}`);
    const r = docSizes(light);
    report("lighter 5 y · 120-char notes · tools pruned", r, 5);
    // Since 1 Jan 2027 each field of a day carries its own merge stamp (store.markKey: a sunnah chip's value is when it
    // was ticked, a deed has t), so two phones never undo each other's logs: ~+130 KB a year for this user, who logs
    // every sunnah chip and ten deeds every day. One document for the whole year is then over the budget, so cloud.js
    // writes it in halves (yearDocs, below: each under 700 KB); a normal user stays far below in one document.
    expect(r.maxYearBytes).toBeLessThan(800 * 1024);
    for (const d of yearDocs(light.days)) expect(byteSize(d.json)).toBeLessThan(BUDGET);
  });

  it("year documents stay under Firestore's 1 MiB with a 500-char note every day", () => {
    expect(docSizes(heavy).maxYearBytes).toBeLessThan(MiB);
  });

  // Found 24 Dec 2026: every day fully logged with a 500-char mixed English / Arabic note is ~826 KB a year as one
  // document. cloud.js now splits such a year into halves (yearDocs), so each document written stays under budget.
  it("year documents as written stay under 700 KB with a 500-char note every day (split into halves)", () => {
    expect(docSizes(heavy).maxYearBytes).toBeGreaterThan(BUDGET); // one document per year would not
    const ids = yearDocs(heavy.days).map(d => d.id);
    expect(ids).toContain("2026-2");
    console.log(`
[doc-size] heavy 5 y written as: ${ids.join(", ")} · biggest ${kb(maxWritten(heavy))}`);
    expect(maxWritten(heavy)).toBeLessThanOrEqual(DOC_WARN_BYTES);
  });

  // day.note has no length limit: 2000 characters a day is ~1.54 MB a year, which Firestore would refuse as one
  // document. Split into halves (or months), every document written fits.
  it("year documents as written stay under 700 KB with a 2000-char note every day (split)", () => {
    const r = docSizes(extreme);
    report("extreme 10 y · 2000-char notes · tool history as synced (never pruned)", r, 10);
    expect(r.maxYearBytes).toBeGreaterThan(MiB);
    console.log(`
[doc-size] extreme written as ${yearDocs(extreme.days).length} documents · biggest ${kb(maxWritten(extreme))}`);
    expect(maxWritten(extreme)).toBeLessThanOrEqual(DOC_WARN_BYTES);
  });

  // BY DESIGN (merge alone): the readers prune S.tools.adhkar / afterSalah / durud / manzil / read and hizb.weeks, but
  // store.mergeTools joins both copies' maps on every sync, so the keys pruned here come straight back from the cloud
  // copy. The merge can't tell a key the other phone pruned from one it hasn't synced yet, so this stays: cloud.js cuts
  // the maps right after the merge instead (cloud-docs.trimTools, next test). Kept as it.fails to show the merge alone.
  it.fails("pruned tool days stay pruned across cloud syncs (KNOWN: mergeTools brings them back)", () => {
    let S = store.defaultState(new Date(2026, 0, 1)), remote = null;
    S.profile.onboarded = true;
    S.settings.location = { lat: 51.51, lng: -0.13, label: "London", source: "city" };
    for (let i = 0; i < 100; i++) {
      const now = new Date(2026, 0, 1 + i, 22, 0);
      setReadDone(S, "mulk", true, now);
      S.updatedAt = now.getTime();
      if (remote) S = store.mergeStates(S, remote); // doSync: merge with the cloud copy
      remote = JSON.parse(JSON.stringify(S)); // ...and push the result
    }
    console.log(`\n[doc-size] tools.read days after 100 synced days: ${Object.keys(S.tools.read).length} (prune keeps ${PRUNE_LIMITS.read})`);
    expect(Object.keys(S.tools.read).length).toBeLessThanOrEqual(PRUNE_LIMITS.read);
  });

  // The fix: doSync runs trimTools on the merged state (src/cloud.js). It copies every counted reading into the day log
  // (store.backfillReads) and then cuts the maps to what the readers keep, so they stay pruned and nothing is lost.
  it("pruned tool days stay pruned across cloud syncs once trimTools runs after the merge (as cloud.js does)", () => {
    let S = store.defaultState(new Date(2026, 0, 1)), remote = null;
    S.profile.onboarded = true;
    S.settings.location = { lat: 51.51, lng: -0.13, label: "London", source: "city" };
    for (let i = 0; i < 100; i++) {
      const now = new Date(2026, 0, 1 + i, 22, 0);
      setReadDone(S, "mulk", true, now);
      S.updatedAt = now.getTime();
      if (remote) S = trimTools(store.mergeStates(S, remote), now);
      remote = JSON.parse(JSON.stringify(S));
    }
    console.log(`\n[doc-size] tools.read days after 100 synced days with trimTools: ${Object.keys(S.tools.read).length}`);
    expect(Object.keys(S.tools.read).length).toBeLessThanOrEqual(PRUNE_LIMITS.read);
    // ...and every one of the 100 readings still counts (from day.reads)
    const days = Object.entries(readsByDay(S)).filter(([, ids]) => ids.includes("mulk"));
    expect(days).toHaveLength(100);
  });

  // BY DESIGN (merge alone): because of that, a user who opens every reader every day adds ~555 KB a year to the main
  // document as the merge leaves it (afterSalah ~227, adhkar ~162, read ~63, durud ~57, manzil ~23, hizb ~9): over
  // 1 MiB in under 2 years. cloud.js never uploads that: trimTools runs first (the 5-year test below).
  it.fails("main document under 700 KB with tool history as the merge alone leaves it (KNOWN: ~2.8 MB after 5 years)", () => {
    const r = docSizes(heavy);
    report("heavy 5 y · 500-char notes · tool history as synced (never pruned)", r, 5);
    expect(r.mainBytes).toBeLessThan(BUDGET);
  });

  // cloud.js trims the readers' history after the merge (trimTools): adhkar, afterSalah, read, durud, manzil and the
  // Hizb weeks are cut to what each reader keeps, after store.backfillReads has copied every counted reading into the
  // day log. Nothing in the main document grows with the readers any more.
  it("main document after cloud.js trimTools: adhkar and afterSalah no longer grow; 3 heavy years under 700 KB", () => {
    const r5 = docSizes(trimTools(heavy));
    report("heavy 5 y · tool history as synced, after trimTools", r5, 5, false);
    expect(r5.toolsByKey.adhkar).toBeLessThan(40 * KB);
    expect(r5.toolsByKey.afterSalah).toBeLessThan(20 * KB);
    const r3 = docSizes(trimTools(heavyState({ years: 3, noteLen: 100 })));
    console.log(`
[doc-size] heavy 3 y after trimTools: main ${kb(r3.mainBytes)}`);
    expect(r3.mainBytes).toBeLessThan(BUDGET);
  });

  // Fixed 24 Dec 2026: read / durud / manzil / hizb history kept growing (~150 KB a year; ~896 KB after 5 such years)
  // because Provisions counted from it. Every counted reading is now in the day log (day.reads, durūd too; filled in
  // from the history by store.backfillReads), so trimTools cuts those maps too.
  it("main document under 700 KB after 5 heavy years after trimTools (was ~896 KB)", () => {
    const cut = docSizes(trimTools(heavy, new Date(2026, 11, 31, 12))), all = docSizes(heavy);
    report("heavy 5 y · tool history as synced, after trimTools (read / durud / manzil / hizb cut too)", cut, 5, false);
    expect(cut.mainBytes).toBeLessThan(BUDGET);
    for (const k of ["read", "durud", "manzil", "hizb"]) expect(cut.toolsByKey[k]).toBeLessThan(10 * KB);
    // the year documents carry the readings instead: durūd is the one reading the day log didn't hold yet
    const grow = cut.maxYearBytes - all.maxYearBytes;
    console.log(`  main ${kb(all.mainBytes)} → ${kb(cut.mainBytes)}; biggest year +${kb(grow)} (day.reads.durud)`);
    expect(grow).toBeLessThan(8 * KB);
    expect(maxWritten(trimTools(heavy, new Date(2026, 11, 31, 12)))).toBeLessThanOrEqual(DOC_WARN_BYTES);
  });
});

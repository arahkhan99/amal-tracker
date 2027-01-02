// The backup reminder (src/backup-nudge.js, views/backup-card.js): who sees it, how often, and that its bookkeeping
// stays on this phone.
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import { nudgeDue, hasRecord, recordDays, nudgeInfo, markBackedUp, markShown, markDismissed, nudgeOn, setNudgeOn,
  NUDGE_KEY, MIN_DAYS, GAP, SHOW_DAYS, DAY_MS } from "../src/backup-nudge.js";

function memStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }, _m: m };
}
const NOW = new Date(2027, 0, 1, 12).getTime();
const ago = d => NOW - d * DAY_MS;
const due = (n = {}, o = {}) => nudgeDue({ n, signedIn: false, days: MIN_DAYS, now: NOW, ...o });

describe("nudgeDue", () => {
  it("shows to someone with two weeks of records, no backup and no cloud, and starts a round", () => {
    expect(due()).toEqual({ show: true, start: true });
  });
  it("needs at least MIN_DAYS days of records", () => {
    expect(due({}, { days: MIN_DAYS - 1 }).show).toBe(false);
    expect(due({}, { days: 0 }).show).toBe(false);
  });
  it("never while signed in to cloud backup, or once switched off", () => {
    expect(due({}, { signedIn: true })).toEqual({ show: false, start: false });
    expect(due({ off: true })).toEqual({ show: false, start: false });
  });
  it("a file backup keeps it away for GAP days", () => {
    expect(due({ lastBackup: ago(1) }).show).toBe(false);
    expect(due({ lastBackup: ago(GAP - 1) }).show).toBe(false);
    expect(due({ lastBackup: ago(GAP + 1) })).toEqual({ show: true, start: true });
  });
  it("Not now keeps it away for GAP days", () => {
    expect(due({ shown: ago(2), dismissed: ago(1) }).show).toBe(false);
    expect(due({ shown: ago(GAP + 3), dismissed: ago(GAP + 1) })).toEqual({ show: true, start: true });
  });
  it("a round keeps showing (without restarting) for SHOW_DAYS days, then waits for the next one", () => {
    expect(due({ shown: ago(0) })).toEqual({ show: true, start: false });
    expect(due({ shown: ago(SHOW_DAYS - 0.5) })).toEqual({ show: true, start: false });
    expect(due({ shown: ago(SHOW_DAYS + 1) }).show).toBe(false);
    expect(due({ shown: ago(GAP - 1) }).show).toBe(false);
    expect(due({ shown: ago(GAP) })).toEqual({ show: true, start: true });
  });
  it("at most one round every GAP days", () => {
    let n = {}, rounds = 0;
    for (let d = 0; d < 365; d++) {
      const r = nudgeDue({ n, days: 40, now: NOW + d * DAY_MS });
      if (r.start) { rounds++; n = { ...n, shown: NOW + d * DAY_MS }; }
    }
    expect(rounds).toBe(Math.ceil(365 / GAP));
  });
  it("ignores junk and a clock set back (a time in the future hides it rather than nagging)", () => {
    expect(due({ lastBackup: "x", shown: null, dismissed: NaN })).toEqual({ show: true, start: true });
    expect(due({ shown: NOW + DAY_MS }).show).toBe(false);
    expect(nudgeDue()).toEqual({ show: false, start: false });
  });
});

describe("recordDays", () => {
  it("counts only days with something logged", () => {
    expect(hasRecord({ prayers: {}, amal: {}, note: "" })).toBe(false);
    expect(hasRecord({ prayers: { Fajr: null }, amal: { quran: { done: false } }, note: "  " })).toBe(false);
    expect(hasRecord({ prayers: { Fajr: "ontime" } })).toBe(true);
    expect(hasRecord({ witr: "done" })).toBe(true);
    expect(hasRecord({ amal: { sadaqah: { done: true } } })).toBe(true);
    expect(hasRecord({ note: "hello" })).toBe(true);
    expect(hasRecord({ excused: true })).toBe(true);
    expect(hasRecord(null)).toBe(false);
    expect(recordDays({ a: { prayers: { Fajr: "missed" } }, b: { prayers: {} }, c: { witr: "done" } })).toBe(2);
    expect(recordDays(undefined)).toBe(0);
  });
});

describe("this phone's bookkeeping", () => {
  it("lives in its own zad- key: never in the state, cleared by Reset all data", () => {
    const reset = fs.readFileSync(new URL("../src/reset.js", import.meta.url), "utf8");
    expect(NUDGE_KEY).toMatch(/^zad-/); // reset.js isZadKey: every "zad-" key goes, except KEEP
    expect(reset.match(/export const KEEP = \[[^\]]*\]/)[0]).not.toContain(NUDGE_KEY);
  });
  it("records backups, rounds, Not now and the switch", () => {
    const st = memStorage();
    expect(nudgeInfo(st)).toEqual({});
    expect(nudgeOn(st)).toBe(true);
    markShown(1, st); markDismissed(2, st); markBackedUp(3, st);
    expect(nudgeInfo(st)).toEqual({ shown: 1, dismissed: 2, lastBackup: 3 });
    setNudgeOn(false, st);
    expect(nudgeOn(st)).toBe(false);
    setNudgeOn(true, st);
    expect(nudgeOn(st)).toBe(true);
    expect(nudgeInfo(st).lastBackup).toBe(3);
  });
  it("survives broken or blocked storage", () => {
    const st = memStorage(); st.setItem(NUDGE_KEY, "{not json");
    expect(nudgeInfo(st)).toEqual({});
    const blocked = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } };
    expect(() => markBackedUp(1, blocked)).not.toThrow();
    expect(nudgeOn(blocked)).toBe(true);
  });
});

/* ---------- the card on Today ---------- */
const S = { days: {} };
for (let i = 1; i <= 20; i++) S.days[`2026-12-${String(i).padStart(2, "0")}`] = { prayers: { Fajr: "ontime" }, amal: {}, note: "" };
const A = {}, renders = [];
const cloudState = vi.hoisted(() => ({ available: true, user: null, authKnown: true }));
vi.mock("../src/app.js", () => ({ S, A, render: () => renders.push(1) }));
vi.mock("../src/cloud.js", () => ({ cloud: cloudState }));
globalThis.localStorage = memStorage();
const { backupCard } = await import("../src/views/backup-card.js");

describe("backupCard", () => {
  beforeEach(() => { globalThis.localStorage = memStorage(); Object.assign(cloudState, { available: true, user: null, authKnown: true }); renders.length = 0; });
  it("draws one line, Back up, Not now and the cloud link, and starts a round", () => {
    const h = backupCard(NOW);
    expect(h).toContain("Keep a copy of your records?");
    expect(h).toContain("A.bkBackUp()");
    expect(h).toContain("A.bkNotNow()");
    expect(h).toContain("A.cloudSheet()");
    expect(nudgeInfo().shown).toBe(NOW);
    expect(backupCard(NOW + 3600000)).toContain("zt-bk"); // the same round, still showing
    expect(nudgeInfo().shown).toBe(NOW);
  });
  it("no cloud link where cloud backup isn't available", () => {
    cloudState.available = false;
    expect(backupCard(NOW)).not.toContain("A.cloudSheet()");
  });
  it("hidden while signed in, and until the sign-in state is known", () => {
    cloudState.user = { email: "a@b.c" };
    expect(backupCard(NOW)).toBe("");
    cloudState.user = null; cloudState.authKnown = false;
    expect(backupCard(NOW)).toBe("");
    expect(nudgeInfo().shown).toBeUndefined(); // no round used up
  });
  it("Not now hides it for a month", () => {
    backupCard(NOW);
    A.bkNotNow();
    expect(renders.length).toBe(1);
    expect(backupCard(Date.now() + DAY_MS)).toBe("");
  });
  it("Back up runs the file backup and redraws only when it finished", async () => {
    A.backup = async () => false;
    await A.bkBackUp();
    expect(renders.length).toBe(0);
    A.backup = async () => { markBackedUp(); return true; };
    await A.bkBackUp();
    expect(renders.length).toBe(1);
    expect(backupCard(Date.now())).toBe("");
  });
});

describe("the hooks", () => {
  const settings = fs.readFileSync(new URL("../src/views/settings.js", import.meta.url), "utf8");
  it("Back up to a file records a finished backup (not a cancelled one)", () => {
    const fn = settings.slice(settings.indexOf("A.backup = async"), settings.indexOf("A.backupNudgeToggle"));
    expect(fn).toMatch(/catch \(e\) \{ toast\(T\.backupCancelled\); return false; \}\s*markBackedUp\(\);/);
  });
  it("Privacy & data has the Backup reminder switch", () => {
    expect(settings).toContain("BACKUP_NUDGE.setting");
    expect(settings).toContain("A.backupNudgeToggle()");
  });
});

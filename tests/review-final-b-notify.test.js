// Final merge review (1 Jan 2027), the reminder findings: the tasbīh reminder after midnight (3), no Ramadan reminders
// for the hidden preview's pretend dates (6), no "Log today's fast" on an excused day (7), and a Ramadan day logged
// fasted counting for a Fast goal (14). Chicago (the test machine's zone, vite.config.js).
import { describe, it, expect, beforeEach } from "vitest";
import * as store from "../src/store.js";
import * as tb from "../src/tasbih.js";
import * as GD from "../src/goals-data.js";
import * as GL from "../src/goals.js";
import { tasbihReminders, planNotifications, RAMADAN_IDS, TASBIH_REMINDER_BASE } from "../src/notify.js";
import { setPreviewShift, previewShiftFor, ramadanInfo } from "../src/ramadan.js";
import { setHijriSource } from "../src/hijri.js";
import { NOTIFY, RAMADAN } from "../src/strings.js";

const PLACE = { location: { lat: 41.88, lng: -87.63 }, method: "NorthAmerica", madhhab: "hanafi", asr: "hanafi" };
function fresh(extra = {}) {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true;
  Object.assign(S.settings, PLACE, { prayerAlerts: false, preQada: false, evening: false, seerahNotify: false, makeupNudge: false }, extra);
  return S;
}
const isRamadanId = n => n.id >= RAMADAN_IDS.suhoor && n.id < RAMADAN_IDS.fitr + 100;

beforeEach(() => { setPreviewShift(0); setHijriSource(() => ({ method: "umalqura" })); });

describe("the tasbīh reminder after midnight (finding 3)", () => {
  it("a set done late last night (still yesterday's tasbīh day) keeps today's reminder", () => {
    const S = fresh();
    tb.setSettings(S, { remind: "21:30" });
    for (let i = 0; i < 100; i++) tb.tap(S, "fatimah", { key: "2026-11-19", now: new Date(2026, 10, 19, 23, 0).getTime() + i });
    const now = new Date(2026, 10, 20, 0, 30); // 00:30, before Fajr: the tasbīh day is still 19 Nov
    expect(tb.dayKey(S, now)).toBe("2026-11-19");
    const l = tasbihReminders(S, now);
    expect(l[0]).toMatchObject({ id: TASBIH_REMINDER_BASE });
    expect(l[0].at).toEqual(new Date(2026, 10, 20, 21, 30));
    expect(l).toHaveLength(7);
  });
  it("a set done today (after Fajr) still takes today's reminder away, and only today's", () => {
    const S = fresh();
    tb.setSettings(S, { remind: "21:30" });
    for (let i = 0; i < 100; i++) tb.tap(S, "fatimah", { key: "2026-11-20", now: new Date(2026, 10, 20, 9, 0).getTime() + i });
    const l = tasbihReminders(S, new Date(2026, 10, 20, 12, 0));
    expect(l).toHaveLength(6);
    expect(l[0].at).toEqual(new Date(2026, 10, 21, 21, 30));
  });
});

describe("the hidden Ramadan preview (finding 6)", () => {
  it("plans no Ramadan reminders (nor the fast check-in) for pretend dates", () => {
    const S = fresh({ evening: true });
    S.settings.ramadan = { suhoorAlert: true, iftarAlert: true, oddNights: true };
    const now = new Date(2027, 0, 10, 12, 0); // not Ramadan
    expect(ramadanInfo("2027-01-10")).toBeFalsy();
    setPreviewShift(previewShiftFor(12, now)); // pretend it is day 12
    expect(ramadanInfo("2027-01-10")?.day).toBe(12);
    const l = planNotifications(S, now);
    expect(l.filter(isRamadanId)).toEqual([]);
    expect(l.find(n => n.id === 3000)?.body).toBe(NOTIFY.eveningBody);
  });
  it("without the preview a real Ramadan day still has them", () => {
    const S = fresh({ evening: true });
    S.settings.ramadan = { suhoorAlert: true, iftarAlert: true, oddNights: true };
    const l = planNotifications(S, new Date(2027, 1, 19, 12, 0)); // day 12
    expect(l.filter(isRamadanId).length).toBeGreaterThan(0);
    expect(l.find(n => n.id === 3000)?.body).toBe(RAMADAN.eveningFastBody);
  });
});

describe("the evening check-in on an excused Ramadan day (finding 7)", () => {
  it("excused mode (the day not flagged yet) or a flagged day: the usual check-in, not the fast one", () => {
    const S = fresh({ evening: true });
    const now = new Date(2027, 1, 19, 12, 0); // day 12
    S.excusedMode = { since: "2027-02-19" };
    const a = planNotifications(S, now).find(n => n.id === 3000);
    expect(a?.body).not.toBe(RAMADAN.eveningFastBody);
    for (let i = 1; i < 7; i++) expect(planNotifications(S, now).find(n => n.id === 3000 + i)?.body).not.toBe(RAMADAN.eveningFastBody);
    const T = fresh({ evening: true });
    store.ensureDay(T, "2027-02-19").excused = true; // flagged, no fast logged
    expect(planNotifications(T, now).find(n => n.id === 3000)?.body).not.toBe(RAMADAN.eveningFastBody);
  });
});

describe("a Ramadan day logged fasted counts for a Fast goal (finding 14)", () => {
  it("the day is met, and the goal's reminder doesn't come that day", () => {
    const S = fresh();
    const key = "2027-02-19", now = new Date(2027, 1, 19, 12, 0);
    const g = GD.addGoal(S, { src: "fast", n: 1, per: "day", rem: "20:00" }, "2027-02-01", now.getTime());
    expect(GL.dayResult(S, g, key, key).state).not.toBe("met");
    expect(GL.goalReminders(S, now, 1)).toHaveLength(1);
    expect(store.setFast(S, key, "fasted", null, now)).toBe(true);
    expect(GL.dayResult(S, g, key, key).state).toBe("met");
    expect(GL.goalReminders(S, now, 1)).toEqual([]);
    // not fasting doesn't count
    store.setFast(S, key, "notFasting", "travel", now);
    expect(GL.dayResult(S, g, key, key).state).not.toBe("met");
  });
});

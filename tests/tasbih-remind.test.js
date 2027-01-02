// The tasbīḥ counter's daily reminder (1 Jan 2027): settings.tasbih.remind "HH:MM", planned by src/notify.js
// (tasbihReminders, ids 8000+) with the other reminders; a tap opens the counter (extra.open).
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import * as tb from "../src/tasbih.js";
import { tasbihReminders, planNotifications, pluginNotification, TASBIH_REMINDER_BASE } from "../src/notify.js";

const PLACE = { location: { lat: 41.88, lng: -87.63 }, method: "NorthAmerica", madhhab: "hanafi", asr: "hanafi" };
function fresh() {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true;
  Object.assign(S.settings, PLACE, { prayerAlerts: false, preQada: false, evening: false, seerahNotify: false, makeupNudge: false });
  return S;
}
const NOW = new Date(2026, 10, 19, 15, 0), KEY = "2026-11-19";

describe("the tasbīḥ reminder", () => {
  it("off by default; the time is cleaned", () => {
    expect(tb.settingsOf({}).remind).toBeNull();
    for (const bad of ["9:30", "24:00", "21:60", 2130, "21:30 ", null]) expect(tb.settingsOf({ settings: { tasbih: { remind: bad } } }).remind).toBeNull();
    expect(tb.settingsOf({ settings: { tasbih: { remind: "06:05" } } }).remind).toBe("06:05");
    expect(tasbihReminders(fresh(), NOW)).toEqual([]);
  });
  it("one a day at the time for a week, from today if still to come; a tap opens the counter", () => {
    const S = fresh();
    tb.setSettings(S, { remind: "21:30" });
    const l = tasbihReminders(S, NOW);
    expect(l).toHaveLength(7);
    expect(l[0]).toMatchObject({ id: TASBIH_REMINDER_BASE, title: "Tasbīḥ", open: "tasbih" });
    expect(l[0].at).toEqual(new Date(2026, 10, 19, 21, 30));
    expect(l[6].at).toEqual(new Date(2026, 10, 25, 21, 30));
    expect(new Set(l.map(n => n.id)).size).toBe(7);
    tb.setSettings(S, { remind: "09:00" }); // already past today: from tomorrow
    const m = tasbihReminders(S, NOW);
    expect(m).toHaveLength(6);
    expect(m[0]).toMatchObject({ id: TASBIH_REMINDER_BASE + 1 });
    expect(planNotifications(S, NOW).filter(n => n.open === "tasbih")).toHaveLength(6);
    const p = pluginNotification(l[0], "zad-prayer-m", false);
    expect(p).toMatchObject({ id: 8000, title: "Tasbīḥ", extra: { open: "tasbih" } });
    expect(p.actionTypeId).toBeUndefined();
  });
  it("none today once a set is done today; none while the Adhkār tool is hidden", () => {
    const S = fresh();
    tb.setSettings(S, { remind: "21:30" });
    for (let i = 0; i < 100; i++) tb.tap(S, "fatimah", { key: KEY, now: 1e12 + i });
    const l = tasbihReminders(S, NOW);
    expect(l).toHaveLength(6);
    expect(l[0].at).toEqual(new Date(2026, 10, 20, 21, 30));
    S.settings.hiddenTools = ["adhkar"];
    expect(tasbihReminders(S, NOW)).toEqual([]);
  });
});

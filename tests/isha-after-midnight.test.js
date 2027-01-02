// Review A4 / A10 (1 Jan 2027): at high latitudes in summer ʿIshāʾ can begin after local midnight. Between midnight
// and that ʿIshāʾ it is still last night's Maghrib (not last night's ʿIshāʾ, which hasn't begun), the next prayer is
// that ʿIshāʾ (not this morning's Fajr), and ʿIshāʾ has no "best before" when the middle of the night comes first.
// The widgets (widgets.js widgetModel, mirrored in WidgetModel.java / .swift), the Today focus, Siri's target and the
// "after salah" reader all follow. Place: 55° N, 90° W (Hudson Bay, in the test's Central time zone), MWL, the literal
// Nearest day rule (settings.highLat "nearest"; the default, the nearest normal night, keeps ʿIshāʾ before the middle
// of the night): ʿIshāʾ of 21 June 2027 begins at 01:07 on 22 June, the next Fajr at 01:35.
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import { timesFor, currentWindow, nextPrayer, startedPrayers, ishaBestBefore, notStarted } from "../src/times.js";
import { buildSnapshot, widgetModel } from "../src/widgets.js";
import { nowFocus, todayFocus } from "../src/today.js";
import { voiceTarget, voiceDecision } from "../src/voice.js";
import { dkey } from "../src/util.js";

const JUN21 = new Date(2027, 5, 21), Y = "2027-06-21";
const fresh = () => {
  const S = store.defaultState(JUN21);
  S.createdKey = "2027-06-01"; S.profile.onboarded = true;
  S.settings.location = { lat: 55, lng: -90, label: "Hudson Bay", source: "city" };
  S.settings.method = "MuslimWorldLeague";
  S.settings.highLat = "nearest";
  return S;
};
const S0 = fresh(), T = timesFor(JUN21, S0.settings), ISHA = T.Isha, FAJR = timesFor(new Date(2027, 5, 22), S0.settings).Fajr;
const before = new Date(+ISHA - 10 * 60000), after = new Date(+ISHA + 5 * 60000);

describe("ʿIshāʾ after midnight", () => {
  it("the fixture: ʿIshāʾ of 21 June begins after midnight, before the next Fajr", () => {
    expect(dkey(ISHA)).toBe("2027-06-22");
    expect(ISHA.getHours()).toBe(1);
    expect(FAJR > ISHA).toBe(true);
    expect(dkey(before)).toBe("2027-06-22");
  });

  it("times: last night's Maghrib is current until its ʿIshāʾ begins; the next prayer is that ʿIshāʾ", () => {
    const S = fresh();
    expect(currentWindow(before, S.settings)).toMatchObject({ p: "Maghrib", end: ISHA });
    expect(dkey(currentWindow(before, S.settings).date)).toBe(Y);
    const nx = nextPrayer(before, S.settings);
    expect(nx).toMatchObject({ p: "Isha", time: ISHA, tomorrow: false });
    expect(dkey(nx.date)).toBe(Y);
    expect(startedPrayers(JUN21, before, S.settings)).toEqual(["Fajr", "Dhuhr", "Asr", "Maghrib"]);
    expect(notStarted(JUN21, "Isha", S.settings, before)).toBe(true);
    // once it begins: last night's ʿIshāʾ until Fajr, as before
    expect(currentWindow(after, S.settings)).toMatchObject({ p: "Isha", end: FAJR });
    expect(dkey(currentWindow(after, S.settings).date)).toBe(Y);
    expect(startedPrayers(JUN21, after, S.settings)).toContain("Isha");
    expect(nextPrayer(after, S.settings).p).toBe("Fajr");
    expect(dkey(nextPrayer(after, S.settings).date)).toBe("2027-06-22");
  });

  it("no 'best before' when the middle of the night comes before ʿIshāʾ (review A10)", () => {
    const S = fresh();
    expect(ishaBestBefore(JUN21, S.settings)).toBe(null);
    S.settings.highLat = "auto"; // one-seventh: ʿIshāʾ 22:40, well before the middle of the night
    expect(ishaBestBefore(JUN21, S.settings) > timesFor(JUN21, S.settings).Isha).toBe(true);
  });

  it("Today: last night's Maghrib is open (focus), then its ʿIshāʾ; the 'next' is dated to its own day", () => {
    const S = fresh();
    expect(nowFocus(S, before)).toMatchObject({ kind: "open", p: "Maghrib", key: Y });
    store.setPrayer(S, Y, "Maghrib", "ontime", before);
    expect(nowFocus(S, before)).toMatchObject({ kind: "next", p: "Isha", key: Y, tomorrow: false });
    expect(todayFocus(S, before)).toMatchObject({ kind: "next", p: "Isha", key: Y });
    expect(nowFocus(S, after)).toMatchObject({ kind: "open", p: "Isha", key: Y });
  });

  it("the widgets: Maghrib with its buttons until ʿIshāʾ begins, the next being that ʿIshāʾ; then ʿIshāʾ, no 'to middle of night'", () => {
    const S = fresh(), snap = buildSnapshot(S, before);
    expect(snap.days[0].ishaBest).toBeUndefined(); // none (A10)
    const m = widgetModel(snap, +before);
    expect(m.mode).toBe("now");
    expect(m.focus).toMatchObject({ p: "Maghrib", date: Y, end: +ISHA });
    expect(m.logTarget).toEqual({ p: "Maghrib", date: Y });
    expect(m.next).toMatchObject({ p: "Isha", time: +ISHA });
    const m2 = widgetModel(snap, +after);
    expect(m2.focus).toMatchObject({ p: "Isha", date: Y, end: +FAJR });
    expect(m2.countdownLabel).not.toContain("middle of night");
    // Maghrib logged: the widget moves on to the next prayer, last night's ʿIshāʾ
    store.setPrayer(S, Y, "Maghrib", "ontime", before);
    const m3 = widgetModel(buildSnapshot(S, before), +before);
    expect(m3.mode).toBe("next");
    expect(m3.focus).toMatchObject({ p: "Isha", date: Y });
  });

  it("Siri: 'Log Maghrib' and 'log my prayer' at that hour log last night's Maghrib; ʿIshāʾ hasn't begun yet", () => {
    const S = fresh();
    expect(dkey(voiceTarget(S, "Maghrib", before).date)).toBe(Y);
    expect(dkey(voiceTarget(S, null, before).date)).toBe(Y);
    expect(voiceDecision(S, { prayer: "Maghrib" }, before)).toMatchObject({ ok: true, p: "Maghrib", date: Y });
    expect(voiceDecision(S, { prayer: "Isha" }, before)).toMatchObject({ ok: false, reason: "notStarted", date: Y });
  });
});

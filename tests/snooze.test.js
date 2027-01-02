// Snooze on the prayer reminders (Batch B, 8 Dec 2026; its length chosen in Settings since 24 Dec 2026, see
// snooze-length.test.js): which reminders offer it, what the native side is handed (extra.snooze), the reserved snooze ids, the reminder map that cancels a snoozed reminder on a one-tap log,
// and a reschedule keeping a pending snooze (src/notify.js). The native halves: widget/ReminderSnooze.java (Android)
// and ZadSnooze in ios/App/App/ZadWidgetsPlugin.swift (iOS).
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import { timesFor, windowEnd } from "../src/times.js";
import { dkey, addDays, PRAYERS } from "../src/util.js";
import {
  planNotifications, pluginNotification, reminderMap, snoozeSlots, snoozesToKeep, snoozeId, isSnoozeId, canSnooze,
  actionTypes, actionTypeFor, actionLog, actionEntry, ACTION_TYPES, NOTIFY_ACTION, SNOOZE, SNOOZE_MINS, snoozeMinOf,
  snoozeTypes, deliveredFor,
} from "../src/notify.js";

const DAY = new Date(2026, 11, 8);
const KEY = "2026-12-08";
const fresh = () => {
  const S = store.defaultState(DAY);
  S.createdKey = "2026-12-01";
  S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  S.settings.prayerAlerts = true;
  S.settings.preQada = true;
  return S;
};
const early = new Date(2026, 11, 8, 0, 5);
const MIN = 60000;

describe("the buttons", () => {
  it("prayer-time: Jamāʿah · On time · Snooze 10 min (sisters On time · Snooze); before-it-ends: On time · Snooze", () => {
    const types = Object.fromEntries(actionTypes().map(t => [t.id, t.actions]));
    expect(NOTIFY_ACTION.snooze(10)).toBe("Snooze 10 min");
    // 31 Dec 2026: "In congregation" was too long on the notification bar; it still logs congregation
    expect(types[ACTION_TYPES.ms].map(a => a.title)).toEqual(["Jamāʿah", "On time", "Snooze 10 min"]);
    expect(types[ACTION_TYPES.ms].map(a => a.id)).toEqual(["congregation", "ontime", "snooze"]);
    expect(types[ACTION_TYPES.fs].map(a => a.title)).toEqual(["On time", "Snooze 10 min"]);
    // 24 Dec 2026: the before-it-ends reminder has On time too (everyone: no In congregation near the end)
    expect(types[ACTION_TYPES.pres].map(a => a.title)).toEqual(["On time", "Snooze 10 min"]);
    expect(types[ACTION_TYPES.pre].map(a => a.title)).toEqual(["On time"]);
    // the old types stay as they were (used once no snooze fits)
    expect(types[ACTION_TYPES.m].map(a => a.id)).toEqual(["congregation", "ontime"]);
    expect(types[ACTION_TYPES.f].map(a => a.id)).toEqual(["ontime"]);
    // 10 min keeps the ids reminders already posted by an older version use
    expect(snoozeTypes(10)).toEqual({ ms: "zad-prayer-m-s", fs: "zad-prayer-f-s", pres: "zad-pre-s", js: "zad-jumuah-s" });
    // Jumuʿah: Jumuʿah (logs congregation) · Prayed Zuhr (logs on time), Snooze while one fits
    expect(types[ACTION_TYPES.js].map(a => a.title)).toEqual(["Jumuʿah", "Prayed Zuhr", "Snooze 10 min"]);
    expect(types[ACTION_TYPES.js].map(a => a.id)).toEqual(["congregation", "ontime", "snooze"]);
    expect(types[ACTION_TYPES.j].map(a => [a.id, a.title])).toEqual([["congregation", "Jumuʿah"], ["ontime", "Prayed Zuhr"]]);
    // No button opens the app (31 Dec 2026: logging neither; it is queued natively). Android shows at most 3 buttons.
    for (const t of Object.values(types)) {
      expect(t.length).toBeLessThanOrEqual(3);
      for (const a of t) expect(a.foreground).toBe(false);
    }
  });

  it("a Snooze tap logs nothing", () => {
    const n = { id: 1002, extra: { p: "Asr", date: KEY } };
    expect(actionLog({ actionId: "snooze", notification: n })).toBe(null);
    expect(actionEntry({ actionId: "snooze", notification: n }, new Date(2026, 11, 8, 15))).toBe(null);
  });
});

describe("when Snooze is offered (never past the prayer's end)", () => {
  it("only while 10 more minutes still end at least 5 minutes before the window does", () => {
    const end = new Date(2026, 11, 8, 16, 0);
    expect(canSnooze(new Date(+end - 15 * MIN), end)).toBe(true);
    expect(canSnooze(new Date(+end - 15 * MIN + 1000), end)).toBe(false);
    expect(canSnooze(new Date(+end - 60 * MIN), end)).toBe(true);
    expect(SNOOZE).toMatchObject({ min: 10, marginMin: 5 });
  });

  it("prayer-time reminders offer it (their windows are long); brothers and sisters get their own set", () => {
    const S = fresh();
    const plan = planNotifications(S, early);
    const asr = plan.find(n => n.id === 1002);
    expect(asr.snooze).toBe(true);
    const t = timesFor(DAY, S.settings);
    expect(asr.end).toBe(+windowEnd(DAY, "Asr", S.settings, t));
    const m = pluginNotification(asr, actionTypeFor(S), true);
    expect(m.actionTypeId).toBe(ACTION_TYPES.ms);
    expect(m.extra).toMatchObject({ p: "Asr", date: KEY, snooze: { id: snoozeId(KEY, "Asr"), end: asr.end, ms: 600000, margin: 300000, alt: ACTION_TYPES.m } });
    store.applyGender(S, "f", { todayKey: KEY }, DAY);
    const f = pluginNotification(asr, actionTypeFor(S), true);
    expect(f.actionTypeId).toBe(ACTION_TYPES.fs);
    expect(f.extra.snooze.alt).toBe(ACTION_TYPES.f);
  });

  it("a prayer-time reminder too close to its end gets the plain buttons and nothing to snooze", () => {
    const S = fresh();
    const asr = { ...planNotifications(S, early).find(n => n.id === 1002) };
    asr.snooze = canSnooze(new Date(asr.end - 12 * MIN), asr.end);
    const out = pluginNotification(asr, ACTION_TYPES.m, true);
    expect(out.actionTypeId).toBe(ACTION_TYPES.m);
    expect(out.extra).toMatchObject({ p: "Asr", date: KEY });
  });

  it("before-it-ends: at 15 and 30 min it can be snoozed once more (5 min before the end); at 5 and 10 min not, but it still has On time", () => {
    const S = fresh();
    for (const [lead, offered] of [[5, false], [10, false], [15, true], [30, true]]) {
      S.settings.leadMin = lead;
      const pre = planNotifications(S, early).find(n => n.id === 2002);
      expect(pre.snooze, `lead ${lead}`).toBe(offered);
      for (const typeId of [ACTION_TYPES.m, ACTION_TYPES.f]) { // brothers and sisters alike
        const out = pluginNotification(pre, typeId, true);
        // On time logs this prayer on this day (actionLog reads extra.p / extra.date)
        expect(actionLog({ actionId: "ontime", notification: out })).toEqual({ date: KEY, p: "Asr", status: "ontime" });
        expect(actionLog({ actionId: "congregation", notification: { ...out, extra: undefined } })).toBe(null);
        if (!offered) {
          expect(out.actionTypeId).toBe(ACTION_TYPES.pre);
          expect(out.extra).toMatchObject({ p: "Asr", date: KEY });
          continue;
        }
        expect(out.actionTypeId).toBe(ACTION_TYPES.pres);
        // its snoozed copy says how long is left again ("{m}" is filled in on the phone) and keeps On time; once no
        // further snooze fits, On time alone (alt)
        expect(out.extra.snooze).toMatchObject({ id: snoozeId(KEY, "Asr"), alt: ACTION_TYPES.pre, title: "ʿAsr window ends in {m} min" });
        expect(out.title).toBe(`ʿAsr window ends in ${lead} min`);
      }
    }
  });

  it("the tap rule the native code applies (mirrored here): the earlier of now + 10 min and 5 min before the end", () => {
    const at = (now, end) => Math.min(now + SNOOZE.min * MIN, end - SNOOZE.marginMin * MIN);
    const end = +new Date(2026, 11, 8, 16, 0);
    expect(at(end - 60 * MIN, end)).toBe(end - 50 * MIN); // plenty of time: 10 minutes later
    expect(at(end - 12 * MIN, end)).toBe(end - 5 * MIN); // tapped late: 5 minutes before the end
    expect(at(end - 6 * MIN, end) - (end - 6 * MIN)).toBe(MIN); // the last moment a snooze is still made (1 min lead)
  });
});

describe("snooze ids (6000-6999 reserved)", () => {
  it("one per prayer and day, 6000-6499, distinct for 50 days, and never a planned id", () => {
    const seen = new Set();
    for (let d = 0; d < 50; d++) for (const p of PRAYERS) {
      const id = snoozeId(dkey(addDays(DAY, d)), p);
      expect(isSnoozeId(id)).toBe(true);
      expect(id).toBeLessThan(6500);
      seen.add(id);
    }
    expect(seen.size).toBe(250);
    expect(snoozeId(dkey(addDays(DAY, 50)), "Asr")).toBe(snoozeId(KEY, "Asr"));
    const S = fresh(); S.settings.makeupNudge = true;
    expect(planNotifications(S, early).every(n => !isSnoozeId(n.id))).toBe(true);
  });
});

describe("cancelled with the prayer's other reminders (widget, tile, Siri: the reminder map)", () => {
  it("every unlogged prayer still open has its snooze id in the map, even with no reminder left to come", () => {
    const S = fresh();
    const t = timesFor(DAY, S.settings);
    const now = new Date(+t.Asr + 5 * MIN); // ʿAsr began: its 'time' reminder is gone from the plan
    S.settings.preQada = false;
    const plan = planNotifications(S, now), slots = snoozeSlots(S, now);
    expect(plan.some(n => n.log?.p === "Asr" && n.log.date === KEY)).toBe(false);
    const map = reminderMap(plan, slots);
    expect(map[`${KEY}|Asr`]).toEqual([snoozeId(KEY, "Asr")]);
    // prayers whose window has ended have none
    expect(map[`${KEY}|Fajr`]).toBeUndefined();
    expect(map[`${KEY}|Dhuhr`]).toBeUndefined();
  });

  it("last night's ʿIshāʾ is open until Fajr, so its snooze is in the map after midnight", () => {
    const S = fresh();
    const map = reminderMap(planNotifications(S, early), snoozeSlots(S, early));
    const y = dkey(addDays(DAY, -1));
    // its "ends in 15 min" (slot 7: yesterday, review A1) is still to come, and its snooze may exist
    expect(map[`${y}|Isha`]).toEqual([2074, snoozeId(y, "Isha")]);
    // and with its planned reminders, without duplicates
    expect(map[`${KEY}|Asr`]).toEqual([1002, 2002, snoozeId(KEY, "Asr")]);
  });

  it("once logged, the prayer leaves the map (a pending snooze is no longer kept, and a stale tap re-posts nothing)", () => {
    const S = fresh();
    store.setPrayer(S, KEY, "Asr", "ontime", early);
    const map = reminderMap(planNotifications(S, early), snoozeSlots(S, early));
    expect(map[`${KEY}|Asr`]).toBeUndefined();
  });
});

describe("a reschedule keeps a pending snooze (and only that)", () => {
  const S0 = fresh();
  const t = timesFor(DAY, S0.settings);
  const now = new Date(+t.Asr + 3 * MIN);
  const sid = snoozeId(KEY, "Asr");
  // what LocalNotifications.getPending() gives: the snoozed copy carries the plugin JSON's extra
  const pending = () => [
    { id: sid, extra: { p: "Asr", date: KEY, snooze: { id: sid } } },
    { id: 2002, extra: { p: "Asr", date: KEY } },
    { id: 1013 },
    { id: 3000 },
  ];

  it("kept while the prayer is unlogged and open; the plan never makes another one", () => {
    const S = fresh();
    const keep = snoozesToKeep(pending(), snoozeSlots(S, now));
    expect(keep.map(n => n.id)).toEqual([sid]);
    const plan = planNotifications(S, now);
    expect(plan.some(n => n.id === sid)).toBe(false);
    expect(new Set([...plan.map(n => n.id), ...keep.map(n => n.id)]).size).toBe(plan.length + 1);
  });

  it("dropped once the prayer is logged in the app", () => {
    const S = fresh();
    store.setPrayer(S, KEY, "Asr", "congregation", now);
    expect(snoozesToKeep(pending(), snoozeSlots(S, now))).toEqual([]);
  });

  it("dropped once the window has ended", () => {
    const S = fresh();
    const after = new Date(+windowEnd(DAY, "Asr", S.settings, t) + MIN);
    expect(snoozesToKeep(pending(), snoozeSlots(S, after))).toEqual([]);
  });

  it("an id that only matches another day's prayer (50 days on) isn't kept", () => {
    const S = fresh();
    const other = dkey(addDays(DAY, -50));
    expect(snoozesToKeep([{ id: sid, extra: { p: "Asr", date: other } }], snoozeSlots(S, now))).toEqual([]);
    expect(snoozesToKeep([{ id: sid }], snoozeSlots(S, now))).toEqual([]);
    expect(snoozesToKeep(undefined, snoozeSlots(S, now))).toEqual([]);
  });
});

describe("On time on the before-it-ends reminder (24 Dec 2026) goes the prayer-time one's way", () => {
  it("logs the prayer on time through the pending-log rules; an excused day has no such reminder", async () => {
    const { applyPendingLogs } = await import("../src/pending.js");
    const S = fresh();
    const end = +windowEnd(DAY, "Asr", S.settings, timesFor(DAY, S.settings));
    const pre = planNotifications(S, early).find(n => n.id === 2002);
    const n = pluginNotification(pre, actionTypeFor(S), true);
    const now = new Date(end - 10 * MIN);
    const entry = actionEntry({ actionId: "ontime", notification: n }, now);
    expect(entry).toMatchObject({ id: `notif:2002:${KEY}:Asr:ontime`, date: KEY, prayer: "Asr", status: "ontime", src: "notif" });
    expect(applyPendingLogs(S, [entry], { now }).applied).toEqual([entry.id]);
    expect(store.statusOf(S.days[KEY], "Asr")).toBe("ontime");
    // its snoozed copy is the same notification under another id: the same log
    const copy = actionEntry({ actionId: "ontime", notification: { ...n, id: snoozeId(KEY, "Asr") } }, now);
    expect(copy).toMatchObject({ date: KEY, prayer: "Asr", status: "ontime" });
    // an excused day: no reminder is made, so there is no button (as the prayer-time reminders)
    const E = fresh();
    store.setExcusedDay(E, KEY, true, early);
    expect(planNotifications(E, early).some(x => x.id === 2002 || x.id === 1002)).toBe(false);
  });
});

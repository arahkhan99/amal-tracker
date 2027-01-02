// The snooze length chosen in Settings → Reminders (settings.snoozeMin, 24 Dec 2026), the before-it-ends reminder's
// On time button, and no log buttons on an excused day (src/notify.js). The reschedule part runs notify.js against a
// mocked @capacitor/local-notifications, as the Android app would.
import { describe, it, expect, vi, beforeEach } from "vitest";

const LN = vi.hoisted(() => ({
  checkPermissions: vi.fn(async () => ({ display: "granted" })),
  requestPermissions: vi.fn(async () => ({ display: "granted" })),
  getPending: vi.fn(async () => ({ notifications: [] })),
  cancel: vi.fn(async () => {}),
  schedule: vi.fn(async () => {}),
  registerActionTypes: vi.fn(async () => {}),
  checkExactNotificationSetting: vi.fn(async () => ({ exact_alarm: "granted" })),
  getDeliveredNotifications: vi.fn(async () => ({ notifications: [] })),
  removeDeliveredNotifications: vi.fn(async () => {}),
  listeners: {},
  addListener: vi.fn(async (ev, fn) => { LN.listeners[ev] = fn; }),
}));
const W = vi.hoisted(() => ({ setReminders: vi.fn(async () => {}), armSnooze: vi.fn(async () => {}), snooze: vi.fn(async () => {}) }));
const P = vi.hoisted(() => ({ apply: vi.fn() }));
vi.mock("@capacitor/local-notifications", () => ({ LocalNotifications: LN }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "android", isNativePlatform: () => true }, registerPlugin: () => W }));
vi.mock("../src/platform.js", () => ({ isNative: () => true }));
vi.mock("../src/pending.js", () => ({
  mergePendingLogs: async () => null,
  applyEntriesNow: async (S, entries) => { P.apply(entries); for (const e of entries) store.setPrayer(S, e.date, e.prayer, e.status, new Date(e.at)); return {}; },
}));

import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { dkey, addDays } from "../src/util.js";
import {
  planNotifications, pluginNotification, actionTypes, actionTypeFor, actionLog, canSnooze, snoozeId, snoozeMinOf, snoozeTypes,
  deliveredFor, reschedule, ACTION_TYPES, NOTIFY_ACTION, SNOOZE_MINS,
} from "../src/notify.js";

const DAY = new Date(2026, 11, 8);
const KEY = "2026-12-08";
const MIN = 60000;
const early = new Date(2026, 11, 8, 0, 5);
const fresh = () => {
  const S = store.defaultState(DAY);
  S.createdKey = "2026-12-01";
  S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  S.settings.prayerAlerts = true;
  S.settings.preQada = true;
  return S;
};

describe("the snooze length setting (settings.snoozeMin)", () => {
  it("5, 10, 15, 20 or 30 minutes; 10 when unset or anything else (older saves, a bad sync)", () => {
    expect(SNOOZE_MINS).toEqual([5, 10, 15, 20, 30]);
    expect(snoozeMinOf({})).toBe(10);
    expect(snoozeMinOf(undefined)).toBe(10);
    expect(snoozeMinOf(store.defaultState(DAY).settings)).toBe(10);
    for (const m of SNOOZE_MINS) expect(snoozeMinOf({ snoozeMin: m })).toBe(m);
    expect(snoozeMinOf({ snoozeMin: "15" })).toBe(15);
    for (const bad of [0, 7, 45, -5, "x", null, 10.5]) expect(snoozeMinOf({ snoozeMin: bad })).toBe(10);
  });

  it("every length has its own types, its button titled with it ('Snooze 15 min')", () => {
    const types = Object.fromEntries(actionTypes().map(t => [t.id, t.actions]));
    // 4 without Snooze (m, f, pre, Jumuʿah), the make-up nudge's (no buttons: its hidden-preview text) and 4 per length
    expect(actionTypes()).toHaveLength(5 + 4 * SNOOZE_MINS.length);
    expect(new Set(actionTypes().map(t => t.id)).size).toBe(actionTypes().length);
    for (const m of SNOOZE_MINS) {
      const t = snoozeTypes(m), snz = `Snooze ${m} min`;
      expect(NOTIFY_ACTION.snooze(m)).toBe(snz);
      expect(types[t.ms].map(a => a.title)).toEqual(["Jamāʿah", "On time", snz]);
      expect(types[t.fs].map(a => a.title)).toEqual(["On time", snz]);
      expect(types[t.pres].map(a => a.title)).toEqual(["On time", snz]);
      expect(types[t.js].map(a => a.title)).toEqual(["Jumuʿah", "Prayed Zuhr", snz]);
      if (m !== 10) expect(t).toEqual({ ms: `zad-prayer-m-s${m}`, fs: `zad-prayer-f-s${m}`, pres: `zad-pre-s${m}`, js: `zad-jumuah-s${m}` });
    }
  });

  it("canSnooze: the length still ends at least 5 minutes before the window does", () => {
    const end = new Date(2026, 11, 8, 16, 0);
    for (const m of SNOOZE_MINS) {
      expect(canSnooze(new Date(+end - (m + 5) * MIN), end, m), `${m}`).toBe(true);
      expect(canSnooze(new Date(+end - (m + 5) * MIN + 1000), end, m), `${m}`).toBe(false);
    }
    expect(canSnooze(new Date(+end - 15 * MIN), end)).toBe(true); // no length: 10 min
  });

  it("the reminders carry the chosen length: button type, extra.snooze.ms, and whether a snooze fits", () => {
    for (const m of SNOOZE_MINS) {
      const S = fresh();
      S.settings.snoozeMin = m;
      S.settings.leadMin = 30;
      const plan = planNotifications(S, early);
      const asr = plan.find(n => n.id === 1002), pre = plan.find(n => n.id === 2002);
      expect(asr.snooze).toBe(true);
      const out = pluginNotification(asr, actionTypeFor(S), true);
      expect(out.actionTypeId).toBe(snoozeTypes(m).ms);
      expect(out.extra.snooze).toMatchObject({ ms: m * MIN, margin: 5 * MIN, alt: ACTION_TYPES.m });
      expect(pluginNotification(asr, ACTION_TYPES.f, true).actionTypeId).toBe(snoozeTypes(m).fs);
      // "ends in 30 min": a snooze fits while it ends 5 min before the end, so up to 25 min (not 30)
      expect(pre.snooze, `${m}`).toBe(m <= 25);
      const p = pluginNotification(pre, actionTypeFor(S), true);
      expect(p.actionTypeId).toBe(m <= 25 ? snoozeTypes(m).pres : ACTION_TYPES.pre);
      if (m <= 25) expect(p.extra.snooze.ms).toBe(m * MIN);
      else expect(p.extra).toMatchObject({ p: "Asr", date: KEY });
    }
  });

  it("a reminder made with the old length keeps it: its type (title) and its ms still agree after a change", () => {
    const S = fresh();
    const before = pluginNotification(planNotifications(S, early).find(n => n.id === 1002), ACTION_TYPES.m, true);
    S.settings.snoozeMin = 20;
    const after = pluginNotification(planNotifications(S, early).find(n => n.id === 1002), ACTION_TYPES.m, true);
    const title = id => actionTypes().find(t => t.id === id).actions.find(a => a.id === "snooze").title;
    expect(title(before.actionTypeId)).toBe("Snooze 10 min");
    expect(before.extra.snooze.ms).toBe(10 * MIN);
    expect(title(after.actionTypeId)).toBe("Snooze 20 min");
    expect(after.extra.snooze.ms).toBe(20 * MIN);
    // the registered set doesn't depend on the setting, so the old type is still there (iOS replaces the whole set)
    expect(actionTypes()).toEqual(actionTypes());
  });
});

describe("the before-it-ends reminder's On time", () => {
  it("brothers and sisters get the same On time (no In congregation near the end), with or without Snooze", () => {
    const S = fresh();
    const pre = planNotifications(S, early).find(n => n.id === 2002);
    const types = Object.fromEntries(actionTypes().map(t => [t.id, t.actions.map(a => a.id)]));
    for (const g of ["m", "f", null]) {
      S.profile.gender = g;
      const withSnz = pluginNotification(pre, actionTypeFor(S), true);
      expect(types[withSnz.actionTypeId]).toEqual(["ontime", "snooze"]);
      const without = pluginNotification({ ...pre, snooze: false }, actionTypeFor(S), true);
      expect(types[without.actionTypeId]).toEqual(["ontime"]);
      expect(without.extra).toMatchObject({ p: "Asr", date: KEY });
    }
  });

  it("no reminder (so no button) on an excused day, flagged or ahead in excused mode", () => {
    const S = fresh();
    S.settings.leadMin = 15;
    store.setExcusedDay(S, KEY, true, early);
    const plan = planNotifications(S, early);
    expect(plan.some(n => n.log?.date === KEY || n.prayer?.date === KEY)).toBe(false);
    // excused mode flags each day only once the app sees it: tomorrow isn't flagged yet, but gets none either
    const S2 = fresh();
    store.startExcused(S2, KEY, early);
    const tomorrow = dkey(addDays(DAY, 1));
    expect(S2.days[tomorrow]?.excused).toBeFalsy();
    const plan2 = planNotifications(S2, early);
    expect(plan2.filter(n => n.log || n.prayer)).toEqual([]);
    // a day before the mode began still has its reminders
    const S3 = fresh();
    S3.excusedMode = { since: tomorrow };
    const plan3 = planNotifications(S3, early);
    expect(plan3.some(n => n.prayer?.date === KEY)).toBe(true);
    expect(plan3.some(n => n.prayer?.date === tomorrow || n.log?.date === tomorrow)).toBe(false);
  });

  it("which reminders still showing belong to the prayer (taken down once it's logged)", () => {
    const sid = snoozeId(KEY, "Asr");
    // Android lists ids only
    const android = [{ id: 1002 }, { id: 2002 }, { id: 2012 }, { id: sid }, { id: snoozeId(KEY, "Dhuhr") }, { id: 1003 }, { id: 3000 }, { id: 5002 }, { id: 9999 }];
    expect(deliveredFor(android, KEY, "Asr").map(n => n.id)).toEqual([1002, 2002, 2012, sid]);
    // iOS has the extra
    const ios = [{ id: 1012, extra: { p: "Asr", date: KEY } }, { id: 1002, extra: { p: "Asr", date: "2026-12-07" } }, { id: 4000, extra: {} }];
    expect(deliveredFor(ios, KEY, "Asr").map(n => n.id)).toEqual([1012]);
    expect(deliveredFor(undefined, KEY, "Asr")).toEqual([]);
  });
});

describe("reschedule (Android, mocked plugin)", () => {
  const flush = () => vi.waitFor(() => { if (LN.schedule.mock.calls.length < want) throw new Error("not yet"); }, { timeout: 4000, interval: 20 });
  let want = 0;
  beforeEach(() => { want = 0; });

  it("registers every type once; a new length needs only the reschedule (no re-register), and On time logs and clears", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const S = fresh();
    const t = timesFor(DAY, S.settings);
    vi.setSystemTime(new Date(+t.Dhuhr + 5 * MIN)); // ʿAsr still to come today
    reschedule(S); want = 1; await flush();
    expect(LN.registerActionTypes).toHaveBeenCalledTimes(1);
    expect(LN.registerActionTypes.mock.calls[0][0].types).toEqual(actionTypes());
    let asr = LN.schedule.mock.calls[0][0].notifications.find(n => n.extra?.p === "Asr" && n.extra.date === KEY && n.id < 2000);
    expect(asr.actionTypeId).toBe(ACTION_TYPES.ms);
    expect(asr.extra.snooze.ms).toBe(10 * MIN);

    S.settings.snoozeMin = 15; // what A.setSnooze does (then commit → reschedule)
    reschedule(S); want = 2; await flush();
    expect(LN.registerActionTypes).toHaveBeenCalledTimes(1);
    asr = LN.schedule.mock.calls[1][0].notifications.find(n => n.extra?.p === "Asr" && n.extra.date === KEY && n.id < 2000);
    expect(asr.actionTypeId).toBe("zad-prayer-m-s15");
    expect(asr.extra.snooze.ms).toBe(15 * MIN);
    const armed = W.armSnooze.mock.calls.at(-1)[0].ids;
    expect(armed).toContain(asr.id);
    // 31 Dec 2026: every reminder with buttons is re-armed (its log buttons don't open the app), Snooze or not
    const withButtons = LN.schedule.mock.calls[1][0].notifications.filter(n => n.actionTypeId);
    expect(withButtons.some(n => !/-s(\d+)?$/.test(n.actionTypeId))).toBe(true);
    expect(armed).toEqual(withButtons.map(n => n.id));

    // On time on the before-it-ends reminder: logged as the prayer-time one's is, and the prayer's reminders still
    // showing go (the plugin has dismissed the tapped one; the reschedule the log makes cancels the scheduled ones)
    const pre = LN.schedule.mock.calls[1][0].notifications.find(n => n.extra?.p === "Asr" && n.extra.date === KEY && n.id >= 2000);
    vi.setSystemTime(new Date(pre.schedule.at.getTime() + MIN));
    LN.getDeliveredNotifications.mockResolvedValueOnce({ notifications: [{ id: asr.id }, { id: 1003 }] });
    expect(actionLog({ actionId: "ontime", notification: pre })).toEqual({ date: KEY, p: "Asr", status: "ontime" });
    await LN.listeners.localNotificationActionPerformed({ actionId: "ontime", notification: pre });
    await vi.waitFor(() => expect(LN.removeDeliveredNotifications).toHaveBeenCalled(), { timeout: 2000, interval: 20 });
    expect(P.apply.mock.calls.at(-1)[0][0]).toMatchObject({ date: KEY, prayer: "Asr", status: "ontime", src: "notif" });
    expect(S.days[KEY].prayers.Asr).toBe("ontime");
    expect(LN.removeDeliveredNotifications.mock.calls[0][0].notifications.map(n => n.id)).toEqual([asr.id]);
    // and the next plan has nothing left for ʿAsr today
    expect(planNotifications(S, new Date()).some(n => (n.log || n.prayer)?.p === "Asr" && (n.log || n.prayer).date === KEY)).toBe(false);
    vi.useRealTimers();
  });
});

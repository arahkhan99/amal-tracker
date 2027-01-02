// Times / notifications review (1 Jan 2027): A1 (last night's ʿIshāʾ reminders kept when rescheduling after midnight),
// A10 (no "best before" line when there is none), A13 (a quiet "keep your reminders coming" after the last one),
// A15 (a snoozed reminder goes when its kind is switched off), B3/B4 (lock-screen versions), C4 (the reschedule only
// checks the notification permission), C5 (the "Prayer reminders" channel), A7 (extra.end).
import { describe, it, expect, vi, beforeEach } from "vitest";

const LN = vi.hoisted(() => ({
  perm: "granted",
  checkPermissions: null, requestPermissions: null, getPending: null, cancel: null, schedule: null,
  registerActionTypes: null, addListener: null, checkExactNotificationSetting: null,
}));
vi.mock("@capacitor/local-notifications", () => {
  LN.checkPermissions = vi.fn(async () => ({ display: LN.perm }));
  LN.requestPermissions = vi.fn(async () => ({ display: "granted" }));
  LN.getPending = vi.fn(async () => ({ notifications: [] }));
  LN.cancel = vi.fn(async () => {});
  LN.schedule = vi.fn(async () => ({}));
  LN.registerActionTypes = vi.fn(async () => {});
  LN.addListener = vi.fn(async () => ({ remove() {} }));
  LN.checkExactNotificationSetting = vi.fn(async () => ({ exact_alarm: "denied" }));
  return { LocalNotifications: LN };
});
vi.mock("@capacitor/core", async orig => {
  const real = await orig();
  // every native plugin method resolves to {} (no "then": awaiting the plugin itself must not call it)
  const plugin = () => new Proxy({}, { get: (_, k) => (k === "then" ? undefined : async () => ({})) });
  return { ...real, Capacitor: { ...real.Capacitor, getPlatform: () => "android", isNativePlatform: () => true }, registerPlugin: plugin };
});
vi.mock("../src/platform.js", async orig => ({ ...(await orig()), isNative: () => true }));

import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import {
  planNotifications, reminderMap, snoozeSlots, snoozesToKeep, snoozeId, pluginNotification, actionTypes, actionTypeFor,
  keepComing, KEEP_COMING_ID, CHANNEL, NUDGE_TYPE, armed, reschedule,
} from "../src/notify.js";
import { dkey, addDays } from "../src/util.js";
import { NOTIFY } from "../src/strings.js";

const DAY = new Date(2026, 11, 8), KEY = "2026-12-08", Y = "2026-12-07";
const fresh = () => {
  const S = store.defaultState(DAY);
  S.createdKey = "2026-12-01"; S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  S.settings.prayerAlerts = true; S.settings.preQada = true; S.settings.evening = true; S.settings.leadMin = 15;
  return S;
};
const after = new Date(2026, 11, 8, 0, 30); // after midnight, before Fajr
const MIN = 60000;

describe("rescheduled after midnight, last night's ʿIshāʾ keeps its reminders (A1)", () => {
  it("its 'ends in 15 min' (15 min before this morning's Fajr) is planned, with an id of its own (slot 7)", () => {
    const S = fresh(), plan = planNotifications(S, after), fajr = timesFor(DAY, S.settings).Fajr;
    const pre = plan.find(n => n.prayer?.date === Y && n.prayer.p === "Isha");
    expect(pre).toBeTruthy();
    expect(pre.id).toBe(2074);
    expect(+pre.at).toBe(+fajr - 15 * MIN);
    expect(pre.title).toBe(NOTIFY.preTitle("ʿIshāʾ", 15));
    // every id in the plan is different, and nothing else of yesterday's is planned
    expect(new Set(plan.map(n => n.id)).size).toBe(plan.length);
    expect(plan.filter(n => (n.log || n.prayer)?.date === Y)).toHaveLength(1);
    // the widgets' map has it, so a one-tap log of last night's ʿIshāʾ takes it away
    expect(reminderMap(plan, snoozeSlots(S, after))[`${Y}|Isha`]).toEqual([2074, snoozeId(Y, "Isha")]);
  });

  it("not once it is logged, nor while excused (today flagged or excused mode on)", () => {
    const S = fresh();
    store.setPrayer(S, Y, "Isha", "ontime", after);
    expect(planNotifications(S, after).some(n => (n.log || n.prayer)?.date === Y)).toBe(false);
    const S2 = fresh();
    store.startExcused(S2, KEY, after);
    expect(planNotifications(S2, after).some(n => n.log || n.prayer)).toBe(false);
  });

  it("the day's other reminders keep their ids (1000 + day * 10 + prayer)", () => {
    const plan = planNotifications(fresh(), after);
    expect(plan.find(n => n.log?.date === KEY && n.log.p === "Asr").id).toBe(1002);
    expect(plan.find(n => n.prayer?.date === KEY && n.prayer.p === "Asr").id).toBe(2002);
    expect(plan.find(n => n.log?.date === dkey(addDays(DAY, 1)) && n.log.p === "Fajr").id).toBe(1010);
  });
});

describe("A10: ʿIshāʾ's reminder says 'best before' only when there is such a time", () => {
  it("at 55° N in June (ʿIshāʾ after the middle of the night) it reads like the other prayers", () => {
    const S = fresh();
    S.settings.location = { lat: 55, lng: -90, label: "Hudson Bay", source: "city" };
    S.settings.method = "MuslimWorldLeague";
    S.settings.highLat = "nearest"; // the literal nearest day (the default, the nearest normal night, keeps ʿIshāʾ before the middle)
    const isha = planNotifications(S, new Date(2027, 5, 21, 12)).find(n => n.log?.date === "2027-06-21" && n.log.p === "Isha");
    expect(isha.title).toBe(NOTIFY.begunTitle("ʿIshāʾ"));
    expect(isha.body).toBe(NOTIFY.prayerBody("ʿIshāʾ"));
    // its window (01:07 to 01:35) is shorter than 30 minutes: no "ends in 30 min" before it even begins
    S.settings.leadMin = 30;
    const pre = planNotifications(S, new Date(2027, 5, 21, 12)).find(n => n.prayer?.date === "2027-06-21" && n.prayer.p === "Isha");
    expect(pre).toBeUndefined();
  });
});

describe("A15: a snoozed reminder goes when its kind of reminder is switched off", () => {
  it("prayer-time copies need prayerAlerts, before-it-ends copies need preQada; older copies need either", () => {
    const S = fresh(), now = new Date(2026, 11, 8, 14, 0), slots = snoozeSlots(S, now), sid = snoozeId(KEY, "Asr");
    const copy = kind => ({ id: sid, extra: { p: "Asr", date: KEY, ...(kind ? { kind } : {}) } });
    expect(snoozesToKeep([copy("prayer")], slots, S.settings)).toHaveLength(1);
    expect(snoozesToKeep([copy("prayer")], slots, { ...S.settings, prayerAlerts: false })).toEqual([]);
    expect(snoozesToKeep([copy("pre")], slots, { ...S.settings, prayerAlerts: false })).toHaveLength(1);
    expect(snoozesToKeep([copy("pre")], slots, { ...S.settings, preQada: false })).toEqual([]);
    expect(snoozesToKeep([copy(null)], slots, { ...S.settings, preQada: false })).toHaveLength(1);
    expect(snoozesToKeep([copy(null)], slots, { ...S.settings, preQada: false, prayerAlerts: false })).toEqual([]);
    // without settings (older callers) as before
    expect(snoozesToKeep([copy("pre")], slots)).toHaveLength(1);
  });
});

describe("what the plugin gets (C5, A7, B3, A13)", () => {
  const S = fresh(), plan = planNotifications(S, new Date(2026, 11, 8, 4, 0)), typeId = actionTypeFor(S);
  it("both prayer reminders: the Prayer reminders channel, their kind and their prayer's end; the rest the default channel", () => {
    const a = pluginNotification(plan.find(n => n.log?.p === "Asr"), typeId, false);
    expect(a.channelId).toBe(CHANNEL.prayer);
    expect(a.extra).toMatchObject({ p: "Asr", date: KEY, kind: "prayer" });
    expect(a.extra.end).toBe(+timesFor(DAY, S.settings).Maghrib);
    const b = pluginNotification(plan.find(n => n.prayer?.p === "Asr"), typeId, false);
    expect(b).toMatchObject({ channelId: CHANNEL.prayer, extra: { kind: "pre" } });
    const ev = pluginNotification(plan.find(n => n.id >= 3000 && n.id < 3100), typeId, false);
    expect(ev.channelId).toBeUndefined();
  });

  it("the make-up nudge: a neutral lock-screen version (extra.pub), its own buttonless type, rebuilt on Android", () => {
    const S2 = fresh(); S2.settings.makeupNudge = true;
    store.setPrayer(S2, KEY, "Asr", "missed", new Date(2026, 11, 8, 17, 0));
    const nudge = planNotifications(S2, new Date(2026, 11, 8, 17, 0)).find(n => n.id >= 5000 && n.id < 6000);
    expect(nudge.pub).toEqual({ title: NOTIFY.pubTitle, body: NOTIFY.pubBody });
    expect(armed(nudge)).toBe(true);
    const out = pluginNotification(nudge, typeId, false);
    expect(out.actionTypeId).toBe(NUDGE_TYPE);
    expect(out.extra.pub).toEqual(nudge.pub);
    const types = actionTypes();
    expect(types.find(t => t.id === NUDGE_TYPE).actions).toEqual([]);
    expect(types.every(t => t.iosHiddenPreviewsBodyPlaceholder === NOTIFY.pubBody)).toBe(true);
  });

  it("keep-coming: ten minutes after the last reminder, quiet, id 3990, no buttons", () => {
    const k = keepComing(plan), last = Math.max(...plan.map(n => +n.at));
    expect(k).toMatchObject({ id: KEEP_COMING_ID, title: NOTIFY.keepTitle, body: NOTIFY.keepBody, quiet: true });
    expect(+k.at).toBe(last + 10 * MIN);
    expect(armed(k)).toBe(false);
    expect(pluginNotification(k, typeId, false)).toMatchObject({ id: 3990, channelId: CHANNEL.quiet, interruptionLevel: "passive" });
    expect(pluginNotification(k, typeId, false).actionTypeId).toBeUndefined();
    expect(keepComing([])).toBe(null);
  });
});

describe("the reschedule (Android) only checks the permission (C4)", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it("not allowed: no system prompt, nothing scheduled", async () => {
    LN.perm = "prompt";
    reschedule(fresh());
    await vi.waitFor(() => expect(LN.checkPermissions).toHaveBeenCalled(), { timeout: 3000 });
    await new Promise(r => setTimeout(r, 50));
    expect(LN.requestPermissions).not.toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
  });
  it("allowed: the week's reminders plus the keep-coming note are scheduled, still without asking", async () => {
    LN.perm = "granted";
    reschedule(fresh());
    await vi.waitFor(() => expect(LN.schedule).toHaveBeenCalled(), { timeout: 3000 });
    const sent = LN.schedule.mock.calls[0][0].notifications;
    expect(sent.some(n => n.id === KEEP_COMING_ID && n.channelId === CHANNEL.quiet)).toBe(true);
    expect(sent.filter(n => n.extra?.kind).every(n => n.channelId === CHANNEL.prayer)).toBe(true);
    expect(LN.requestPermissions).not.toHaveBeenCalled();
  });
});

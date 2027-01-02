// The log buttons outside the app (31 Dec 2026): "Jamāʿah" in place of "In congregation" on the reminders, their
// snoozed copies, the Now notification and the widgets; on Jumuʿah (Zuhr on a Friday with Jumuʿah on: strings.prayerName,
// today.isJumuahRow) "Jumuʿah" (logs congregation) and "Prayed Zuhr" (logs on time), on both reminders, for everyone
// Jumuʿah shows for. src/notify.js (types and what each reminder carries), src/widgets.js (the snapshot and the
// reference button rule the native widgets and the Now notification follow).
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import { timesFor, windowEnd } from "../src/times.js";
import { dkey } from "../src/util.js";
import { NOTIFY, PRAYER_NAME } from "../src/strings.js";
import {
  planNotifications, pluginNotification, actionTypes, actionTypeFor, actionLog, canSnooze, snoozeTypes, ACTION_TYPES, NOTIFY_ACTION, SNOOZE_MINS,
} from "../src/notify.js";
import { buildSnapshot, widgetModel, widgetButtons, WIDGET_LABELS } from "../src/widgets.js";

const THU = new Date(2026, 11, 10, 0, 5); // Thu 10 Dec 2026 (Chicago), just after midnight
const FRI = new Date(2026, 11, 11);
const FRI_KEY = "2026-12-11", THU_KEY = "2026-12-10";
const fresh = (gender = "m") => {
  const S = store.defaultState(THU);
  S.createdKey = "2026-12-01";
  S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  if (gender) store.applyGender(S, gender, { todayKey: THU_KEY }, THU);
  S.settings.prayerAlerts = true;
  S.settings.preQada = true;
  S.settings.leadMin = 15;
  return S;
};
// planned from Thursday 00:05: i = 0 Thursday, i = 1 Friday; Dhuhr is prayer 1
const ID = { thuZuhr: 1001, friZuhr: 1011, friAsr: 1012, thuPre: 2001, friPre: 2011 };
const typesById = () => Object.fromEntries(actionTypes().map(t => [t.id, t.actions]));
const titles = id => typesById()[id].map(a => a.title);
const ids = id => typesById()[id].map(a => a.id);
const plugin = (S, id) => pluginNotification(planNotifications(S, THU).find(n => n.id === id), actionTypeFor(S), true);

describe("the words", () => {
  it("Jamāʿah, On time; on Jumuʿah, Jumuʿah and Prayed Zuhr (spelled exactly)", () => {
    expect(NOTIFY.jamaahAction).toBe("Jamāʿah");
    expect(NOTIFY.jumuahAction).toBe("Jumuʿah");
    expect(NOTIFY.jumuahAction).toBe(PRAYER_NAME.Jumuah);
    expect(NOTIFY.prayedZuhrAction).toBe("Prayed Zuhr");
    expect(NOTIFY_ACTION).toMatchObject({ congregation: "Jamāʿah", ontime: "On time", jumuah: "Jumuʿah", prayedZuhr: "Prayed Zuhr" });
    // the widgets get them in the snapshot; "Congregation" stays the logged status's name on the large widget's rows
    expect(WIDGET_LABELS).toMatchObject({ jamaah: "Jamāʿah", onTime: "On time", jumuah: "Jumuʿah", prayedZuhr: "Prayed Zuhr", congregation: "Congregation" });
  });

  it("the Jumuʿah types log the same statuses (only their titles differ), at most 3 buttons, none opens the app", () => {
    expect(ids(ACTION_TYPES.j)).toEqual(["congregation", "ontime"]);
    expect(titles(ACTION_TYPES.j)).toEqual(["Jumuʿah", "Prayed Zuhr"]);
    for (const m of SNOOZE_MINS) {
      expect(ids(snoozeTypes(m).js)).toEqual(["congregation", "ontime", "snooze"]);
      expect(titles(snoozeTypes(m).js)).toEqual(["Jumuʿah", "Prayed Zuhr", `Snooze ${m} min`]);
    }
    for (const t of actionTypes()) {
      expect(t.actions.length).toBeLessThanOrEqual(3);
      for (const a of t.actions) expect(a.foreground).toBe(false);
    }
    // a Jumuʿah tap logs what the app's Jumuʿah row does: congregation; Prayed Zuhr is on time (Zuhr instead)
    const n = { id: 1011, extra: { p: "Dhuhr", date: FRI_KEY } };
    expect(actionLog({ actionId: "congregation", notification: n })).toEqual({ date: FRI_KEY, p: "Dhuhr", status: "congregation" });
    expect(actionLog({ actionId: "ontime", notification: n })).toEqual({ date: FRI_KEY, p: "Dhuhr", status: "ontime" });
  });

  it("every type a reminder or its snoozed copy can carry is registered (iOS replaces the whole set each time)", () => {
    const known = new Set(actionTypes().map(t => t.id));
    for (const g of ["m", "f", null]) {
      for (const min of SNOOZE_MINS) {
        const S = fresh(g);
        S.settings.jumuah = true;
        S.settings.snoozeMin = min;
        for (const n of planNotifications(S, THU)) {
          const out = pluginNotification(n, actionTypeFor(S), true);
          if (out.actionTypeId) expect(known.has(out.actionTypeId), out.actionTypeId).toBe(true);
          if (out.extra?.snooze?.alt) expect(known.has(out.extra.snooze.alt), out.extra.snooze.alt).toBe(true);
        }
      }
    }
  });
});

describe("the prayer-time reminder", () => {
  it("a brother on Thursday: Jamāʿah · On time · Snooze; on Friday: Jumuʿah · Prayed Zuhr · Snooze", () => {
    const S = fresh("m");
    const thu = plugin(S, ID.thuZuhr), fri = plugin(S, ID.friZuhr);
    expect(thu.actionTypeId).toBe(ACTION_TYPES.ms);
    expect(titles(thu.actionTypeId)).toEqual(["Jamāʿah", "On time", "Snooze 10 min"]);
    expect(thu.extra.snooze.alt).toBe(ACTION_TYPES.m);
    expect(fri.title).toBe(NOTIFY.prayerTitle("Jumuʿah"));
    expect(fri.actionTypeId).toBe(ACTION_TYPES.js);
    expect(titles(fri.actionTypeId)).toEqual(["Jumuʿah", "Prayed Zuhr", "Snooze 10 min"]);
    expect(fri.extra).toMatchObject({ p: "Dhuhr", date: FRI_KEY });
    // Friday's other prayers stay as any day's
    expect(plugin(S, ID.friAsr).actionTypeId).toBe(ACTION_TYPES.ms);
  });

  it("a sister: On time on Friday too (Zuhr, Jumuʿah off); Jumuʿah · Prayed Zuhr once she turns Jumuʿah on", () => {
    const S = fresh("f");
    expect(S.settings.jumuah).toBe(false);
    expect(plugin(S, ID.friZuhr).actionTypeId).toBe(ACTION_TYPES.fs);
    expect(plugin(S, ID.friZuhr).title).toBe(NOTIFY.prayerTitle("Zuhr"));
    S.settings.jumuah = true;
    const fri = plugin(S, ID.friZuhr);
    expect(fri.actionTypeId).toBe(ACTION_TYPES.js);
    expect(fri.extra.snooze.alt).toBe(ACTION_TYPES.j);
    expect(plugin(S, ID.thuZuhr).actionTypeId).toBe(ACTION_TYPES.fs); // Thursday as before
  });

  it("a brother who turned Jumuʿah off: Friday's Zuhr is any day's", () => {
    const S = fresh("m");
    S.settings.jumuah = false;
    expect(plugin(S, ID.friZuhr).actionTypeId).toBe(ACTION_TYPES.ms);
  });

  it("the chosen snooze length: Jumuʿah's own type of that length", () => {
    for (const m of SNOOZE_MINS) {
      const S = fresh(null);
      S.settings.snoozeMin = m;
      const fri = plugin(S, ID.friZuhr);
      expect(fri.actionTypeId).toBe(snoozeTypes(m).js);
      expect(fri.extra.snooze).toMatchObject({ ms: m * 60000, alt: ACTION_TYPES.j });
    }
  });

  it("without Snooze (it no longer fits): Jumuʿah · Prayed Zuhr", () => {
    const S = fresh("m");
    const n = planNotifications(S, THU).find(x => x.id === ID.friZuhr);
    const out = pluginNotification({ ...n, snooze: false }, actionTypeFor(S), true);
    expect(out.actionTypeId).toBe(ACTION_TYPES.j);
    expect(out.extra).toMatchObject({ p: "Dhuhr", date: FRI_KEY });
  });
});

describe("the before-it-ends reminder", () => {
  it("Thursday: On time · Snooze for everyone; Friday: Jumuʿah · Prayed Zuhr · Snooze while one fits", () => {
    for (const g of ["m", null]) {
      const S = fresh(g);
      const thu = plugin(S, ID.thuPre), fri = plugin(S, ID.friPre);
      expect(titles(thu.actionTypeId)).toEqual(["On time", "Snooze 10 min"]);
      expect(fri.title).toBe(NOTIFY.preTitle("Jumuʿah", 15));
      expect(fri.actionTypeId).toBe(ACTION_TYPES.js);
      expect(titles(fri.actionTypeId)).toEqual(["Jumuʿah", "Prayed Zuhr", "Snooze 10 min"]);
      // its snoozed copy: the minutes left in its title, and Jumuʿah · Prayed Zuhr once no snooze fits
      expect(fri.extra.snooze).toMatchObject({ alt: ACTION_TYPES.j, title: NOTIFY.preTitle("Jumuʿah", "{m}") });
    }
  });

  it("a sister with Jumuʿah on gets the same; with it off, On time as any day", () => {
    const S = fresh("f");
    expect(plugin(S, ID.friPre).actionTypeId).toBe(ACTION_TYPES.pres);
    S.settings.jumuah = true;
    expect(plugin(S, ID.friPre).actionTypeId).toBe(ACTION_TYPES.js);
  });

  it("10 min before the end (no snooze fits): Jumuʿah · Prayed Zuhr without Snooze", () => {
    const S = fresh("m");
    S.settings.leadMin = 10;
    const t = timesFor(FRI, S.settings), end = windowEnd(FRI, "Dhuhr", S.settings, t);
    const pre = planNotifications(S, THU).find(n => n.id === ID.friPre);
    expect(canSnooze(pre.at, end)).toBe(false);
    const out = pluginNotification(pre, actionTypeFor(S), true);
    expect(out.actionTypeId).toBe(ACTION_TYPES.j);
    expect(titles(out.actionTypeId)).toEqual(["Jumuʿah", "Prayed Zuhr"]);
    expect(out.extra).toMatchObject({ p: "Dhuhr", date: FRI_KEY });
  });
});

describe("the widgets and the Now notification (widgetButtons, the native ports' rule)", () => {
  const at = (d, S) => { const t = timesFor(d, S.settings); return new Date(+t.Dhuhr + 10 * 60000); }; // Zuhr's time
  const model = (S, d) => { const now = at(d, S); return widgetModel(buildSnapshot(S, now), +now); };

  it("the snapshot marks the day Zuhr shows as Jumuʿah", () => {
    const S = fresh("m"), snap = buildSnapshot(S, THU);
    expect(snap.days.map(d => [d.date, d.jumuah])).toEqual([["2026-12-09", false], [THU_KEY, false], [FRI_KEY, true], ["2026-12-12", false]]);
    S.settings.jumuah = false;
    expect(buildSnapshot(S, THU).days[2].jumuah).toBe(false);
  });

  it("Thursday: Jamāʿah · On time (brothers), On time (sisters)", () => {
    const m = model(fresh("m"), THU);
    expect(m.focus).toMatchObject({ p: "Dhuhr", jumuah: false });
    expect(m.buttons).toEqual([{ status: "congregation", label: "Jamāʿah" }, { status: "ontime", label: "On time" }]);
    expect(model(fresh(null), THU).buttons.map(b => b.label)).toEqual(["Jamāʿah", "On time"]);
    expect(model(fresh("f"), THU).buttons).toEqual([{ status: "ontime", label: "On time" }]);
  });

  it("Friday's Zuhr: Jumuʿah · Prayed Zuhr for everyone it shows for; a sister with it off, On time", () => {
    const want = [{ status: "congregation", label: "Jumuʿah" }, { status: "ontime", label: "Prayed Zuhr" }];
    const m = model(fresh("m"), FRI);
    expect(m.focus).toMatchObject({ p: "Dhuhr", name: "Jumuʿah", jumuah: true });
    expect(m.prayers.find(x => x.p === "Dhuhr").jumuah).toBe(true);
    expect(m.prayers.find(x => x.p === "Asr").jumuah).toBe(false);
    expect(m.buttons).toEqual(want);
    const sis = fresh("f");
    expect(model(sis, FRI).buttons).toEqual([{ status: "ontime", label: "On time" }]);
    sis.settings.jumuah = true;
    expect(model(sis, FRI).buttons).toEqual(want);
  });

  it("no buttons once logged; one button where only one fits: On time, or on Jumuʿah Jumuʿah", () => {
    const S = fresh("m");
    store.setPrayer(S, FRI_KEY, "Dhuhr", "congregation", at(FRI, S));
    expect(model(S, FRI).buttons).toEqual([]);
    expect(widgetButtons(WIDGET_LABELS, { solo: true })).toEqual([{ status: "ontime", label: "On time" }]);
    expect(widgetButtons(WIDGET_LABELS, { sister: true, solo: true })).toEqual([{ status: "ontime", label: "On time" }]);
    expect(widgetButtons(WIDGET_LABELS, { jumuah: true, solo: true })).toEqual([{ status: "congregation", label: "Jumuʿah" }]);
    expect(widgetButtons(WIDGET_LABELS, { jumuah: true, sister: true })).toHaveLength(2);
  });
});

// Not a test of dates: Friday is a Friday
it("the sample days are a Thursday and a Friday", () => {
  expect([THU.getDay(), FRI.getDay(), dkey(FRI)]).toEqual([4, 5, FRI_KEY]);
});

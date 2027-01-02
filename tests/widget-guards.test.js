// Widgets review (1 Jan 2027): A5 (a missing or bad time never breaks the widgets: the snapshot leaves it out, a day
// without all six times isn't used, today without them is "Open Zad to update"), A14 (a snapshot made in another time
// zone is stale), the tasbīḥ parity fix (a step without a whole target makes its tasbīḥ free, on every platform) and
// the queue cap (2,000 everywhere). The native ports check the same (tests/ios-native-parity.test.js, WidgetModel.java).
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import { buildSnapshot, widgetModel, zoneId, WIDGET_LABELS } from "../src/widgets.js";
import { buildTasbihSnapshot, TB_QUEUE_MAX } from "../src/tasbih-widget.js";

const DAY = new Date(2026, 11, 8), KEY = "2026-12-08";
const fresh = (loc = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" }) => {
  const S = store.defaultState(DAY);
  S.createdKey = "2026-12-01"; S.profile.onboarded = true; S.settings.location = loc;
  return S;
};
const noon = +new Date(2026, 11, 8, 12, 30);
const SIX = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"];

describe("A5: times that aren't numbers", () => {
  it("polar places: every day of the snapshot has all six times, and the JSON has no null time", () => {
    for (const loc of [{ lat: 69.65, lng: 18.96 }, { lat: 78.2, lng: 15.6 }]) for (const d of [new Date(2026, 11, 21), new Date(2027, 5, 21)]) {
      const S = fresh({ ...loc, label: "North", source: "city" }), snap = buildSnapshot(S, d);
      for (const day of snap.days) for (const k of SIX) expect(Number.isFinite(day.times[k]), `${day.date} ${k}`).toBe(true);
      expect(JSON.stringify(snap.days.map(x => x.times))).not.toContain("null");
    }
  });

  it("today without all six times: null (the widget says Open Zad to update); a bad yesterday is just left out", () => {
    const snap = buildSnapshot(fresh(), new Date(noon));
    expect(widgetModel(snap, noon)).not.toBe(null);
    const cut = (date, p) => ({ ...snap, days: snap.days.map(d => (d.date === date ? { ...d, times: Object.fromEntries(Object.entries(d.times).filter(([k]) => k !== p)) } : d)) });
    expect(widgetModel(cut(KEY, "Asr"), noon)).toBe(null);
    const nulled = JSON.parse(JSON.stringify(snap).replace(/"Sunrise":\d+/, '"Sunrise":null'));
    expect(widgetModel(nulled, noon)).not.toBe(null); // yesterday comes first: only its Sunrise was nulled, and…
    // …that only matters before today's Fajr (last night's ʿIshāʾ): at noon, yesterday isn't needed
    const y = snap.days[0].date, noY = cut(y, "Isha");
    expect(widgetModel(noY, noon)).not.toBe(null);
    const early = +new Date(2026, 11, 8, 3, 0);
    expect(widgetModel(snap, early).focus).toMatchObject({ p: "Isha", date: y });
    expect(widgetModel(noY, early).mode).toBe("next"); // no usable yesterday: nothing open, the next is Fajr
  });
});

describe("A14: made in another time zone", () => {
  it("the snapshot records the zone; another zone gives null (stale), the same or an unknown one the model", () => {
    const snap = buildSnapshot(fresh(), new Date(noon));
    expect(snap.tz).toBe(zoneId());
    expect(snap.tz).toBe("America/Chicago");
    expect(snap.tzOffset).toBe(-new Date(noon).getTimezoneOffset());
    expect(widgetModel(snap, noon, { tz: "Europe/London" })).toBe(null);
    expect(widgetModel(snap, noon, { tz: "America/Chicago" })).not.toBe(null);
    expect(widgetModel(snap, noon, { tz: "" })).not.toBe(null);
    expect(widgetModel({ ...snap, tz: undefined }, noon, { tz: "Europe/London" })).not.toBe(null); // an older snapshot
    expect(WIDGET_LABELS.tzTitle).toBe("Time zone changed");
    expect(WIDGET_LABELS.tzBody).toBe("Open Zad to update prayer times.");
  });
});

describe("tasbīḥ parity", () => {
  it("a tasbīḥ whose step has no whole target is sent as free (Java dropped it, Swift counted freely, JS gave NaN)", () => {
    const S = fresh();
    S.settings.tasbih = { ...(S.settings.tasbih || {}), custom: [{ id: "odd", name: "Odd", target: 2.5, rounds: 1 }, { id: "ok", name: "Ok", target: 33, rounds: 1 }] };
    const tb = buildTasbihSnapshot(S, new Date(noon));
    const odd = tb.defs.find(d => d.id === "c-odd"), ok = tb.defs.find(d => d.id === "c-ok");
    expect(odd).toMatchObject({ free: true });
    expect(odd.steps[0].target).toBe(null);
    expect(ok).toMatchObject({ free: false });
    expect(ok.steps[0].target).toBe(33);
  });
  it("the queue cap is 2,000 (320 KB of JSON rewritten per tap at most)", () => expect(TB_QUEUE_MAX).toBe(2000));
});

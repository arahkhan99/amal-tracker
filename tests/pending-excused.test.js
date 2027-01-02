// Review A7 (1 Jan 2027): a reminder posted before excused mode began kept working buttons, and its "On time" logged
// the prayer on an excused day (the reviewer's notify/excused.mjs). The pending-log rules now refuse it; a prayer
// already logged before the mode began can still be changed from its reminder, as before.
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import { applyPendingLogs } from "../src/pending.js";

const DAY = new Date(2026, 11, 8), KEY = "2026-12-08";
const fresh = () => {
  const S = store.defaultState(DAY);
  S.createdKey = "2026-12-01"; S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" };
  return S;
};
const tap = (p, status, at) => ({ id: `notif:1003:${KEY}:${p}:${status}`, date: KEY, prayer: p, status, at: +at, src: "notif" });

describe("a reminder's log button on an excused day", () => {
  it("excused mode began at 15:00; ʿAsr's 'On time' tapped at 15:30 is refused and ʿAsr stays excused", () => {
    const S = fresh();
    store.startExcused(S, KEY, new Date(2026, 11, 8, 15, 0));
    const before = store.statusOf(S.days[KEY], "Asr");
    const r = applyPendingLogs(S, [tap("Asr", "ontime", new Date(2026, 11, 8, 15, 30))], { now: new Date(2026, 11, 8, 15, 31) });
    expect(r.applied).toEqual([]);
    expect(r.refused.map(x => x.reason || x)).toContainEqual(expect.stringContaining("excused"));
    expect(store.statusOf(S.days[KEY], "Asr")).toBe(before);
    expect(S.days[KEY].prayers?.Asr).toBeFalsy();
  });

  it("a day flagged excused by hand: refused too; a day that isn't: logged", () => {
    const S = fresh();
    store.setExcusedDay(S, KEY, true, new Date(2026, 11, 8, 15, 0));
    expect(applyPendingLogs(S, [tap("Asr", "ontime", new Date(2026, 11, 8, 15, 30))], { now: new Date(2026, 11, 8, 15, 31) }).applied).toEqual([]);
    const S2 = fresh();
    expect(applyPendingLogs(S2, [tap("Asr", "ontime", new Date(2026, 11, 8, 15, 30))], { now: new Date(2026, 11, 8, 15, 31) }).applied).toHaveLength(1);
    expect(store.statusOf(S2.days[KEY], "Asr")).toBe("ontime");
  });
});

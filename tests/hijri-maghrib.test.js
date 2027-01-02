// The Hijri day begins at Maghrib (owner, 1 Jan 2027): what's shown now rolls to the next Hijri date from that day's
// Maghrib (times.hijriDayDate / hijriNowLabel; the widgets' model picks tomorrow's label the same way). The Hijri of a
// Gregorian day (hijri.js hijriLabel / hijriParts of a key) is unchanged for date-keyed logic (a fast is its daytime).
// Also review A3 (a committee decision fetched after the first draw shows at once) and A18 (day 30 after the latest
// committee start is only predicted).
import { describe, it, expect, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { timesFor, hijriDayDate, hijriNowLabel, hijriNow, HIJRI_DAY_AT_MAGHRIB } from "../src/times.js";
import { hijriLabel, calcParts, setHijriSource } from "../src/hijri.js";
import { committeeParts, committeeRev, storeCommittee, putMonth, resetCommitteeCache, dayNum, startOffset } from "../src/hijri-committees.js";
import { buildSnapshot, widgetModel } from "../src/widgets.js";
import { dkey } from "../src/util.js";

const mem = {};
globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
beforeEach(() => { for (const k in mem) delete mem[k]; resetCommitteeCache(); setHijriSource(() => null); });

const EVE = new Date(2027, 1, 7); // 7 Feb 2027: the last day of Shaʿbān 1448 (Umm al-Qura); 1 Ramadan is 8 Feb
const settings = { location: { lat: 41.88, lng: -87.63, label: "Chicago" }, method: "NorthAmerica", madhhab: "hanafi" };
const at = (h, m) => new Date(2027, 1, 7, h, m);

describe("the Hijri date shown changes at Maghrib", () => {
  it("one constant, on", () => expect(HIJRI_DAY_AT_MAGHRIB).toBe(true));

  it("the evening before 1 Ramadan shows 1 Ramadan after Maghrib (and Shaʿbān until then)", () => {
    const maghrib = timesFor(EVE, settings).Maghrib;
    expect(hijriLabel("2027-02-08")).toBe("1 Ramadan 1448");
    const before = new Date(+maghrib - 60000), afterM = new Date(+maghrib + 60000);
    expect(hijriNowLabel(before, settings)).toBe(hijriLabel(EVE));
    expect(hijriNowLabel(before, settings)).toMatch(/Shaʿban 1448$/);
    expect(hijriNowLabel(afterM, settings)).toBe("1 Ramadan 1448");
    expect(hijriNow(afterM, settings)).toMatchObject({ y: 1448, m: 9, d: 1 });
    expect(dkey(hijriDayDate(afterM, settings))).toBe("2027-02-08");
    // after midnight it is the Gregorian day's own again (same Hijri day, now dated 8 Feb)
    expect(hijriNowLabel(new Date(2027, 1, 8, 0, 30), settings)).toBe("1 Ramadan 1448");
    expect(hijriNowLabel(at(9, 0), settings)).toBe(hijriLabel(EVE));
    // the calendar-date API is unchanged: the Hijri of 7 Feb is still Shaʿbān
    expect(calcParts(dayNum("2027-02-07")).m).toBe(8);
  });

  it("the widgets: the same switch at Maghrib (model.hijri), from the snapshot's labels", () => {
    const S = store.defaultState(EVE);
    S.createdKey = "2027-02-01"; S.profile.onboarded = true; S.settings.location = settings.location;
    const snap = buildSnapshot(S, at(9, 0)), maghrib = +timesFor(EVE, S.settings).Maghrib;
    expect(widgetModel(snap, maghrib - 60000).hijri).toBe(hijriLabel(EVE));
    expect(widgetModel(snap, maghrib + 60000).hijri).toBe("1 Ramadan 1448");
    // without a usable tomorrow it keeps today's
    const cut = { ...snap, days: snap.days.map(d => (d.date === "2027-02-08" ? { ...d, times: {} } : d)) };
    expect(widgetModel(cut, maghrib + 60000).hijri).toBe(hijriLabel(EVE));
  });
});

describe("moon-sighting committees", () => {
  const UQ = n => calcParts(n, "islamic-umalqura");
  it("A3: the cache has a revision that changes whenever its months change (Home redraws its Hijri date)", () => {
    const r0 = committeeRev();
    storeCommittee("chc-na", [{ id: "1448-09", startDate: "2027-02-09" }], UQ);
    const r1 = committeeRev();
    expect(r1).not.toBe(r0);
    putMonth("chc-na", 1448, 10, "2027-03-11", UQ);
    expect(committeeRev()).not.toBe(r1);
  });

  it("A18: after the latest start, days 1–29 are the committee's; day 30 is only predicted", () => {
    const start = dayNum("2027-02-09"), data = { months: { "1448-09": { startDate: "2027-02-09" } }, offset: startOffset(start, UQ) };
    expect(committeeParts(data, start + 28, UQ).source).toBe("committee"); // 29 Ramadan
    expect(committeeParts(data, start + 29, UQ).source).toBe("fallback"); // 30 Ramadan or 1 Shawwāl: not decided yet
  });
});

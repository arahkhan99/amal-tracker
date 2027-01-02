// Owner, 1 Jan 2027: "now, it is night, but when I click for Later today on the For today tab, it is showing morning
// adhkār". Later today is only what is still ahead today: after ʿAsr the morning adhkār's window has closed, and after
// midnight (before Fajr) it is still the night, their window tomorrow morning's. Fixed clocks: Chicago and London,
// summer and winter, each in its own time zone (as on the phone).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { dkey, addDays } from "../src/util.js";
import { todayGroups, setReadDone } from "../src/reading.js";

const PLACES = {
  Chicago: { tz: "America/Chicago", loc: { lat: 41.88, lng: -87.63, label: "Chicago, IL", source: "gps" } },
  London: { tz: "Europe/London", loc: { lat: 51.5074, lng: -0.1278, label: "London, UK", source: "gps" } },
};
const SEASONS = { summer: [2026, 6, 15], winter: [2027, 0, 13] }; // a Wednesday in July and in January
const ids = list => list.map(i => i.id);

for (const [place, { tz, loc }] of Object.entries(PLACES)) {
  describe(`For today's Later today at night: ${place}`, () => {
    const was = process.env.TZ;
    beforeAll(() => { process.env.TZ = tz; });
    afterAll(() => { process.env.TZ = was; });

    for (const [season, ymd] of Object.entries(SEASONS)) {
      const setup = () => {
        const day = new Date(...ymd);
        const S = store.defaultState(day);
        S.profile.onboarded = true; S.createdKey = dkey(addDays(day, -30));
        Object.assign(S.settings, { location: loc, method: "MoonsightingCommittee", asr: "hanafi", madhhab: "hanafi" });
        S.settings.dailyDeeds = ["morning", "evening"];
        const t = timesFor(day, S.settings), tn = timesFor(addDays(day, 1), S.settings);
        return { S, day, t, tn };
      };
      const mins = (d, m) => new Date(+d + m * 60000);

      it(`${season}: after ʿIshāʾ, before midnight: the morning adhkār are not under Later today`, () => {
        const { S, day, t } = setup();
        // the phone's own time zone (summer time in July)
        expect(day.getTimezoneOffset()).toBe({ Chicago: { summer: 300, winter: 360 }, London: { summer: -60, winter: 0 } }[place][season]);
        const late =new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 40);
        const afterIsha = mins(t.Isha, 15);
        // a late ʿIshāʾ (London in summer) can pass midnight: then 23:40 alone (still after Maghrib)
        const times = dkey(afterIsha) === dkey(day) ? [afterIsha, late] : [late];
        expect(late > t.Maghrib).toBe(true);
        for (const now of times) {
          const g = todayGroups(S, now);
          expect(ids(g.later)).not.toContain("morning");
          expect(ids(g.now)).toEqual(["evening"]); // the evening adhkār run through the night
          expect(g.hidden).toBe(1);
          expect(g.of).toBe(1);
        }
      });

      it(`${season}: after midnight, before Fajr: still the night, the morning adhkār are tomorrow morning's`, () => {
        const { S, day, tn } = setup();
        const night = mins(tn.Fajr, -30);
        expect(dkey(night)).toBe(dkey(addDays(day, 1))); // past midnight
        const g = todayGroups(S, night);
        expect(ids(g.later)).not.toContain("morning");
        expect(ids(g.now)).not.toContain("morning");
        expect(ids(g.now)).toEqual(["evening"]); // the evening before's, until Fajr
        expect(g.hidden).toBe(1);
      });

      it(`${season}: from Fajr they are due now; before ʿAsr the evening adhkār are later today`, () => {
        const { S, t } = setup();
        let g = todayGroups(S, mins(t.Fajr, 10));
        expect(ids(g.now)).toEqual(["morning"]);
        expect(ids(g.later)).toEqual(["evening"]);
        g = todayGroups(S, mins(t.Dhuhr, 20));
        expect(ids(g.now)).toEqual(["morning"]);
        expect(ids(g.later)).toEqual(["evening"]);
        expect(g.hidden).toBe(0);
      });

      it(`${season}: after ʿAsr, not done: left out (the window has closed); done: under Done`, () => {
        const { S, t } = setup();
        const asr = mins(t.Asr, 10);
        let g = todayGroups(S, asr);
        expect(ids(g.later)).toEqual([]);
        expect(ids(g.now)).toEqual(["evening"]);
        setReadDone(S, "morning", true, mins(t.Fajr, 20));
        g = todayGroups(S, mins(t.Maghrib, 20));
        expect(ids(g.done)).toEqual(["morning"]);
        expect(ids(g.later)).toEqual([]);
        expect(g.hidden).toBe(0);
        expect(g.of).toBe(2);
      });
    }
  });
}

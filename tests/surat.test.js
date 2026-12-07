// The sūrats read at a set time (user, 7 Dec 2026): Sūrat al-Wāqiʿah each night and Sūrat ad-Dukhān on Thursday
// night join al-Mulk, al-Kahf and Yā-Sīn; Yā-Sīn's morning runs from Fajr until Zuhr, al-Mulk and al-Wāqiʿah from
// Maghrib until Fajr; the timed ones come up in For today only in their time; "Sūrat", never "Sūrah".
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import * as pts from "../src/points.js";
import { timesFor } from "../src/times.js";
import { dkey, addDays } from "../src/util.js";
import { readItems, setReadDone, isReadDone, todayGroups, isThursdayNight, SURAH_READS } from "../src/reading.js";
import { dailyChoices } from "../src/today.js";
import { READ } from "../src/strings.js";
import { TT } from "../src/views/tools/strings-tools.js";

const THU = new Date(2026, 10, 19), TUE = new Date(2026, 10, 17);
const fresh = d => { const S = store.defaultState(d); S.profile.onboarded = true; S.createdKey = dkey(new Date(2026, 10, 1)); return S; };
const at = (S, day, p, min = 20) => new Date(+timesFor(day, S.settings)[p] + min * 60000);
const ids = list => list.map(i => i.id);

describe("the sūrats read at a set time", () => {
  it("open the right sūrat: Yā-Sīn 36, al-Mulk 67, al-Wāqiʿah 56, al-Kahf 18, ad-Dukhān 44", () => {
    expect(SURAH_READS).toEqual({ yasinAm: 36, yasinPm: 36, mulk: 67, waqiah: 56, kahf: 18, dukhan: 44 });
  });
  it("al-Wāqiʿah is a reading every night, due from Maghrib until Fajr", () => {
    const S = fresh(TUE);
    const it = now => readItems(S, now).find(i => i.id === "waqiah");
    expect(READ.item.waqiah).toBe("Sūrat al-Wāqiʿah");
    expect(it(at(S, TUE, "Asr")).now).toBe(false);
    expect(it(at(S, TUE, "Maghrib")).sub).toBe(READ.tonight);
  });
  it("ad-Dukhān is there only on Thursday night (Thursday Maghrib until Friday Fajr), kept under Friday", () => {
    const S = fresh(THU);
    expect(ids(readItems(S, at(S, THU, "Asr")))).not.toContain("dukhan");
    const night = at(S, THU, "Maghrib");
    expect(isThursdayNight(night, S.settings)).toBe(true);
    expect(ids(readItems(S, night))).toContain("dukhan");
    setReadDone(S, "dukhan", true, night);
    const fri = dkey(addDays(THU, 1));
    expect(S.tools.read[fri].dukhan).toBeGreaterThan(0);
    expect(S.days[fri].reads.dukhan).toBe(true);
    // still shown as done after midnight, until Fajr
    const late = new Date(+timesFor(addDays(THU, 1), S.settings).Fajr - 30 * 60000);
    expect(isReadDone(S, "dukhan", late)).toBe(true);
    expect(isThursdayNight(at(S, addDays(THU, 1), "Fajr"), S.settings)).toBe(false);
  });
  it("both can be chosen as daily readings and earn a provision like al-Mulk", () => {
    const S = fresh(TUE);
    expect(dailyChoices(S).reading).toEqual(expect.arrayContaining(["waqiah", "dukhan"]));
    expect(pts.READ_IDS).toEqual(expect.arrayContaining(["waqiah", "dukhan"]));
    const before = pts.provisions(S, { today: dkey(TUE) }).total;
    setReadDone(S, "waqiah", true, at(S, TUE, "Isha"));
    expect(pts.provisions(S, { today: dkey(TUE) }).total).toBe(before + 1);
  });
});

describe("For today shows the timed sūrats only in their time", () => {
  const daily = ["yasinAm", "yasinPm", "mulk", "waqiah"];
  it("morning: Yā-Sīn's morning reading, now until Zuhr; the night sūrats are not listed yet", () => {
    const S = fresh(TUE); S.settings.dailyDeeds = daily;
    const g = todayGroups(S, at(S, TUE, "Fajr"));
    expect(ids(g.now)).toEqual(["yasinAm"]);
    expect([...ids(g.later), ...ids(g.done)]).toEqual([]);
    expect(g.of).toBe(1);
    expect(g.now[0].sub).toBe(READ.nowUntil("Zuhr"));
  });
  it("after Zuhr the morning's Yā-Sīn leaves the list; after Maghrib al-Mulk and al-Wāqiʿah come up", () => {
    const S = fresh(TUE); S.settings.dailyDeeds = daily;
    expect(ids(todayGroups(S, at(S, TUE, "Dhuhr")).now)).toEqual([]);
    expect(ids(todayGroups(S, at(S, TUE, "Maghrib")).now)).toEqual(["yasinPm", "mulk", "waqiah"]);
  });
  it("a timed sūrat already done stays under Done", () => {
    const S = fresh(TUE); S.settings.dailyDeeds = daily;
    setReadDone(S, "yasinAm", true, at(S, TUE, "Fajr"));
    expect(ids(todayGroups(S, at(S, TUE, "Dhuhr")).done)).toEqual(["yasinAm"]);
  });
});

describe("spelling", () => {
  it("Sūrat, never Sūrah, in what the app shows", () => {
    // the texts, not the keys (tabSurah, searchSurah are names in code)
    const texts = o => Object.values(o).flatMap(v => (typeof v === "string" ? [v] : v && typeof v === "object" ? texts(v) : []));
    for (const t of [...texts(READ), ...texts(TT)]) expect(t).not.toMatch(/S[uū]rah\b/i);
    expect(READ.surah("Maryam")).toBe("Sūrat Maryam");
    expect(TT.tabSurah).toBe("Sūrat");
  });
});

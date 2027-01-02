// The Friday sunnah runs from Thursday's Maghrib to Friday's Maghrib (owner, 1 Jan 2027; review A17): after Friday's
// Maghrib, al-Kahf and durūd no longer show or count as Jumuʿah (src/reading.js, behind FRIDAY_ENDS_AT_MAGHRIB).
// Thursday after Maghrib already belongs to Friday, as before.
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { dkey } from "../src/util.js";
import { readItems, isJumuah, jumuahKey, isThursdayNight, setReadDone, FRIDAY_ENDS_AT_MAGHRIB } from "../src/reading.js";
import { READ } from "../src/strings.js";

const THU = new Date(2026, 10, 19), FRI = new Date(2026, 10, 20), SAT = new Date(2026, 10, 21);
const FK = dkey(FRI);
function fresh() {
  const S = store.defaultState(THU);
  S.profile.onboarded = true;
  S.createdKey = dkey(new Date(2026, 10, 1));
  return S;
}
const at = (S, day, p, min = 20) => new Date(+timesFor(day, S.settings)[p] + min * 60000);
const item = (S, now, id, extra) => readItems(S, now, extra).find(i => i.id === id);
const notDaily = S => { S.settings.dailyDeeds = store.dailyIds(S).filter(x => x !== "durud"); return S; };

describe("FRIDAY_ENDS_AT_MAGHRIB", () => {
  it("is on (the owner's rule), and exported for the owner to flip", () => {
    expect(FRIDAY_ENDS_AT_MAGHRIB).toBe(true);
  });
});

describe("isJumuah: Thursday's Maghrib to Friday's Maghrib", () => {
  it("is on from Thursday's Maghrib through Friday until its Maghrib, off after", () => {
    const S = fresh(), s = S.settings;
    expect(isJumuah(at(S, THU, "Maghrib", -1), s)).toBe(false);
    expect(isJumuah(at(S, THU, "Maghrib", 0), s)).toBe(true);
    expect(isJumuah(new Date(2026, 10, 20, 0, 30), s)).toBe(true); // after midnight, before Fajr
    expect(isJumuah(at(S, FRI, "Asr"), s)).toBe(true);
    expect(isJumuah(at(S, FRI, "Maghrib", -1), s)).toBe(true);
    expect(isJumuah(at(S, FRI, "Maghrib", 0), s)).toBe(false);
    expect(isJumuah(at(S, FRI, "Isha"), s)).toBe(false);
    expect(isJumuah(new Date(2026, 10, 20, 23, 50), s)).toBe(false);
    expect(isJumuah(at(S, SAT, "Fajr"), s)).toBe(false);
  });
  it("keeps Thursday night's day key (Friday) and ad-Dukhān's Thursday night", () => {
    const S = fresh(), s = S.settings;
    expect(jumuahKey(at(S, THU, "Maghrib", 5), s)).toBe(FK);
    expect(jumuahKey(at(S, FRI, "Isha"), s)).toBe(FK); // Friday evening is still Friday's day
    expect(isThursdayNight(at(S, THU, "Isha"), s)).toBe(true);
    expect(isThursdayNight(at(S, FRI, "Fajr"), s)).toBe(false);
  });
});

describe("For today after Friday's Maghrib", () => {
  it("al-Kahf: listed from Thursday's Maghrib until Friday's Maghrib, then gone", () => {
    const S = fresh();
    expect(item(S, at(S, THU, "Asr"), "kahf")).toBeUndefined();
    expect(item(S, at(S, THU, "Maghrib", 5), "kahf")).toMatchObject({ sub: READ.jumuahNight });
    expect(item(S, at(S, FRI, "Asr"), "kahf")).toMatchObject({ sub: READ.kahfSub("Maghrib") });
    expect(item(S, at(S, FRI, "Maghrib", 5), "kahf")).toBeUndefined();
    expect(item(S, at(S, FRI, "Isha"), "kahf")).toBeUndefined();
  });
  it("al-Kahf read on Friday stays done on Friday's record, but is no longer listed after Maghrib", () => {
    const S = fresh();
    setReadDone(S, "kahf", true, at(S, FRI, "Asr"));
    expect(item(S, at(S, FRI, "Asr", 30), "kahf")).toMatchObject({ done: true });
    expect(item(S, at(S, FRI, "Maghrib", 5), "kahf")).toBeUndefined();
    expect(S.days[FK].reads.kahf).toBe(true);
  });
  it("durūd (not a daily deed): on Jumuʿah only, so gone after Friday's Maghrib", () => {
    const S = notDaily(fresh());
    expect(item(S, at(S, THU, "Maghrib", 5), "durud")).toMatchObject({ sub: READ.durudFriday });
    expect(item(S, at(S, FRI, "Asr"), "durud")).toMatchObject({ sub: READ.durudFriday });
    expect(item(S, at(S, FRI, "Maghrib", 5), "durud")).toBeUndefined();
    expect(item(S, at(S, FRI, "Isha"), "durud")).toBeUndefined();
  });
  it("durūd as a daily deed, and in the Good deeds sheet: an ordinary day's durūd after Friday's Maghrib", () => {
    const S = fresh();
    expect(store.dailyIds(S)).toContain("durud");
    expect(item(S, at(S, FRI, "Asr"), "durud")).toMatchObject({ sub: READ.durudFriday });
    expect(item(S, at(S, FRI, "Maghrib", 5), "durud")).toMatchObject({ sub: READ.durudDaily });
    expect(item(notDaily(fresh()), at(S, FRI, "Isha"), "durud", { all: true })).toMatchObject({ sub: READ.durudDaily });
  });
});

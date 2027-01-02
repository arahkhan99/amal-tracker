import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import * as st from "../src/stats.js";
import { timesFor, currentWindow, nextPrayer, windowEnd } from "../src/times.js";
import { hijriLabel } from "../src/hijri.js";
import { planNotifications, reminderMap } from "../src/notify.js";
import { dkey, addDays, fmt12, PRAYERS } from "../src/util.js";
import { REFLECTIONS, reflectionFor } from "../src/reflections.js";

const NOW = new Date(2026, 8, 22, 14, 0); // Tue 22 Sep 2026, 2 PM local
const fresh = (created = "2026-09-01") => { const S = store.defaultState(NOW); S.createdKey = created; return S; };

describe("store: prayers and qada", () => {
  it("marking missed adds to qada and changing it removes it", () => {
    const S = fresh();
    store.setPrayer(S, "2026-09-22", "Asr", "missed", NOW);
    expect(S.qada.Asr).toBe(1);
    expect(store.addedToday(S, NOW)).toBe(1);
    store.setPrayer(S, "2026-09-22", "Asr", "ontime", NOW);
    expect(S.qada.Asr).toBe(0);
    expect(store.addedToday(S, NOW)).toBe(0);
    store.setPrayer(S, "2026-09-22", "Asr", "missed", NOW);
    store.setPrayer(S, "2026-09-22", "Asr", null, NOW);
    expect(S.qada.Asr).toBe(0);
    expect(S.days["2026-09-22"].prayers.Asr).toBeUndefined();
  });

  it("re-marking missed doesn't double count", () => {
    const S = fresh();
    store.setPrayer(S, "2026-09-22", "Fajr", "missed", NOW);
    store.setPrayer(S, "2026-09-22", "Fajr", "missed", NOW);
    expect(S.qada.Fajr).toBe(1);
  });

  it("made-up prayers count toward this month's goal and reset next month", () => {
    const S = fresh();
    S.qada.Fajr = 3;
    expect(store.madeUpPrayer(S, "Fajr", NOW)).toBe(true);
    expect(store.madeUpPrayer(S, "Fajr", NOW)).toBe(true);
    expect(S.qada.Fajr).toBe(1);
    expect(store.monthLog(S, NOW).prayers).toBe(2);
    expect(store.monthLog(S, new Date(2026, 9, 1)).prayers).toBe(0);
    S.qada.Dhuhr = 0;
    expect(store.madeUpPrayer(S, "Dhuhr", NOW)).toBe(false);
  });

  it("fasts", () => {
    const S = fresh(); S.qada.fasts = 1;
    expect(store.madeUpFast(S, NOW)).toBe(true);
    expect(store.madeUpFast(S, NOW)).toBe(false);
    expect(store.monthLog(S, NOW).fasts).toBe(1);
  });

  it("save/load round trip and normalize fills gaps", () => {
    const mem = { v: null, getItem() { return this.v; }, setItem(k, v) { this.v = v; } };
    const S = fresh(); S.profile.name = "Test"; store.setAmal(S, "2026-09-22", "quran", true, "Al-Baqarah 142");
    store.save(S, mem);
    const L = store.load(mem);
    expect(L.profile.name).toBe("Test");
    expect(L.days["2026-09-22"].amal.quran.detail).toBe("Al-Baqarah 142");
    const N = store.normalize({ days: {}, qada: { Fajr: 5 } });
    expect(N.qada.Fajr).toBe(5);
    expect(N.qada.monthLog).toEqual({});
    expect(N.settings.method).toBe("Karachi"); // the new-install default
    // existing users keep their method, including a set-up save with none (the old ISNA default)
    expect(store.normalize({ profile: { onboarded: true }, settings: { method: "NorthAmerica" } }).settings.method).toBe("NorthAmerica");
    expect(store.normalize({ profile: { onboarded: true }, settings: { lock: false } }).settings.method).toBe("NorthAmerica");
    expect(store.defaultState().settings.method).toBe("Karachi");
  });

  it("lastDetail finds the most recent earlier entry", () => {
    const S = fresh();
    store.setAmal(S, "2026-09-20", "quran", true, "Al-Baqarah 100");
    store.setAmal(S, "2026-09-21", "quran", true, "Al-Baqarah 120");
    expect(store.lastDetail(S, "quran", "2026-09-22").detail).toBe("Al-Baqarah 120");
    expect(store.lastDetail(S, "quran", "2026-09-21").detail).toBe("Al-Baqarah 100");
  });
});

describe("prayer times", () => {
  const settings = { method: "NorthAmerica", asr: "shafi", location: { lat: 41.8781, lng: -87.6298, label: "Chicago" } };

  it("Chicago ISNA times are in a sane order and range", () => {
    // Process TZ may differ from Chicago; compare against UTC reference (Chicago is UTC-5 in September).
    const t = timesFor(new Date(2026, 8, 22, 12), settings);
    for (let i = 1; i < PRAYERS.length; i++) expect(t[PRAYERS[i]] > t[PRAYERS[i - 1]]).toBe(true);
    const utcH = d => d.getUTCHours() + d.getUTCMinutes() / 60;
    expect(utcH(t.Dhuhr)).toBeGreaterThan(17.5); // ~12:44 CDT = 17:44 UTC
    expect(utcH(t.Dhuhr)).toBeLessThan(18.2);
    expect(utcH(t.Fajr)).toBeGreaterThan(10); // ~5:25 CDT
    expect(utcH(t.Fajr)).toBeLessThan(11);
  });

  it("Hanafi Asr is later than standard", () => {
    const d = new Date(2026, 8, 22, 12);
    expect(timesFor(d, { ...settings, asr: "hanafi" }).Asr > timesFor(d, settings).Asr).toBe(true);
  });

  it("current window and next prayer", () => {
    const t = timesFor(NOW, settings);
    const mid = new Date((t.Dhuhr.getTime() + t.Asr.getTime()) / 2);
    const cur = currentWindow(mid, settings);
    expect(cur.p).toBe("Dhuhr");
    expect(cur.end.getTime()).toBe(t.Asr.getTime());
    expect(nextPrayer(mid, settings).p).toBe("Asr");
    const beforeFajr = new Date(t.Fajr.getTime() - 60000);
    expect(currentWindow(beforeFajr, settings).p).toBe("Isha");
    const afterSunrise = new Date(t.Sunrise.getTime() + 60000);
    expect(currentWindow(afterSunrise, settings)).toBeNull();
    expect(windowEnd(NOW, "Fajr", settings).getTime()).toBe(t.Sunrise.getTime());
  });

  it("falls back to a default location", () => {
    const t = timesFor(NOW, { method: "NorthAmerica", asr: "shafi", location: null });
    expect(t.Fajr instanceof Date).toBe(true);
  });
});

describe("stats", () => {
  function withHistory() {
    const S = fresh("2026-09-01");
    for (let i = 1; i <= 21; i++) {
      const k = dkey(addDays(NOW, -i));
      for (const p of PRAYERS) store.setPrayer(S, k, p, p === "Asr" && i <= 3 ? "missed" : p === "Fajr" ? "congregation" : "ontime", NOW);
      store.setAmal(S, k, "quran", true, "Al-Baqarah " + (100 + i));
      store.setAmal(S, k, "morning", true);
      if (i % 3 === 0) store.setAmal(S, k, "evening", true);
    }
    return S;
  }

  it("dayPct counts prayed prayers and done amal", () => {
    const S = fresh();
    store.setPrayer(S, "2026-09-22", "Fajr", "ontime", NOW);
    store.setPrayer(S, "2026-09-22", "Dhuhr", "missed", NOW);
    store.setAmal(S, "2026-09-22", "quran", true);
    expect(st.dayPct(S, NOW, NOW)).toBe(20); // 2 of 10
    expect(st.dayPct(S, new Date(2026, 7, 1), NOW)).toBeNull(); // before tracking
    expect(st.dayPct(S, addDays(NOW, 1), NOW)).toBeNull(); // future
  });

  it("week values: Monday-based, future null", () => {
    const S = withHistory();
    const w = st.weekPcts(S, NOW);
    expect(w.length).toBe(7);
    expect(w[0]).not.toBeNull(); // Monday
    expect(w[2]).toBeNull(); // Wednesday is in the future
  });

  it("streaks and insights reflect the data", () => {
    const S = withHistory();
    expect(st.amalStreak(S, "quran", NOW)).toBe(21);
    expect(st.prayerStreak(S, NOW)).toBe(0); // Asr missed yesterday
    const { good, warn } = st.insights(S, NOW);
    expect(good.some(g => g.title.startsWith("Fajr in congregation"))).toBe(true);
    expect(good.some(g => g.title.startsWith("Qurʾān read on 21"))).toBe(true);
    expect(warn.some(w => w.title.startsWith("ʿAsr missed 3 times"))).toBe(true);
    // Salawāt and sadaqah have no daily target, so they are never the "one thing to work on"
    expect(warn.some(w => /Salawāt|Sadaqah/.test(w.title))).toBe(false);
  });

  it("status counts, month and year", () => {
    const S = withHistory();
    const c = st.statusCounts(S, 7, NOW);
    expect(c.missed).toBe(3);
    expect(c.congregation).toBe(6);
    expect(st.monthDays(S, NOW).length).toBe(30);
    const y = st.yearMonths(S, 2026, NOW);
    expect(y[8]).not.toBeNull();
    expect(y[0]).toBeNull();
    expect(st.congregationCount(S, new Date(2026, 8, 1), NOW, NOW)).toBe(21);
  });

  it("empty history gives no insights and no crash", () => {
    const S = fresh("2026-09-22");
    const { good, warn } = st.insights(S, NOW);
    expect(good).toEqual([]);
    expect(warn).toEqual([]);
  });
});

describe("notifications plan", () => {
  it("schedules pre-qada reminders only for unlogged prayers and respects toggles", () => {
    const S = fresh(); S.settings.location = { lat: 41.8781, lng: -87.6298, label: "Chicago" };
    const early = new Date(2026, 8, 22, 0, 5);
    let plan = planNotifications(S, early);
    const ids = new Set(plan.map(n => n.id));
    expect(ids.size).toBe(plan.length); // unique ids
    expect(plan.every(n => n.at > early)).toBe(true);
    expect(plan.some(n => n.title.startsWith("Evening"))).toBe(true);
    store.setPrayer(S, dkey(early), "Dhuhr", "ontime", early);
    plan = planNotifications(S, early);
    expect(plan.some(n => n.id === 2001)).toBe(false); // today's Dhuhr reminder dropped
    S.settings.preQada = false; S.settings.evening = false; S.settings.seerahNotify = false;
    expect(planNotifications(S, early).length).toBe(0);
  });
  it("reminderMap: each prayer's 'has begun' and 'ends soon' ids, so a widget log can cancel them at once", () => {
    const S = fresh(); S.settings.location = { lat: 41.8781, lng: -87.6298, label: "Chicago" };
    S.settings.prayerAlerts = true; S.settings.preQada = true;
    const early = new Date(2026, 8, 22, 0, 5);
    const plan = planNotifications(S, early), map = reminderMap(plan);
    expect(map["2026-09-22|Asr"]).toEqual([1002, 2002]);
    expect(map["2026-09-23|Fajr"]).toEqual([1010, 2010]);
    // The evening check-in and the Friday sīrah moment aren't about one prayer
    expect(Object.values(map).flat().every(id => id < 3000)).toBe(true);
    // Only the prayer-time one carries the log buttons
    expect(plan.find(n => n.id === 2002).log).toBeUndefined();
  });
});

describe("misc", () => {
  it("hijri label", () => {
    expect(hijriLabel(new Date(2026, 8, 22))).toMatch(/^\d{1,2} [A-Za-zāīūĀĪŪʿ -]+ 14\d\d$/);
  });
  it("fmt12", () => {
    expect(fmt12(new Date(2026, 0, 1, 0, 5))).toBe("12:05 AM");
    expect(fmt12(new Date(2026, 0, 1, 13, 40))).toBe("1:40 PM");
  });
  it("reflections rotate", () => {
    expect(REFLECTIONS.length).toBeGreaterThan(50);
    expect(reflectionFor(NOW).en).toBeTruthy();
  });
});

describe("cloud merge", () => {
  const base = () => { const S = fresh(); S.profile.onboarded = true; S.updatedAt = 1000; return S; };

  it("keeps the most recently edited version of each day", () => {
    const phone = base(), cloudCopy = base();
    phone.days["2026-09-20"] = { prayers: { Fajr: "ontime" }, amal: {}, note: "", u: 200 };
    cloudCopy.days["2026-09-20"] = { prayers: { Fajr: "missed" }, amal: {}, note: "", u: 100 };
    cloudCopy.days["2026-09-21"] = { prayers: { Isha: "congregation" }, amal: {}, note: "", u: 150 };
    const m = store.mergeStates(phone, cloudCopy);
    expect(m.days["2026-09-20"].prayers.Fajr).toBe("ontime");
    expect(m.days["2026-09-21"].prayers.Isha).toBe("congregation");
  });

  it("takes settings and qada from whichever side saved last", () => {
    const phone = base(), cloudCopy = base();
    phone.qada.Fajr = 5; phone.updatedAt = 1000;
    cloudCopy.qada.Fajr = 9; cloudCopy.updatedAt = 2000;
    expect(store.mergeStates(phone, cloudCopy).qada.Fajr).toBe(9);
    phone.updatedAt = 3000;
    expect(store.mergeStates(phone, cloudCopy).qada.Fajr).toBe(5);
  });

  it("a fresh phone restores the whole backup; a backup never overwrites with an unfinished setup", () => {
    const freshPhone = fresh(); freshPhone.updatedAt = 9999;
    const cloudCopy = base(); cloudCopy.profile.name = "Raheem";
    expect(store.mergeStates(freshPhone, cloudCopy).profile.name).toBe("Raheem");
    const unfinished = fresh(); unfinished.updatedAt = 9999;
    const phone = base(); phone.profile.name = "Me";
    expect(store.mergeStates(phone, unfinished).profile.name).toBe("Me");
    expect(store.mergeStates(phone, null)).toBe(phone);
  });

  it("logging stamps the day so merges can tell which is newer", () => {
    const S = fresh();
    store.setPrayer(S, "2026-09-22", "Fajr", "ontime", NOW);
    expect(S.days["2026-09-22"].u).toBeGreaterThan(0);
  });
});

describe("approximate location", () => {
  it("rounds coordinates to within a kilometre, including ones saved earlier", async () => {
    const { roundCoord } = await import("../src/util.js");
    expect(roundCoord(41.878114)).toBe(41.88);
    expect(roundCoord(-87.629798)).toBe(-87.63);
    const N = store.normalize({ days: {}, qada: {}, settings: { location: { lat: 51.5071983, lng: -0.1275983, label: "London" } } });
    expect(N.settings.location).toEqual({ lat: 51.51, lng: -0.13, label: "London", source: "unknown" });
    // worst case error stays under 1 km
    const km = (a, b, c, d) => { const R = 6371, r = Math.PI / 180; const x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r; return Math.hypot(x, y) * R; };
    expect(km(51.505, -0.125, roundCoord(51.505), roundCoord(-0.125))).toBeLessThan(1);
  });
});

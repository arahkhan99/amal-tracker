// Review A2 / A5 (1 Jan 2027): high latitudes and polar days.
// Until now adhan's default (middle of the night) filled in Fajr and ʿIshāʾ where the twilight never goes, so in
// London on 21 June (Karachi, 18°) ʿIshāʾ and Fajr met at 01:02; inside the polar circles some times were Invalid Date
// ("NaN:NaN" in the app, every iPhone widget "Open Zad"). settings.highLat chooses the rule; the default is one
// constant (HIGH_LAT_DEFAULT, the owner's choice, 2 Jan 2027: the nearest normal night; before that the literal
// Nearest day, aqrab al-ayyām). Times are compared as UTC instants: adhan works from the calendar date, so the test
// zone (America/Chicago) doesn't change them.
import { describe, it, expect } from "vitest";
import { Coordinates, CalculationMethod, PrayerTimes, Madhab } from "adhan";
import { timesFor, ishaBestBefore, HIGH_LAT_RULES, HIGH_LAT_DEFAULT, HIGH_LAT_FROM, highLatOf, angleReached } from "../src/times.js";
import { calcParts } from "../src/hijri.js";
import { dayNum } from "../src/hijri-committees.js";

const LONDON = { lat: 51.5074, lng: -0.1278 }, OSLO = { lat: 59.91, lng: 10.75 };
const JUN21 = new Date(2027, 5, 21), JUN22 = new Date(2027, 5, 22);
const st = (location, method, highLat) => ({ location, method, madhhab: "hanafi", ...(highLat ? { highLat } : {}) });
const iso = d => d.toISOString().slice(0, 16);
const min = ms => Math.round(ms / 60000);
const SIX = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"];

describe("the high-latitude rule (settings.highLat)", () => {
  it("one default constant, the nearest normal night; an unknown value falls back to it; shown above 45°", () => {
    expect(HIGH_LAT_DEFAULT).toBe("nearestNormal");
    expect(HIGH_LAT_RULES).toEqual(["nearestNormal", "nearest", "auto", "middle", "seventh", "angle"]);
    expect(highLatOf({})).toBe("nearestNormal");
    expect(highLatOf({ highLat: "bogus" })).toBe("nearestNormal");
    expect(highLatOf({ highLat: "nearest" })).toBe("nearest");
    expect(highLatOf({ highLat: "seventh" })).toBe("seventh");
    expect(HIGH_LAT_FROM).toBe(45);
  });

  it("London, 21 June (Karachi 18°): the old rule made ʿIshāʾ and Fajr meet; every rule now keeps ʿIshāʾ before Fajr", () => {
    const middle = timesFor(JUN21, st(LONDON, "Karachi", "middle")), middleNext = timesFor(JUN22, st(LONDON, "Karachi", "middle"));
    expect(iso(middle.Isha)).toBe(iso(middleNext.Fajr)); // the bug, still there for whoever picks "Middle of the night"
    for (const r of ["nearestNormal", "nearest", "auto", "seventh", "angle"]) {
      const t = timesFor(JUN21, st(LONDON, "Karachi", r)), next = timesFor(JUN22, st(LONDON, "Karachi", r));
      expect(t.Isha > t.Maghrib, r).toBe(true);
      expect(next.Fajr > t.Isha, r).toBe(true);
    }
  });

  it("London, 21 June: Nearest day (literal) takes ʿIshāʾ and Fajr from the last night the 18° twilight ended (late May)", () => {
    const t = timesFor(JUN21, st(LONDON, "Karachi", "nearest")), next = timesFor(JUN22, st(LONDON, "Karachi", "nearest"));
    // 00:46 and 00:58 BST: the nearest night on which the angle is reached is the short one at the edge of summer
    expect(iso(t.Isha)).toBe("2027-06-21T23:46");
    expect(iso(next.Fajr)).toBe("2027-06-21T23:58");
    expect(min(next.Fajr - t.Isha)).toBe(12);
    // no "best before": the middle of the night comes before ʿIshāʾ begins (review A10)
    expect(ishaBestBefore(JUN21, st(LONDON, "Karachi", "nearest"))).toBe(null);
    // Automatic above 48° is one-seventh of the night: ʿIshāʾ 22:25, Fajr 03:40 BST
    const a = timesFor(JUN21, st(LONDON, "Karachi", "auto")), an = timesFor(JUN22, st(LONDON, "Karachi", "auto"));
    expect(iso(a.Isha)).toBe("2027-06-21T21:25");
    expect(iso(an.Fajr)).toBe("2027-06-22T02:40");
    expect(ishaBestBefore(JUN21, st(LONDON, "Karachi", "auto")) > a.Isha).toBe(true);
  });

  it("Oslo, 21 June (MWL): Nearest day ʿIshāʾ 00:55, Fajr 01:29 CEST; Automatic ʿIshāʾ 23:28, Fajr 03:10", () => {
    const t = timesFor(JUN21, st(OSLO, "MuslimWorldLeague", "nearest")), next = timesFor(JUN22, st(OSLO, "MuslimWorldLeague", "nearest"));
    expect(iso(t.Isha)).toBe("2027-06-21T22:55");
    expect(iso(next.Fajr)).toBe("2027-06-21T23:29");
    const a = timesFor(JUN21, st(OSLO, "MuslimWorldLeague", "auto")), an = timesFor(JUN22, st(OSLO, "MuslimWorldLeague", "auto"));
    expect(iso(a.Isha)).toBe("2027-06-21T21:28");
    expect(iso(an.Fajr)).toBe("2027-06-22T01:10");
  });

  it("where the twilight always ends (Chicago) Nearest day and Automatic are exactly what Zad computed before", () => {
    const CHI = { lat: 41.8781, lng: -87.6298 };
    const legacy = (d, m) => { const p = CalculationMethod[m](); p.madhab = Madhab.Hanafi; return new PrayerTimes(new Coordinates(CHI.lat, CHI.lng), d, p); };
    for (const m of ["NorthAmerica", "MuslimWorldLeague", "Karachi"]) {
      for (let i = 0; i < 365; i += 7) {
        const d = new Date(2027, 0, 1 + i), old = legacy(d, m);
        for (const r of ["nearestNormal", "nearest", "auto", "middle"]) {
          const t = timesFor(d, st(CHI, m, r));
          expect(+t.Fajr, `${m} ${r} ${d.toDateString()}`).toBe(+old.fajr);
          expect(+t.Isha, `${m} ${r} ${d.toDateString()}`).toBe(+old.isha);
        }
      }
    }
  });

  it("the twilight test: London reaches 18° in mid-May and mid-August, not at midsummer", () => {
    expect(angleReached(new Date(2027, 4, 10), 18, LONDON.lat, LONDON.lng)).toBe(true);
    expect(angleReached(JUN21, 18, LONDON.lat, LONDON.lng)).toBe(false);
    expect(angleReached(new Date(2027, 7, 10), 18, LONDON.lat, LONDON.lng)).toBe(true);
    expect(angleReached(JUN21, 15, 41.88, -87.63)).toBe(true);
  });
});

describe("the nearest normal night (the default, the owner 2 Jan 2027)", () => {
  // Karachi 18° (the default method). A normal night: the angle is reached and ʿIshāʾ begins before its middle.
  const CITIES = {
    London: { loc: LONDON, isha: "22:39", fajr: "01:35", gap: 176, first: "2027-05-11", last: "2027-07-31" },
    Manchester: { loc: { lat: 53.4808, lng: -2.2426 }, isha: "22:46", fajr: "01:43", gap: 177, first: "2027-05-04", last: "2027-08-07" },
    Edinburgh: { loc: { lat: 55.9533, lng: -3.1883 }, isha: "22:47", fajr: "01:47", gap: 180, first: "2027-04-26", last: "2027-08-15" },
    Oslo: { loc: { lat: 59.9139, lng: 10.7522 }, isha: "21:43", fajr: "00:54", gap: 191, first: "2027-04-14", last: "2027-08-27" },
  };
  const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const P = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
  const year = () => Array.from({ length: 365 }, (_, i) => new Date(2027, 0, 1 + i));
  /** The nights (dated by their evening) whose ʿIshāʾ or next Fajr the rule moves from the angle's own time. */
  const affected = loc => year().filter(d => {
    const n = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    return +timesFor(d, st(loc, "Karachi")).Isha !== +timesFor(d, st(loc, "Karachi", "middle")).Isha
      || +timesFor(n, st(loc, "Karachi")).Fajr !== +timesFor(n, st(loc, "Karachi", "middle")).Fajr;
  }).map(key);

  for (const [name, c] of Object.entries(CITIES)) {
    it(`${name}, 21 June: ʿIshāʾ ${c.isha}, Fajr ${c.fajr} UTC, ${c.gap} minutes apart, a "best before" after ʿIshāʾ`, () => {
      const t = timesFor(JUN21, st(c.loc, "Karachi")), next = timesFor(JUN22, st(c.loc, "Karachi"));
      expect(iso(t.Isha)).toBe(`2027-06-21T${c.isha}`);
      expect(iso(next.Fajr)).toBe(`2027-06-22T${c.fajr}`);
      expect(min(next.Fajr - t.Isha)).toBe(c.gap);
      expect(ishaBestBefore(JUN21, st(c.loc, "Karachi")) > t.Isha).toBe(true);
    });

    it(`${name}: the affected nights are ${c.first} to ${c.last}; ʿIshāʾ begins before the middle of every night of the year`, () => {
      const days = affected(c.loc);
      expect(days[0]).toBe(c.first);
      expect(days[days.length - 1]).toBe(c.last);
      // one unbroken run of summer nights
      expect(Math.round((P(c.last) - P(c.first)) / 864e5) + 1).toBe(days.length);
      // the first affected night keeps the night before's clock times (it is the nearest normal one)
      const f = P(c.first), before = new Date(f.getFullYear(), f.getMonth(), f.getDate() - 1);
      expect(min(timesFor(f, st(c.loc, "Karachi")).Isha - timesFor(before, st(c.loc, "Karachi")).Isha)).toBe(24 * 60);
      for (const d of year()) {
        const t = timesFor(d, st(c.loc, "Karachi")), n = timesFor(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1), st(c.loc, "Karachi"));
        expect(t.Isha > t.Maghrib && t.Fajr < t.Sunrise && n.Fajr > t.Isha, key(d)).toBe(true);
        expect(ishaBestBefore(d, st(c.loc, "Karachi")), key(d)).not.toBe(null);
      }
    });
  }

  it("the nearest normal night wins from either side: London takes May's night until 20 June, August's from 21 June", () => {
    const s = st(LONDON, "Karachi");
    const clock = d => d.toISOString().slice(11, 16);
    expect(clock(timesFor(new Date(2027, 5, 20), s).Isha)).toBe(clock(timesFor(new Date(2027, 4, 10), s).Isha));
    expect(clock(timesFor(JUN21, s).Isha)).toBe(clock(timesFor(new Date(2027, 7, 1), s).Isha));
  });

  it("Moonsighting Committee keeps its own seasonal rule", () => {
    const a = timesFor(JUN21, st(LONDON, "MoonsightingCommittee")), b = timesFor(JUN21, st(LONDON, "MoonsightingCommittee", "middle"));
    expect(+a.Isha).toBe(+b.Isha);
    expect(+a.Fajr).toBe(+b.Fajr);
  });

  it("where every night is normal (Chicago, Karachi, Makkah) the times are exactly the angle's, every day of the year", () => {
    const places = [
      [{ lat: 41.8781, lng: -87.6298 }, ["NorthAmerica", "MuslimWorldLeague", "Karachi"]],
      [{ lat: 24.8607, lng: 67.0011 }, ["Karachi"]],
      [{ lat: 21.4225, lng: 39.8262 }, ["UmmAlQura", "Karachi"]],
    ];
    for (const [loc, methods] of places) for (const m of methods) for (const d of year()) {
      const t = timesFor(d, st(loc, m)), plain = timesFor(d, st(loc, m, "middle"));
      for (const k of SIX) expect(+t[k], `${loc.lat} ${m} ${key(d)} ${k}`).toBe(+plain[k]);
    }
  });

  it("a year of times for a new place is quick (the normal nights are kept per place and year)", () => {
    const loc = { lat: 57.1497, lng: -2.0943 }, t0 = performance.now(); // Aberdeen
    for (const d of year()) timesFor(d, st(loc, "Karachi"));
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe("polar days never give Invalid Date (review A5)", () => {
  const places = { Tromso: { lat: 69.65, lng: 18.96 }, Svalbard: { lat: 78.2, lng: 15.6 }, McMurdo: { lat: -77.85, lng: 166.67 } };
  for (const [name, loc] of Object.entries(places)) {
    it(`${name}: every rule, midsummer and midwinter, all six times are real dates`, () => {
      for (const r of HIGH_LAT_RULES) for (const d of [new Date(2027, 5, 21), new Date(2027, 11, 21), new Date(2027, 2, 20)]) {
        const t = timesFor(d, st(loc, "MuslimWorldLeague", r));
        for (const k of SIX) expect(Number.isFinite(+t[k]), `${name} ${r} ${d.toDateString()} ${k}`).toBe(true);
      }
    });
    it(`${name}: the nearest normal night, every day of the year, real times in the day's order (polar fallback)`, () => {
      for (let i = 0; i < 365; i++) {
        const d = new Date(2027, 0, 1 + i), t = timesFor(d, st(loc, "MuslimWorldLeague"));
        for (const k of SIX) expect(Number.isFinite(+t[k]), `${name} ${d.toDateString()} ${k}`).toBe(true);
        expect(t.Fajr < t.Sunrise && t.Isha > t.Maghrib, `${name} ${d.toDateString()}`).toBe(true);
      }
    });
  }
  it("midsummer inside the polar circles: a normal night's times don't fit the (borrowed) day, so adhan's stay", () => {
    for (const loc of [places.Tromso, places.Svalbard]) {
      const a = timesFor(JUN21, st(loc, "MuslimWorldLeague")), b = timesFor(JUN21, st(loc, "MuslimWorldLeague", "middle"));
      expect(+a.Isha).toBe(+b.Isha);
      expect(+a.Fajr).toBe(+b.Fajr);
    }
  });
});

describe("Umm al-Qura: ʿIshāʾ 120 minutes after Maghrib on the nights of Ramadan (review D)", () => {
  it("the eve of 1 Ramadan 1448 and the nights of Ramadan; 90 minutes the night before and on the eve of Eid", () => {
    const MAKKAH = { lat: 21.4225, lng: 39.8262 }, s = st(MAKKAH, "UmmAlQura");
    let first = null; // 1 Ramadan 1448 by the Umm al-Qura calendar (8 Feb 2027)
    for (let i = 0; i < 40 && !first; i++) { const d = new Date(2027, 0, 20 + i), k = `2027-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; const p = calcParts(dayNum(k)); if (p?.m === 9 && p.d === 1) first = d; }
    expect(first.toDateString()).toBe(new Date(2027, 1, 8).toDateString());
    const gap = d => min(timesFor(d, s).Isha - timesFor(d, s).Maghrib);
    const day = n => new Date(first.getFullYear(), first.getMonth(), first.getDate() + n);
    expect(gap(day(-2))).toBe(90); // the night of 29 Shaʿbān
    expect(gap(day(-1))).toBe(120); // the first night of Ramadan (the eve of 1 Ramadan)
    expect(gap(day(0))).toBe(120);
    expect(gap(day(10))).toBe(120);
  });
});

// Set-up's "Skip for now" on the location step (UI review A3, 1 Jan 2027): a stand-in city from the phone's time zone
// (geo-cities.cityForTimeZone, the offline GeoNames list), kept as a guess: Today says "Location not set" until one
// is set (travel.locationUnset), and You're all set shows a warning instead of a tick.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { parseCities, cityForTimeZone } from "../src/geo-cities.js";
import { locationUnset, locationSummary, travelEnabled } from "../src/travel.js";
import * as store from "../src/store.js";

const L = parseCities(JSON.parse(fs.readFileSync(new URL("../public/geo/cities.json", import.meta.url), "utf8")));
const city = (tz, off) => cityForTimeZone(L, tz, off)?.label || null;

describe("cityForTimeZone", () => {
  it("finds the zone's own city, with most people", () => {
    expect(city("Europe/London", 0)).toMatch(/^London, .*GB$/);
    expect(city("America/Chicago", -360)).toMatch(/^Chicago, .*US$/);
    expect(city("Asia/Karachi", 300)).toMatch(/^Karachi, .*PK$/);
    expect(city("Asia/Kolkata", 330)).toMatch(/^Kolkata, .*IN$/);
    expect(city("Asia/Riyadh", 180)).toMatch(/^Riyadh, .*SA$/);
    expect(city("Africa/Cairo", 120)).toMatch(/^Cairo, .*EG$/);
  });
  it("reads three-part zones and underscores, and a name that only starts the city's", () => {
    expect(city("America/Indiana/Indianapolis", -300)).toMatch(/^Indianapolis, .*US$/);
    expect(city("America/Argentina/Buenos_Aires", -180)).toMatch(/^Buenos Aires, .*AR$/);
    expect(city("America/New_York", -300)).toMatch(/^New York.*US$/);
  });
  it("skips a same-named place whose longitude doesn't fit the offset", () => {
    const r = cityForTimeZone(L, "America/Santiago", -180);
    expect(r).not.toBeNull();
    expect(r.lng).toBeLessThan(-60); // Chile, not Santiago de Compostela
  });
  it("gives up on zones without a city", () => {
    expect(cityForTimeZone(L, "UTC", 0)).toBeNull();
    expect(cityForTimeZone(L, "Etc/GMT+5", -300)).toBeNull();
    expect(cityForTimeZone(L, "", 0)).toBeNull();
    expect(cityForTimeZone(L, "Europe/Nowhere_Such_Place", 60)).toBeNull();
  });
});

describe("a guessed location", () => {
  const guess = { lat: 51.51, lng: -0.13, label: "London, England, GB", source: "city", guess: "tz" };
  it("counts as not set, and never as a GPS one the travel check would move", () => {
    expect(locationUnset({ location: guess })).toBe(true);
    expect(locationUnset({ location: null })).toBe(true);
    expect(locationUnset({ location: { ...guess, guess: undefined } })).toBe(false);
    expect(locationSummary({ location: guess })).toMatchObject({ kind: "none", label: guess.label });
    expect(travelEnabled({ location: guess, autoLocation: true })).toBe(false);
  });
  it("survives a save and load (store.normalize keeps the mark and the source)", () => {
    const s = store.normalize({ settings: { location: guess }, profile: { onboarded: true } });
    expect(s.settings.location).toMatchObject({ source: "city", guess: "tz" });
  });
});

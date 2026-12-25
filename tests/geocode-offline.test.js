// Offline city list (src/geo-cities.js, public/geo/cities.json from scripts/geo/build-cities.mjs, Dec 2026):
// ranking, accents, short queries, the label, and cityName()'s fallback to the nearest listed town when the
// BigDataCloud lookup fails. Uses the real built file; nothing here goes online.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import fs from "node:fs";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false, getPlatform: () => "web" } }));

const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const calls = [];
globalThis.fetch = vi.fn(async url => { calls.push(String(url)); throw new TypeError("offline"); });

const geo = await import("../src/geo-cities.js");
const { searchCity, cityName } = await import("../src/platform.js");
const DATA = JSON.parse(fs.readFileSync(new URL("../public/geo/cities.json", import.meta.url), "utf8"));
const labels = r => r.map(x => x.label);

beforeEach(() => { mem.clear(); calls.length = 0; });

describe("the built file", () => {
  it("is GeoNames cities5000, compact, with districts after towns", () => {
    expect(DATA.source).toMatch(/GeoNames cities5000/);
    const size = fs.statSync(new URL("../public/geo/cities.json", import.meta.url)).size;
    expect(size).toBeLessThan(2.5 * 1024 * 1024);
    const L = geo.parseCities(DATA);
    expect(L.n).toBeGreaterThan(50000);
    expect(L.sections).toBeGreaterThan(40000);
    expect(L.sections).toBeLessThan(L.n);
    expect(L.name[0]).toBe("Shanghai"); // most people first
  });
});

describe("fold", () => {
  it("drops accents, case, apostrophes and dots; hyphens are spaces", () => {
    expect(geo.fold("São Paulo")).toBe("sao paulo");
    expect(geo.fold("Düsseldorf")).toBe("dusseldorf");
    expect(geo.fold("Kraków")).toBe("krakow");
    expect(geo.fold("Łódź")).toBe("lodz");
    expect(geo.fold("St. John's")).toBe("st johns");
    expect(geo.fold("Saint-Étienne")).toBe("saint etienne");
    expect(geo.fold("  Lombard  ")).toBe("lombard");
  });
});

describe("searchCities: ranking (a small made-up list)", () => {
  // rows are in population order, as the build writes them; the last one is a district (sections = 5)
  const L = geo.parseCities({
    countries: { US: "United States", GB: "United Kingdom", CA: "Canada", SA: "Saudi Arabia" },
    admins: ["US\tIL\tIllinois", "GB\tENG\tEngland", "CA\t08\tOntario", "SA\t14\tMecca Region", "US\tOH\tOhio"],
    sections: 6,
    rows: [
      "Londonderry\t5500\t-732\t1",
      "London\t5151\t-13\t1\tLondres|Londra",
      "London\t4298\t-8124\t2",
      "Makkah\t2143\t3983\t3\tMecca|La Mecque|Mekka",
      "Lombard\t4188\t-8801\t0",
      "New London\t4136\t-7210\t4",
      "London Bridge\t5151\t-9\t1",
    ].join("\n"),
  });

  it("exact names first, then names that start with the query, then other spellings, then later words", () => {
    expect(labels(geo.searchCities(L, "london"))).toEqual(["London, England, GB", "London, Ontario, CA", "Londonderry, England, GB", "New London, Ohio, US"]);
    // no exact match: every name that starts with "lond", most people first, then a later word
    expect(labels(geo.searchCities(L, "lond"))).toEqual(["Londonderry, England, GB", "London, England, GB", "London, Ontario, CA", "New London, Ohio, US"]);
  });

  it("a district named after a city already listed is left out", () => {
    expect(labels(geo.searchCities(L, "london b"))).toEqual(["London Bridge, England, GB"]); // alone it still shows
    expect(labels(geo.searchCities(L, "lond"))).not.toContain("London Bridge, England, GB");
  });

  it("other spellings from GeoNames find the city under its own name", () => {
    expect(labels(geo.searchCities(L, "Mecca"))).toEqual(["Makkah, Mecca Region, SA"]);
    expect(labels(geo.searchCities(L, "la mecque"))).toEqual(["Makkah, Mecca Region, SA"]);
    expect(labels(geo.searchCities(L, "mekk"))).toEqual(["Makkah, Mecca Region, SA"]);
    expect(labels(geo.searchCities(L, "londres"))).toEqual(["London, England, GB"]);
  });

  it("text after a comma narrows by state/province or country", () => {
    expect(labels(geo.searchCities(L, "London, Ontario"))).toEqual(["London, Ontario, CA"]);
    expect(labels(geo.searchCities(L, "london, canada"))).toEqual(["London, Ontario, CA"]);
    expect(labels(geo.searchCities(L, "London, GB"))).toEqual(["London, England, GB", "Londonderry, England, GB"]);
    expect(labels(geo.searchCities(L, "Lombard, IL"))).toEqual(["Lombard, Illinois, US"]);
    expect(labels(geo.searchCities(L, "Lombard, Illinois, US"))).toEqual(["Lombard, Illinois, US"]);
    expect(geo.searchCities(L, "Lombard, Ohio")).toEqual([]);
  });

  it("empty and one-letter queries find nothing", () => {
    for (const q of ["", "  ", "l", " L ", ",", ", London", null, undefined]) expect(geo.searchCities(L, q)).toEqual([]);
    expect(geo.searchCities(L, "lo").length).toBeGreaterThan(0);
  });

  it("returns at most the limit", () => {
    expect(geo.searchCities(L, "lo", 2)).toHaveLength(2);
  });
});

describe("searchCity (src/platform.js) over the real list", () => {
  beforeAll(() => geo.configureCities({ data: DATA }));

  it("label is \"place, state/province, country code\" with coordinates rounded to 2 dp", async () => {
    const [r] = await searchCity("Lombard");
    expect(r).toEqual({ lat: 41.88, lng: -88.01, label: "Lombard, Illinois, US" });
    expect(Object.keys(r).sort()).toEqual(["label", "lat", "lng"]);
  });

  it("prefix: \"lomb\" finds Lombard first", async () => {
    expect((await searchCity("lomb"))[0].label).toBe("Lombard, Illinois, US");
  });

  it("accents and case don't matter both ways", async () => {
    for (const q of ["Sao Paulo", "são paulo", "SAO PAULO"]) expect((await searchCity(q))[0].label).toBe("São Paulo, São Paulo, BR");
    expect((await searchCity("zurich"))[0].label).toMatch(/^Zürich, /);
    expect((await searchCity("Dusseldorf"))[0].label).toMatch(/^Düsseldorf, /);
  });

  it("the big city comes first among places with the same name", async () => {
    expect((await searchCity("London"))[0].label).toBe("London, England, GB");
    expect((await searchCity("Paris"))[0].label).toMatch(/^Paris, .*, FR$/);
    expect((await searchCity("Medina"))[0].label).toMatch(/^Madinah, .*, SA$/); // GeoNames' other spelling
    expect((await searchCity("makkah"))[0].label).toMatch(/^Makkah, .*, SA$/);
    expect((await searchCity("Mecca"))[0].label).toMatch(/^Makkah, .*, SA$/);
  });

  it("up to 8 results; nothing for a too-short query; no request at all (the list is already in memory)", async () => {
    expect(await searchCity("san")).toHaveLength(8);
    expect(await searchCity("")).toEqual([]);
    expect(await searchCity("a")).toEqual([]);
    expect(await searchCity("qqqzzz")).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("loadCities", () => {
  it("is lazy, loads once, and tries again after a failed load", async () => {
    let n = 0, fail = true;
    geo.configureCities({ url: "geo/cities.json", fetch: async u => { n++; if (fail) return { ok: false, status: 404 }; expect(u).toBe("geo/cities.json"); return { ok: true, json: async () => DATA }; } });
    expect(geo.citiesLoaded()).toBe(false);
    expect(n).toBe(0); // nothing until asked
    await expect(searchCity("Leeds")).rejects.toThrow();
    fail = false;
    const [a] = await Promise.all([searchCity("Leeds"), searchCity("York")]);
    expect(a[0].label).toBe("Leeds, England, GB");
    expect(n).toBe(2);
    await searchCity("Bristol");
    expect(n).toBe(2);
    expect(geo.citiesLoaded()).toBe(true);
  });
});

describe("cityName: offline fallback to the nearest listed town", () => {
  it("not loaded on the web: the generic label, and the list is not fetched just for that", async () => {
    let n = 0;
    geo.configureCities({ fetch: async () => { n++; return { ok: true, json: async () => DATA }; } });
    expect(await cityName(41.88, -87.63)).toBe("Your location");
    expect(n).toBe(0);
  });

  it("once loaded: the nearest town, in the same style as the online name, and not kept", async () => {
    geo.configureCities({ data: DATA });
    expect(await cityName(41.88, -88.01)).toBe("Lombard, IL");
    expect(await cityName(51.51, -0.13)).toBe("London, United Kingdom");
    expect(await cityName(43.65, -79.38)).toBe("Toronto, Ontario");
    expect(await cityName(21.42, 39.83)).toBe("Makkah, Saudi Arabia");
    expect(await cityName(0, -140)).toBe("Your location"); // the middle of the Pacific
    expect(mem.get("zad-geo-names") ?? null).toBeNull(); // the online lookup is tried again next time
  });

  it("prefers a town to a district of it (Chicago, not Chicago Loop)", () => {
    const c = geo.nearestCity(geo.parseCities(DATA), 41.88, -87.63);
    expect(c).toMatchObject({ name: "Chicago", cc: "US", code: "IL" });
  });
});

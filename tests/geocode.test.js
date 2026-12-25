// Place names (src/platform.js cityName / searchCity, Dec 2026): reverse-geocode results are kept per ~5 km cell,
// shared while a lookup is under way, and failures are quiet. City search is offline (tests/geocode-offline.test.js).
// The network is a fake; nothing here goes online.
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false, getPlatform: () => "web" } }));

const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const calls = [];
let reply = () => ({ ok: true, json: async () => ({ city: "Chicago", countryCode: "US", principalSubdivisionCode: "US-IL" }) });
globalThis.fetch = vi.fn(async url => { calls.push(String(url)); return reply(url); });

const { cityName, searchCity } = await import("../src/platform.js");
const { checkTravel, _resetTravel } = await import("../src/travel.js");
const store = await import("../src/store.js");

beforeEach(() => {
  mem.clear(); calls.length = 0;
  reply = () => ({ ok: true, json: async () => ({ city: "Chicago", countryCode: "US", principalSubdivisionCode: "US-IL" }) });
});

describe("cityName", () => {
  it("asks once per place: a nearby position (same ~5 km cell) uses the kept name", async () => {
    expect(await cityName(41.88, -87.63)).toBe("Chicago, IL");
    expect(await cityName(41.89, -87.64)).toBe("Chicago, IL");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("latitude=41.88&longitude=-87.63"); // the phone's own position is what's sent
    // another place: a new lookup
    reply = () => ({ ok: true, json: async () => ({ city: "London", countryCode: "GB", countryName: "UK" }) });
    expect(await cityName(51.51, -0.13)).toBe("London, United Kingdom");
    expect(calls).toHaveLength(2);
  });

  it("two callers at once share one request", async () => {
    const [a, b] = await Promise.all([cityName(41.88, -87.63), cityName(41.88, -87.63)]);
    expect([a, b]).toEqual(["Chicago, IL", "Chicago, IL"]);
    expect(calls).toHaveLength(1);
  });

  it("failures are quiet and not kept: offline, HTTP errors (a fair-use 402), bad JSON", async () => {
    reply = () => { throw new TypeError("offline"); };
    expect(await cityName(41.88, -87.63)).toBe("Your location");
    reply = () => ({ ok: false, status: 402, json: async () => ({}) });
    expect(await cityName(41.88, -87.63)).toBe("Your location");
    reply = () => ({ ok: true, json: async () => { throw new SyntaxError("x"); } });
    expect(await cityName(41.88, -87.63)).toBe("Your location");
    expect(mem.get("zad-geo-names") ?? null).toBeNull();
    reply = () => ({ ok: true, json: async () => ({ city: "Chicago", countryCode: "US", principalSubdivisionCode: "US-IL" }) });
    expect(await cityName(41.88, -87.63)).toBe("Chicago, IL");
  });

  it("an expired name is looked up again, and kept if the lookup fails", async () => {
    await cityName(41.88, -87.63);
    const c = JSON.parse(mem.get("zad-geo-names"));
    for (const k of Object.keys(c)) c[k][1] = Date.now() - 200 * 864e5;
    mem.set("zad-geo-names", JSON.stringify(c));
    reply = () => { throw new TypeError("offline"); };
    expect(await cityName(41.88, -87.63)).toBe("Chicago, IL");
    expect(calls).toHaveLength(2);
  });

  it("keeps at most 60 places, the newest", async () => {
    for (let i = 0; i < 70; i++) await cityName(10 + i * 0.1, 20);
    expect(Object.keys(JSON.parse(mem.get("zad-geo-names")))).toHaveLength(60);
    calls.length = 0;
    await cityName(10 + 69 * 0.1, 20); // newest: kept
    await cityName(10, 20); // oldest: dropped
    expect(calls).toHaveLength(1);
  });
});

describe("searchCity", () => {
  it("searches the bundled list: the only request is the app's own geo/cities.json, never what was typed", async () => {
    const data = fs.readFileSync(new URL("../public/geo/cities.json", import.meta.url), "utf8");
    reply = () => ({ ok: true, json: async () => JSON.parse(data) });
    const r = await searchCity("Leicester");
    expect(r[0]).toEqual({ lat: 52.64, lng: -1.13, label: "Leicester, England, GB" });
    await searchCity("Bradford");
    expect(calls).toEqual(["geo/cities.json"]); // loaded once, relative to the app; no query in any URL
  });
});

describe("travel: no name found", () => {
  const S0 = () => { const S = store.defaultState(new Date(2026, 10, 5)); S.profile.onboarded = true; S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago, IL", source: "gps" }; return S; };
  const deps = (pos, name = async () => "Your location") => ({ locationGranted: async () => true, quietPosition: async () => pos, cityName: name, commit: vi.fn(), toast: vi.fn(), now: 1e12 });

  it("a short move (under 25 km) keeps the place name it had", async () => {
    _resetTravel();
    const S = S0(), d = deps({ lat: 41.93, lng: -87.63 }); // ~5.5 km north
    expect(await checkTravel(S, d)).toBe(true);
    expect(S.settings.location).toMatchObject({ lat: 41.93, label: "Chicago, IL", source: "gps" });
    expect(d.toast).not.toHaveBeenCalled();
  });

  it("a real trip still gets the generic name", async () => {
    _resetTravel();
    const S = S0(), d = deps({ lat: 43.04, lng: -87.91 }); // Milwaukee
    await checkTravel(S, d);
    expect(S.settings.location.label).toBe("Current location");
  });
});

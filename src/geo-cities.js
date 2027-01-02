// Offline city list for Settings → Location → "Choose a city" and the offline fallback of cityName() (src/platform.js).
// Data: public/geo/cities.json, built by scripts/geo/build-cities.mjs from GeoNames (geonames.org, CC BY 4.0):
// every place with 5,000+ people, most people first. The file ships inside the app and is fetched on the first
// search only (never at app start), then kept in memory. What someone types never leaves the phone.

let url = "geo/cities.json"; // relative to the app (vite base "./"), like public/quran/ in src/tools/quran-data.js
let fetchImpl = (...a) => fetch(...a);
let loading = null, list = null;

/** Point the loader elsewhere, inject fetch, or hand it the parsed JSON directly (tests). Forgets a loaded list. */
export function configureCities({ url: u, fetch: f, data } = {}) {
  if (u) url = u;
  if (f) fetchImpl = f;
  loading = null;
  list = data ? parseCities(data) : null;
}

/** True once the list is in memory (the cityName fallback only uses it then on the web). */
export const citiesLoaded = () => !!list;

/** Load (once) and parse the list. Throws when the file can't be read; a later call tries again. */
export function loadCities() {
  if (list) return Promise.resolve(list);
  if (!loading) {
    loading = Promise.resolve(fetchImpl(url))
      .then(r => { if (!r.ok) throw new Error(`cities: ${r.status}`); return r.json(); })
      .then(j => (list = parseCities(j)));
    loading.catch(() => { loading = null; });
  }
  return loading;
}

/**
 * Fold a name or query for matching: no accents or case ("São Paulo" → "sao paulo"), a few letters that don't
 * decompose (ß, ø, ł...), no apostrophes or dots, hyphens as spaces. The build script uses the same folding.
 */
export function fold(s) {
  s = String(s || "");
  // eslint-disable-next-line no-control-regex
  if (!/^[\x00-\x7f]*$/.test(s)) {
    s = s.normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/ß/g, "ss").replace(/[øØ]/g, "o").replace(/[œŒ]/g, "oe").replace(/[æÆ]/g, "ae").replace(/[łŁ]/g, "l").replace(/[đĐ]/g, "d").replace(/ı/g, "i");
  }
  return s.toLowerCase().replace(/['’‘`ʻʼ.]/g, "").replace(/[-‐‑–—_/,()]+/g, " ").replace(/\s+/g, " ").trim();
}

/** The JSON (see the build script header) as columns, with folded names ready for matching. */
export function parseCities(j) {
  const admins = j.admins.map(a => { const [cc, code, name] = a.split("\t"); return { cc, code, name, key: fold(name), country: fold(j.countries?.[cc] || "") }; });
  const rows = j.rows ? j.rows.split("\n") : [];
  const n = rows.length;
  const L = { n, name: new Array(n), key: new Array(n), alt: new Array(n), lat: new Float64Array(n), lng: new Float64Array(n), adm: new Uint16Array(n), admins, countries: j.countries || {},
    sections: Number.isInteger(j.sections) ? j.sections : n }; // rows from here on are districts of a bigger place
  for (let i = 0; i < n; i++) {
    const c = rows[i].split("\t");
    L.name[i] = c[0]; L.key[i] = fold(c[0]);
    L.lat[i] = Number(c[1]) / 100; L.lng[i] = Number(c[2]) / 100;
    L.adm[i] = parseInt(c[3], 36) || 0;
    L.alt[i] = c[4] ? c[4].split("|").map(fold) : null;
  }
  return L;
}

/** "Lombard, Illinois, US": the place, its state/province (when GeoNames has one) and country code. */
export function cityLabel(L, i) {
  const a = L.admins[L.adm[i]] || {};
  return [L.name[i], a.name, a.cc].filter(Boolean).join(", ");
}

/**
 * How well row i matches the folded query k: 0 exact (its name or another spelling), 1 its name starts with it,
 * 2 another one-word spelling does ("mekk" → Makkah; longer spellings such as "New York Van Java" for Jakarta only
 * count in full), 3 a later word of its name does; -1 no match.
 */
function rank(L, i, k) {
  const key = L.key[i], alt = L.alt[i];
  if (key === k || (alt && alt.includes(k))) return 0;
  if (key.startsWith(k)) return 1;
  if (alt && alt.some(a => a.startsWith(k) && !a.includes(" "))) return 2;
  if (key.includes(" " + k)) return 3;
  return -1;
}

/** "…, Illinois" / "…, IL" / "…, United States" / "…, US": row i is in every place named after the commas. */
function inPlace(L, i, wheres) {
  const a = L.admins[L.adm[i]];
  if (!a) return false;
  const cc = a.cc.toLowerCase(), code = /^[a-z]+$/i.test(a.code) ? a.code.toLowerCase() : "";
  return wheres.every(w => w === cc || w === code || (a.key && a.key.startsWith(w)) || (a.country && a.country.startsWith(w)));
}

export const MIN_QUERY = 2;
/** platform.cityName's label when no name could be found (offline, nothing listed within 30 km). */
export const GENERIC_PLACE = "Your location";

/**
 * Search the list: [{ lat, lng, label, i }], best first. Exact names, then names that start with the query,
 * then other spellings, then a later word ("paulo" → São Paulo); within each, more people first (the file's order).
 * Text after a comma narrows by state/province or country ("Springfield, IL", "London, Canada").
 */
export function searchCities(L, q, limit = 8) {
  const [place, ...rest] = String(q || "").split(",");
  const k = fold(place);
  if (k.length < MIN_QUERY) return [];
  const wheres = rest.map(fold).filter(Boolean);
  const tiers = [[], [], [], []], room = limit * 2; // spare room for near-duplicates dropped below
  for (let i = 0; i < L.n; i++) {
    const t = rank(L, i, k);
    if (t < 0 || tiers[t].length >= room || (wheres.length && !inPlace(L, i, wheres))) continue;
    tiers[t].push(i);
    if (t === 0 && tiers[0].length >= room) break; // rows are in population order: nothing later can beat these
  }
  const out = [];
  for (const i of tiers.flat()) {
    const label = cityLabel(L, i), lat = L.lat[i], lng = L.lng[i];
    // the same place twice (a town and a district of it with one name): keep the first
    if (out.some(o => o.label === label && Math.abs(o.lat - lat) + Math.abs(o.lng - lng) < 0.2)) continue;
    // a district named after a city already listed ("Zürich (Kreis 3)" under Zürich): the city is enough
    if (i >= L.sections && out.some(o => o.i < L.sections && L.key[i].startsWith(L.key[o.i]) && L.admins[L.adm[o.i]].cc === L.admins[L.adm[i]].cc)) continue;
    out.push({ lat, lng, label, i });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * A stand-in place from the phone's time zone, when set-up's location step is skipped (UI review A3): the IANA zone's
 * own city ("Europe/London" → London, "America/Indiana/Indianapolis" → Indianapolis), the one with most people
 * whose name is that (or starts with it: "America/New_York" → New York City), and whose longitude fits the zone's
 * UTC offset (offsetMin, minutes east of UTC; within 35°, so "America/Santiago" isn't a Santiago in Spain).
 * { lat, lng, label } or null for zones without a city (UTC, Etc/GMT+5) or without a match.
 */
export function cityForTimeZone(L, tz, offsetMin = null) {
  const m = /^(?:America|Europe|Asia|Africa|Australia|Pacific|Atlantic|Indian)\/(?:[^/]+\/)?([^/]+)$/.exec(String(tz || ""));
  if (!m) return null;
  const k = fold(m[1].replace(/_/g, " "));
  if (k.length < MIN_QUERY) return null;
  const fits = i => {
    if (offsetMin == null || !Number.isFinite(offsetMin)) return true;
    let d = Math.abs(L.lng[i] - offsetMin / 4); // 15° an hour
    if (d > 180) d = 360 - d;
    return d <= 35;
  };
  const find = test => { for (let i = 0; i < L.n; i++) if (test(i) && fits(i)) return i; return -1; };
  let i = find(j => L.key[j] === k || !!(L.alt[j] && L.alt[j].includes(k)));
  if (i < 0) i = find(j => L.key[j].startsWith(k + " "));
  return i < 0 ? null : { lat: L.lat[i], lng: L.lng[i], label: cityLabel(L, i) };
}

/** cityForTimeZone for this phone's zone and offset now (loads the list). Null when it can't tell. */
export async function timeZoneCity(now = new Date()) {
  let tz = "";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { /* no Intl zone */ }
  if (!tz) return null;
  return cityForTimeZone(await loadCities(), tz, -now.getTimezoneOffset());
}

/**
 * The listed place nearest to a position, within maxKm: { name, cc, code, region, country, km } or null.
 * A town or city when one is that close ("Chicago" rather than "Chicago Loop"), else a district.
 */
export function nearestCity(L, lat, lng, maxKm = 30) {
  return nearestIn(L, lat, lng, maxKm, 0, L.sections) || nearestIn(L, lat, lng, maxKm, L.sections, L.n);
}
function nearestIn(L, lat, lng, maxKm, from, to) {
  const cos = Math.cos(lat * Math.PI / 180);
  let best = -1, bestD = Infinity;
  for (let i = from; i < to; i++) {
    const dy = L.lat[i] - lat;
    if (dy * dy >= bestD) continue;
    let dx = Math.abs(L.lng[i] - lng);
    if (dx > 180) dx = 360 - dx;
    const d = dy * dy + (dx * cos) * (dx * cos);
    if (d < bestD) { bestD = d; best = i; }
  }
  const km = Math.sqrt(bestD) * 111.2;
  if (best < 0 || km > maxKm) return null;
  const a = L.admins[L.adm[best]] || {};
  return { name: L.name[best], cc: a.cc || "", code: a.code || "", region: a.name || "", country: L.countries[a.cc] || "", km };
}

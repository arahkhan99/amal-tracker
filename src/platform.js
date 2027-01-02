import { Capacitor } from "@capacitor/core";
import { roundCoord } from "./util.js";
import { loadCities, citiesLoaded, searchCities, nearestCity, fold, MIN_QUERY, GENERIC_PLACE } from "./geo-cities.js";

export const isNative = () => Capacitor.isNativePlatform();

/* ---------- web pages (privacy, terms, support...) ---------- */
export const SITE = "https://arahkhan99.github.io/amal-tracker/";
/** Link to one of the site's pages: relative on the web, the full address in the app. */
export const pageUrl = p => (isNative() ? SITE + p : p);

/* ---------- location ---------- */
export async function currentPosition() {
  if (isNative()) {
    const { Geolocation } = await import("@capacitor/geolocation");
    const perm = await Geolocation.requestPermissions().catch(() => null);
    if (perm && perm.location === "denied") throw new Error("denied");
    // Network location is fastest; fall back to GPS when it isn't available (e.g. no Wi-Fi/cell location)
    let p;
    try { p = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 10000, maximumAge: 36e5 }); }
    catch (e) { p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 25000, maximumAge: 36e5 }); }
    return { lat: roundCoord(p.coords.latitude), lng: roundCoord(p.coords.longitude) };
  }
  if (!navigator.geolocation) throw new Error("unsupported");
  return new Promise((res, rej) => navigator.geolocation.getCurrentPosition(
    p => res({ lat: roundCoord(p.coords.latitude), lng: roundCoord(p.coords.longitude) }), rej, { timeout: 15000, maximumAge: 36e5 }));
}

/**
 * Whether location access is ALREADY allowed. Never asks: Geolocation.checkPermissions on the phone,
 * navigator.permissions on the web (false when the browser can't tell). Used by the travel check.
 */
export async function locationGranted() {
  try {
    if (isNative()) {
      const { Geolocation } = await import("@capacitor/geolocation");
      const p = await Geolocation.checkPermissions();
      return p.location === "granted" || p.coarseLocation === "granted";
    }
    if (typeof navigator === "undefined" || !navigator.permissions?.query || !navigator.geolocation) return false;
    return (await navigator.permissions.query({ name: "geolocation" })).state === "granted";
  } catch (e) { return false; }
}

/**
 * A quiet position read for the travel check: low accuracy, a reading up to 10 minutes old is fine,
 * short timeout, and no permission request. Rounded straight away like currentPosition(). Throws on failure.
 */
export async function quietPosition() {
  const opts = { enableHighAccuracy: false, timeout: 8000, maximumAge: 10 * 60e3 };
  if (isNative()) {
    const { Geolocation } = await import("@capacitor/geolocation");
    const p = await Geolocation.getCurrentPosition(opts);
    return { lat: roundCoord(p.coords.latitude), lng: roundCoord(p.coords.longitude) };
  }
  if (!navigator.geolocation) throw new Error("unsupported");
  return new Promise((res, rej) => navigator.geolocation.getCurrentPosition(
    p => res({ lat: roundCoord(p.coords.latitude), lng: roundCoord(p.coords.longitude) }), rej, opts));
}

/*
 * Place names. Reverse geocoding (BigDataCloud's free client-side endpoint) is only ever sent the phone's own current
 * position, as its fair-use policy requires (never a saved or searched point). Names are kept on the phone by
 * ~5 km cell (GEO_CELL degrees), so going back and forth between home, work and the masjid asks once per place.
 * Failures are quiet: the caller keeps its label ("Your location" comes back, never an error). Offline, the nearest
 * place in the offline city list (src/geo-cities.js) names it instead, when the list is at hand.
 */
const GEO_KEY = "zad-geo-names", GEO_CELL = 0.05, GEO_MAX = 60, GEO_TTL = 180 * 864e5, GEO_TIMEOUT = 8000;
const geoCell = (lat, lng) => `${Math.round(lat / GEO_CELL)}:${Math.round(lng / GEO_CELL)}`;
const geoAsking = new Map(); // cell -> the lookup under way, so two callers share one request
function geoNames() { try { const c = JSON.parse(localStorage.getItem(GEO_KEY) || "{}"); return c && typeof c === "object" ? c : {}; } catch (e) { return {}; } }
function geoKeep(cell, label) {
  try {
    const c = geoNames();
    delete c[cell]; // re-added last, so it counts as newest when times tie (several names kept in one millisecond)
    c[cell] = [label, Date.now()];
    const newest = Object.keys(c).map((k, i) => [k, i]).sort((a, b) => c[b[0]][1] - c[a[0]][1] || b[1] - a[1]);
    for (const [k] of newest.slice(GEO_MAX)) delete c[k]; // newest GEO_MAX only
    localStorage.setItem(GEO_KEY, JSON.stringify(c));
  } catch (e) { /* storage full or blocked: just not kept */ }
}
/** fetch JSON with a timeout; throws on an HTTP error (rate limit, 402 fair-use ban) like on no network. */
async function getJson(url) {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const t = ctl && setTimeout(() => ctl.abort(), GEO_TIMEOUT);
  try {
    const r = await fetch(url, ctl ? { signal: ctl.signal } : undefined);
    if (!r.ok) throw new Error(`http ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}
/** "Chicago, IL" in the US and Canada (subdivision: the state/province), "London, United Kingdom" elsewhere. */
function placeLabel(city, countryCode, subdivision, countryName) {
  let country = countryName;
  try { country = new Intl.DisplayNames(["en"], { type: "region" }).of(countryCode) || country; } catch (e) { /* keep the given name */ }
  const region = ["US", "CA"].includes(countryCode) ? subdivision : country;
  return region ? `${city}, ${region}` : city;
}
async function lookupCity(lat, lng) {
  try {
    const j = await getJson(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`);
    const city = j.city || j.locality;
    if (city) return placeLabel(city, j.countryCode, j.principalSubdivisionCode?.split("-")[1], j.countryName);
  } catch (e) { /* offline, timed out or refused */ }
  return "";
}
/**
 * The nearest listed place (within 30 km) when the lookup failed. Only when the list is in memory already, or on
 * the phone, where it is a file inside the app (on the web it would be a 2 MB download just for a label).
 */
async function offlineCity(lat, lng) {
  try {
    if (!citiesLoaded() && !isNative()) return "";
    const c = nearestCity(await loadCities(), lat, lng);
    // GeoNames has US state codes (IL); Canadian provinces are numbered there, so they get their name
    if (c) return placeLabel(c.name, c.cc, c.cc === "US" ? c.code : c.region, c.country);
  } catch (e) { /* list unreadable: the generic label */ }
  return "";
}

/** City name for the phone's current position (needs internet the first time in each place; falls back to a generic label). */
export async function cityName(lat, lng) {
  const cell = geoCell(lat, lng), kept = geoNames()[cell];
  if (Array.isArray(kept) && kept[0] && Date.now() - kept[1] < GEO_TTL) return kept[0];
  if (!geoAsking.has(cell)) geoAsking.set(cell, lookupCity(lat, lng).finally(() => geoAsking.delete(cell)));
  const label = await geoAsking.get(cell);
  if (label) { geoKeep(cell, label); return label; }
  if (Array.isArray(kept) && kept[0]) return kept[0]; // an old name for this place beats the offline list
  return (await offlineCity(lat, lng)) || GENERIC_PLACE; // not kept: the lookup is tried again next time
}

/**
 * Look up a city by name in the offline list (GeoNames, public/geo/cities.json): nothing typed leaves the phone,
 * and it works with no connection. Returns up to 8 [{lat, lng, label}] ("Lombard, Illinois, US"), best first;
 * [] for a query under 2 letters. The list is loaded on the first search. Throws only if it can't be read.
 */
export async function searchCity(q) {
  const [place] = String(q || "").split(",");
  if (fold(place).length < MIN_QUERY) return [];
  return searchCities(await loadCities(), q).map(r => ({ lat: roundCoord(r.lat), lng: roundCoord(r.lng), label: r.label }));
}

/** Reset all data (src/reset.js): forget the place names kept by area. (City searches are not kept.) */
export function forgetPlaces() {
  try { localStorage.removeItem(GEO_KEY); } catch (e) { /* storage blocked: nothing kept */ }
}

/* ---------- files ---------- */
export async function saveFile(name, text, mime) {
  if (isNative()) {
    const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
    const { Share } = await import("@capacitor/share");
    const res = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
    await Share.share({ title: name, url: res.uri });
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Save a file quietly, with no share sheet (the copy kept before "Start fresh", views/sync-choice.js). On a phone in
 * Documents (Android: the phone's Documents folder; iPhone: Zad's folder in Files), or, where that can't be written
 * (Android 10 and older: no storage permission), Zad's own folder on the phone's storage, then Zad's private files.
 * On the web, a download. Resolves with where it went: "documents" | "external" | "data" | "download". Throws when
 * it couldn't be saved anywhere.
 */
export async function keepFile(name, text, mime) {
  if (!isNative()) { await saveFile(name, text, mime); return "download"; }
  const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
  let err;
  for (const [directory, where] of [[Directory.Documents, "documents"], [Directory.External, "external"], [Directory.Data, "data"]]) {
    try { await Filesystem.writeFile({ path: name, data: text, directory, encoding: Encoding.UTF8 }); return where; } catch (e) { err = e; }
  }
  throw err;
}

export function pickFile(accept) {
  return new Promise(res => {
    const i = Object.assign(document.createElement("input"), { type: "file", accept });
    i.onchange = () => { const f = i.files[0]; if (!f) return res(null); const r = new FileReader(); r.onload = () => res(r.result); r.readAsText(f); };
    i.click();
  });
}

/* ---------- system bars ---------- */
/** A safe-area inset in px, measured the way the CSS reads it (Capacitor's variable, else env()). */
function safeInset(side) {
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;visibility:hidden;height:var(--safe-area-inset-${side},env(safe-area-inset-${side},0px))`;
  document.body.appendChild(probe);
  const h = probe.getBoundingClientRect().height;
  probe.remove();
  return h;
}
/** Light status-bar icons over the green header (Home, onboarding), dark icons elsewhere. */
export async function setStatusBar(darkBackground) {
  if (!isNative()) return;
  // Edge-to-edge (current WebViews): the page draws behind the status bar and Capacitor reports a
  // non-zero inset, so the CSS backdrop decides the colour. Older WebViews are inset instead and
  // the ivory window background shows behind the bar, which always needs dark icons.
  // Measure the inset the same way the CSS does (Capacitor's variable, else env())
  const inset = safeInset("top");
  if (Capacitor.getPlatform() === "android") {
    // Android (targetSdk 36: always edge-to-edge on 15+): both bars, through Capacitor's SystemBars. Where the page
    // draws under a bar (its inset is reported) the icons follow Zad's own theme; where the WebView is inset
    // instead (older WebViews), the window background shows there, which follows the phone's theme (values-night
    // appBackground), so the icons do too (DEFAULT).
    const style = on => (on ? (darkBackground ? "DARK" : "LIGHT") : "DEFAULT");
    try {
      const { SystemBars } = await import("@capacitor/core");
      await SystemBars.setStyle({ bar: "StatusBar", style: style(inset > 0) });
      await SystemBars.setStyle({ bar: "NavigationBar", style: style(safeInset("bottom") > 0) });
      return;
    } catch (e) { /* an older Capacitor: the status bar plugin below */ }
  }
  try {
    const { StatusBar, Style } = await import("@capacitor/status-bar");
    await StatusBar.setStyle({ style: darkBackground && inset > 0 ? Style.Dark : Style.Light });
  } catch (e) { /* not supported on this Android version */ }
}

/** Android back button: close a sheet, else go Home, else leave the app. */
export async function onBackButton(handler) {
  if (!isNative()) return;
  const { App } = await import("@capacitor/app");
  App.addListener("backButton", () => { if (!handler()) App.exitApp(); });
}

/* ---------- app lock ---------- */
export async function biometryAvailable() {
  if (!isNative()) return false;
  try {
    const { BiometricAuth } = await import("@aparajita/capacitor-biometric-auth");
    const r = await BiometricAuth.checkBiometry();
    return r.isAvailable || r.deviceIsSecure;
  } catch (e) { return false; }
}

export async function authenticate() {
  const { BiometricAuth } = await import("@aparajita/capacitor-biometric-auth");
  await BiometricAuth.authenticate({ reason: "Unlock your tracker", cancelTitle: "Cancel", allowDeviceCredential: true, androidTitle: "Zad", androidSubtitle: "Unlock to continue" });
}

/* ---------- notification permission (setup's permission ask, restore screen) ---------- */
/** Whether reminders are already allowed on this device. */
export async function notificationsGranted() {
  try {
    if (isNative()) { const { LocalNotifications } = await import("@capacitor/local-notifications"); return (await LocalNotifications.checkPermissions()).display === "granted"; }
    return typeof Notification !== "undefined" && Notification.permission === "granted";
  } catch (e) { return false; }
}
/** Ask the system for permission to send reminders. Returns true when granted. */
export async function requestNotifications() {
  try {
    if (isNative()) { const { LocalNotifications } = await import("@capacitor/local-notifications"); return (await LocalNotifications.requestPermissions()).display === "granted"; }
    if (typeof Notification === "undefined") return false;
    return (await Notification.requestPermission()) === "granted";
  } catch (e) { return false; }
}

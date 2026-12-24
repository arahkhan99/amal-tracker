import { Capacitor } from "@capacitor/core";
import { roundCoord } from "./util.js";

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
 * Failures are quiet: the caller keeps its label ("Your location" comes back, never an error).
 */
const GEO_KEY = "zad-geo-names", GEO_CELL = 0.05, GEO_MAX = 60, GEO_TTL = 180 * 864e5, GEO_TIMEOUT = 8000;
const geoCell = (lat, lng) => `${Math.round(lat / GEO_CELL)}:${Math.round(lng / GEO_CELL)}`;
const geoAsking = new Map(); // cell -> the lookup under way, so two callers share one request
function geoNames() { try { const c = JSON.parse(localStorage.getItem(GEO_KEY) || "{}"); return c && typeof c === "object" ? c : {}; } catch (e) { return {}; } }
function geoKeep(cell, label) {
  try {
    const c = geoNames();
    c[cell] = [label, Date.now()];
    for (const k of Object.keys(c).sort((a, b) => c[b][1] - c[a][1]).slice(GEO_MAX)) delete c[k]; // newest GEO_MAX only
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
async function lookupCity(lat, lng) {
  try {
    const j = await getJson(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`);
    const city = j.city || j.locality;
    // "Chicago, IL" in the US and Canada, "London, United Kingdom" elsewhere
    let country = j.countryName;
    try { country = new Intl.DisplayNames(["en"], { type: "region" }).of(j.countryCode) || country; } catch (e) { /* keep API name */ }
    const region = ["US", "CA"].includes(j.countryCode) ? j.principalSubdivisionCode?.split("-")[1] : country;
    if (city) return region ? `${city}, ${region}` : city;
  } catch (e) { /* offline, timed out or refused */ }
  return "";
}

/** City name for the phone's current position (needs internet the first time in each place; falls back to a generic label). */
export async function cityName(lat, lng) {
  const cell = geoCell(lat, lng), kept = geoNames()[cell];
  if (Array.isArray(kept) && kept[0] && Date.now() - kept[1] < GEO_TTL) return kept[0];
  if (!geoAsking.has(cell)) geoAsking.set(cell, lookupCity(lat, lng).finally(() => geoAsking.delete(cell)));
  const label = await geoAsking.get(cell);
  if (label) { geoKeep(cell, label); return label; }
  return (Array.isArray(kept) && kept[0]) || "Your location"; // an old name for this place beats none
}

const searched = new Map(); // query -> results, for this app session
/** Look up a city by name. Returns [{lat, lng, label}]. Throws when the search can't be done (offline, refused). */
export async function searchCity(q) {
  const key = q.trim().toLowerCase();
  if (searched.has(key)) return searched.get(key);
  const j = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=en&format=json`);
  const out = (j.results || []).map(x => ({ lat: roundCoord(x.latitude), lng: roundCoord(x.longitude), label: [x.name, x.admin1, x.country_code].filter(Boolean).join(", ") }));
  if (searched.size >= 30) searched.delete(searched.keys().next().value);
  searched.set(key, out);
  return out;
}

/** Reset all data (src/reset.js): forget the place names kept by area and this session's city searches. */
export function forgetPlaces() {
  searched.clear();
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

export function pickFile(accept) {
  return new Promise(res => {
    const i = Object.assign(document.createElement("input"), { type: "file", accept });
    i.onchange = () => { const f = i.files[0]; if (!f) return res(null); const r = new FileReader(); r.onload = () => res(r.result); r.readAsText(f); };
    i.click();
  });
}

/* ---------- system bars ---------- */
/** Light status-bar icons over the green header (Home, onboarding), dark icons elsewhere. */
export async function setStatusBar(darkBackground) {
  if (!isNative()) return;
  // Edge-to-edge (current WebViews): the page draws behind the status bar and Capacitor reports a
  // non-zero inset, so the CSS backdrop decides the colour. Older WebViews are inset instead and
  // the ivory window background shows behind the bar, which always needs dark icons.
  // Measure the inset the same way the CSS does (Capacitor's variable, else env())
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;height:var(--safe-area-inset-top,env(safe-area-inset-top,0px))";
  document.body.appendChild(probe);
  const inset = probe.getBoundingClientRect().height;
  probe.remove();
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

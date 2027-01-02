/*
 * Send feedback / Report a mistake: the pure parts (no DOM, no Firebase), so they can be unit-tested.
 *  - buildPayload: the Firestore document for a signed-in user (collection "feedback", see firestore.rules).
 *    cloud.sendFeedback adds uid and createdAt (server time).
 *  - buildMailto: the mailto: link for a signed-out user (their own mail app sends it).
 * Only what the user typed, the item they were looking at (for Report a problem: the screen's name), a screenshot
 * only if they attach one, and (only if ticked) app version, platform and device model are ever sent. Never the
 * prayer log, notes, location or anything else from the tracker.
 */
import { FEEDBACK as F, GUIDE, NAV, PROG } from "./strings.js";
import { OVER_PAGES } from "./routes.js";

export const FEEDBACK_EMAIL = GUIDE.email;
export const TYPES = ["idea", "bug", "content", "other"];
export const PARTS = ["arabic", "qtext", "translit", "translation", "source", "text", "layout", "other"];
export const PLATFORMS = ["android", "ios", "web"];
/** Same limits as firestore.rules. shot: the whole screenshot data URL, in characters (about 256 KB of JPEG). */
export const LIMITS = { message: 2000, itemId: 40, itemTitle: 160, parts: 6, email: 254, appVersion: 20, device: 80, mailto: 1900, shot: 350000 };

/** "hadith:H45", "sahabi:ABUBAKR#12", "quran:indopak15#p12": the kind, then the item's own id. */
export const ITEM_ID = /^[a-z]+:[A-Za-z0-9_.#-]{1,32}$/;
export function itemId(kind, id, sub) {
  const s = `${kind}:${id}${sub != null && sub !== "" ? "#" + sub : ""}`;
  return ITEM_ID.test(s) && s.length <= LIMITS.itemId ? s : "";
}

/**
 * The Qurʾān page being reported: { id, kind, page, short, title }. On a tablet's two-page spread the sheet
 * lets the user pick which of the two pages (views/feedback.js), and this is built again for that page.
 * opts: { surah (the name on screen), mushafLabel (the mushaf's name) }
 */
export function quranItem(mushaf, page, { surah = "", mushafLabel = "" } = {}) {
  const short = `${F.kind.quran} · ${F.page(page)}`;
  const title = clip([F.kind.quran, F.page(page), surah, mushafLabel].filter(Boolean).join(" · "), LIMITS.itemTitle);
  return { id: itemId("quran", mushaf, "p" + page), kind: "quran", page, short, title };
}

/**
 * Which opening of the feedback sheet a send belongs to. open() each time the sheet opens (a new form);
 * a send keeps the token it started with, and its result may touch the screen only while isCurrent(token):
 * a slow send that finishes after its sheet was closed and a new one opened leaves the new form alone.
 */
export function sendGate() {
  let cur = 0;
  return { open: () => ++cur, token: () => cur, isCurrent: t => t === cur };
}

/** Trim and cut to `max` characters without splitting a surrogate pair. */
export function clip(s, max) {
  let t = String(s ?? "").replace(/\r\n?/g, "\n").trim();
  if (t.length <= max) return t;
  t = t.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t;
}

export const validEmail = s => typeof s === "string" && s.length <= LIMITS.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/** A short device line from the user agent: "Android 15 · Pixel 8", "iOS 18.1 · iPhone", "Web · Chrome 142 · Windows". */
export function deviceLabel(ua = "", platform = "web") {
  let out;
  const and = ua.match(/Android\s+([\d.]+)(?:;\s*([^;)]+))?/);
  const ios = ua.match(/(iPhone|iPad|iPod)[^)]*?OS\s+([\d_]+)/);
  if (and) {
    const model = (and[2] || "").replace(/\s*Build\/.*$/, "").trim();
    out = [`Android ${and[1]}`, model && model !== "K" && !/^wv$/i.test(model) ? model : ""];
  } else if (ios) out = [`iOS ${ios[2].replace(/_/g, ".")}`, ios[1]];
  else {
    const br = ua.match(/(Edg|Firefox|Chrome|Version)\/(\d+)/);
    const name = br ? { Edg: "Edge", Version: "Safari" }[br[1]] || br[1] : "";
    const os = /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "";
    out = ["Web", name && `${name} ${br[2]}`, os];
  }
  if (platform !== "web" && out[0] === "Web") out[0] = platform === "ios" ? "iOS" : "Android";
  return clip(out.filter(Boolean).join(" · "), LIMITS.device);
}

/** Only known part keys, at most LIMITS.parts, no repeats. */
const cleanParts = parts => [...new Set((parts || []).filter(p => PARTS.includes(p)))].slice(0, LIMITS.parts);

/**
 * The feedback document (without uid and createdAt). Returns null when there is no message or the type is unknown.
 * input: { type, message, item?: { id, title }, parts?, email?, includeDevice, appVersion, platform, device }
 */
export function buildPayload(input) {
  const type = TYPES.includes(input.type) ? input.type : null;
  const message = clip(input.message, LIMITS.message);
  if (!type || !message) return null;
  const out = { type, message };
  const id = input.item?.id && ITEM_ID.test(input.item.id) && input.item.id.length <= LIMITS.itemId ? input.item.id : "";
  if (id) {
    out.itemId = id;
    const title = clip(input.item.title, LIMITS.itemTitle);
    if (title) out.itemTitle = title;
    const parts = cleanParts(input.parts);
    if (parts.length) out.parts = parts;
  }
  const email = clip(input.email, LIMITS.email);
  if (email && validEmail(email)) out.email = email;
  if (validShot(input.screenshot)) out.screenshot = input.screenshot;
  if (input.includeDevice) {
    out.appVersion = clip(input.appVersion || "", LIMITS.appVersion);
    out.platform = PLATFORMS.includes(input.platform) ? input.platform : "web";
    const d = clip(input.device || "", LIMITS.device);
    if (d) out.device = d;
    if (!out.appVersion) delete out.appVersion;
  }
  return out;
}

/** The text of a mailto body (also the readable form of a payload). */
export function mailBody(p) {
  const lines = [p.message, "", "---", `${F.mailType}: ${F.types[p.type] || p.type}`];
  if (p.itemId?.startsWith("screen:")) lines.push(`${F.kind.screen}: ${p.itemTitle || p.itemId.slice(7)}`);
  else if (p.itemId) lines.push(`${F.mailItem}: ${p.itemId}${p.itemTitle ? ` (${p.itemTitle})` : ""}`);
  if (p.parts?.length) lines.push(`${F.mailParts}: ${p.parts.map(k => F.parts[k] || k).join(", ")}`);
  if (p.appVersion || p.platform) lines.push(`${F.mailApp}: ${[`Zad ${p.appVersion || ""}`.trim(), p.platform].filter(Boolean).join(" · ")}`);
  if (p.device) lines.push(`${F.mailDevice}: ${p.device}`);
  return lines.join("\n");
}

/** The subject line of an emailed report (the mailto link and the share sheet). */
export const mailSubject = p => `Zad · ${F.types[p.type]}${p.itemId ? ` · ${p.itemId}` : ""}`;

/**
 * mailto: link for a signed-out user. Same input as buildPayload (the email field is ignored: the mail app sends
 * from the user's own address). Long messages are cut (with "…") so the link stays under LIMITS.mailto characters.
 * Returns "" when there is nothing to send.
 */
export function buildMailto(input, to = FEEDBACK_EMAIL) {
  const p = buildPayload({ ...input, email: "", screenshot: "" });
  if (!p) return "";
  const subject = mailSubject(p);
  const url = msg => `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(mailBody({ ...p, message: msg }))}`;
  let u = url(p.message);
  if (u.length <= LIMITS.mailto) return u;
  // Cut the message (binary search on its length) until the link fits
  let lo = 0, hi = p.message.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (url(clip(p.message, mid) + "…").length <= LIMITS.mailto) lo = mid; else hi = mid - 1;
  }
  return url(clip(p.message, lo) + "…");
}

/* ---------- Report a problem: the screen it was on ---------- */
/**
 * The screen a problem report is about, as a report item: { id: "screen:tools.quran", kind: "screen", short, title:
 * "Read → Qurʾān" }. Only the screen's name: nothing on it is read. Settings (and the other pages opened over a tab)
 * report the screen they were opened from (lastView), as Report a problem is reached through Settings.
 * ctx: { view, lastView, tool (the Read tab's screen, tools/core.js T.screen), chapter (UI.progressCh) }
 */
export function screenItem({ view, lastView, tool, chapter } = {}) {
  let v = !view || OVER_PAGES.includes(view) ? lastView : view;
  if (!v || OVER_PAGES.includes(v) || !NAV[v]) v = "home";
  let tab = v, sub = "", subName = "";
  if (v === "calendar") { tab = "home"; sub = "calendar"; subName = NAV.calendar; }
  else if (v === "tools" && F.tools[tool]) { sub = tool; subName = F.tools[tool]; }
  else if (v === "progress" && PROG.chapters[chapter]) { sub = chapter; subName = PROG.chapters[chapter]; }
  const title = clip([NAV[tab], subName].filter(Boolean).join(" → "), LIMITS.itemTitle);
  return { id: itemId("screen", [tab, sub].filter(Boolean).join(".")), kind: "screen", short: title, title, parts: [] };
}

/* ---------- the optional screenshot ----------
 * Picked by the person (views/feedback.js: <input type=file accept="image/*">), then made again on the phone as a
 * JPEG: longest side at most 1280 px, about 250 KB at most. Drawing it into a canvas and encoding it again drops
 * everything but the pixels (EXIF: place, time, camera). It is sent only when attached: signed in, inside the
 * feedback document (the rules cap it at LIMITS.shot characters, so the document stays far under Firestore's 1 MB);
 * signed out, as a file through the share sheet. */
export const SHOT = { side: 1280, target: 250 * 1024, minSide: 480, qualities: [0.82, 0.72, 0.62, 0.52, 0.42] };
export const SHOT_PREFIX = "data:image/jpeg;base64,";
const SHOT_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
/** A screenshot the app may send: a JPEG data URL within LIMITS.shot (same check as firestore.rules). */
export const validShot = s => typeof s === "string" && s.length <= LIMITS.shot && SHOT_RE.test(s);
/** w×h scaled down (never up) so the longest side is at most `max`. */
export function fitSize(w, h, max = SHOT.side) {
  const k = Math.min(1, max / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}
/** Bytes of the image inside a base64 data URL. */
export function shotBytes(url) {
  const b = String(url).slice(String(url).indexOf(",") + 1);
  return Math.floor((b.length * 3) / 4) - (b.endsWith("==") ? 2 : b.endsWith("=") ? 1 : 0);
}
/**
 * Make the smallest good JPEG under the target: each size tries the qualities in turn; if none fits, the image is
 * made 25% smaller and tried again, down to SHOT.minSide. `encode(w, h, quality)` draws and encodes (a canvas
 * toDataURL in the app, a fake in tests) and returns a data URL. Resolves with { url, w, h, bytes }, or null when the
 * phone can't make a JPEG or nothing fits LIMITS.shot.
 */
export async function shrinkShot(encode, w, h, o = SHOT) {
  let size = fitSize(w, h, o.side), best = null;
  for (;;) {
    for (const q of o.qualities) {
      const url = await encode(size.w, size.h, q);
      if (typeof url !== "string" || !url.startsWith(SHOT_PREFIX)) return null; // e.g. an old WebView that only makes PNG
      const got = { url, w: size.w, h: size.h, bytes: shotBytes(url) };
      if (got.bytes <= o.target) return validShot(url) ? got : null;
      if (!best || got.bytes < best.bytes) best = got;
    }
    const side = Math.round(Math.max(size.w, size.h) * 0.75);
    if (side < o.minSide) break;
    size = fitSize(size.w, size.h, side);
  }
  return best && validShot(best.url) ? best : null;
}

/** Firestore's size of a feedback document (field names and values, the uid and time it adds, the path). */
export const DOC_MAX = 1048576;
const utf8 = s => new TextEncoder().encode(String(s)).length;
const valBytes = v => (typeof v === "string" ? utf8(v) + 1 : Array.isArray(v) ? v.reduce((n, x) => n + valBytes(x), 0) : 8);
export const docBytes = p => 32 + utf8("feedback/") + 21 + Object.entries({ ...p, uid: "x".repeat(28), createdAt: 0 }).reduce((n, [k, v]) => n + utf8(k) + 1 + valBytes(v), 0);

/**
 * Send a signed-in report. The rules deployed before the screenshot field (15 Nov 2026) refuse a document with one:
 * then it is sent again without it, and { shotDropped: true } lets the sheet say so. Any other failure is thrown.
 */
export async function sendWithFallback(send, data) {
  try {
    await send(data);
    return { shotDropped: false };
  } catch (e) {
    if (!data.screenshot || !/permission-denied|invalid-argument/.test(String(e?.code || ""))) throw e;
    const { screenshot: _s, ...rest } = data;
    await send(rest);
    return { shotDropped: true };
  }
}

/**
 * Signed out, the mail app can't be handed a file from a mailto: link. With a screenshot: the share sheet (the
 * phone's apps: the person picks their email app, the text and image attached) or, in a browser that can share
 * files, the browser's share. Otherwise the mailto link, and the screenshot is added by hand ("mail-noshot").
 */
export const signedOutRoute = ({ native = false, shot = false, webShareFiles = false } = {}) =>
  !shot ? "mail" : native ? "share" : webShareFiles ? "webshare" : "mail-noshot";
const isCancel = e => e?.name === "AbortError" || /cancel/i.test(String(e?.message ?? e));
/**
 * Run a signed-out send: share() for the share routes, else mail(). A share that fails (not cancelled) falls back
 * to mail(). Resolves with how it went: "share" | "mail" | "mail-noshot" | "cancel" (the sheet stays open).
 */
export async function sendSignedOut(route, { share, mail }) {
  if (route === "share" || route === "webshare") {
    try { await share(); return "share"; } catch (e) {
      if (isCancel(e)) return "cancel";
      console.warn("share", e);
      mail();
      return "mail-noshot";
    }
  }
  mail();
  return route === "mail-noshot" ? "mail-noshot" : "mail";
}

/* ---------- small HTML pieces shared by the views ---------- */
export const FLAG_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h12l-2.5 4.5L17 13H5"/></svg>';
/** The quiet "Report a mistake" link under a content sheet's Done button. */
export const reportLink = onclick => `<button type="button" class="fb-rep" onclick="${onclick}">${FLAG_SVG}<span>${F.reportMistake}</span></button>`;

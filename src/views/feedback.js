/* Send feedback (Settings → Help & tour) and "Report a mistake" (content sheets on Home, the readers' Aa sheet,
   the Qurʾān page menu). One sheet for both. Signed in: saved to Firestore (cloud.sendFeedback). Signed out: opens
   the user's email app with the message ready (mailto).
   Report a problem (Help & feedback, About, the What's new sheet) is the same sheet with the screen the person was on
   (its name only) in place of an item. Any of them can carry one screenshot the person picks: made small on the
   phone (feedback.js shrinkShot), sent in the document when signed in, and through the share sheet when signed out.
   The pure parts live in ../feedback.js. */
import { Capacitor } from "@capacitor/core";
import { A, $, NOW, UI, openSheet } from "../app.js";
import { cloud, sendFeedback } from "../cloud.js";
import { esc, MON } from "../util.js";
import { FEEDBACK as F, COMMON, WEEK_UI } from "../strings.js";
import { thisWeek, contentReady, loadContent } from "../content.js";
import { TYPES, LIMITS, FEEDBACK_EMAIL, FLAG_SVG, itemId, buildPayload, buildMailto, deviceLabel, validEmail, clip, quranItem, sendGate,
  screenItem, shrinkShot, SHOT_PREFIX, sendWithFallback, signedOutRoute, sendSignedOut, mailBody, mailSubject } from "../feedback.js";
import { T } from "./tools/core.js";
import { TT } from "./tools/strings-tools.js";
import { autoSet } from "./tools/adhkar.js";
import { manzilToday } from "./tools/hizb.js";
import { quranMushaf, mushafName, quranShown } from "./tools/quran.js";

const APP_VERSION = typeof __APP_VERSION__ === "undefined" ? "dev" : __APP_VERSION__;
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7.5l8.5 6 8.5-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.01"/>', chev: '<path d="M9 6l6 6-6 6"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="M20.5 16l-5-5-8.5 8.5"/>',
  share: '<path d="M12 15V3.5"/><path d="M7.5 8L12 3.5 16.5 8"/><path d="M6 11.5H5a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 5 20.5h14a1.5 1.5 0 0 0 1.5-1.5v-6a1.5 1.5 0 0 0-1.5-1.5h-1"/>',
};
const SHOT_FILE = "zad-screenshot.jpg"; // the share sheet's copy, in the app's cache (removed when the sheet opens again)
let shotFile = false;

/** "What looks wrong?" choices for each kind of item. */
const PARTS = {
  ayah: ["arabic", "translation", "source", "other"],
  hadith: ["translation", "source", "other"],
  dua: ["arabic", "translit", "translation", "source", "other"],
  seerah: ["text", "source", "other"],
  sunnah: ["text", "source", "other"],
  sahabi: ["text", "source", "other"],
  adhkar: ["arabic", "translit", "translation", "other"],
  aftersalah: ["arabic", "translit", "translation", "other"],
  durud: ["arabic", "translit", "translation", "other"],
  hizb: ["arabic", "translit", "translation", "source", "other"],
  manzil: ["qtext", "translation", "other"],
  quran: ["qtext", "layout", "translation", "other"],
};

/* ---------- state of the open sheet ---------- */
// item: { id, short, title, kind, parts[], facts?[{ n, label }], fact? } ; parts: chosen part keys
let st = null;
let busy = false;
// Each opening of the sheet gets a new token (stamped on the form as data-fb); a send only updates the screen
// if its token is still current and that same form is still open.
const gate = sendGate();

const device = () => deviceLabel(navigator.userAgent || "", Capacitor.getPlatform());
const signedIn = () => !!cloud.user;

// shot: { url, bytes } once a screenshot is attached; shotBusy while it is being made small; problem: Report a problem
function fresh(item = null, problem = false) {
  st = { type: problem ? "bug" : item ? "content" : "idea", item, problem, parts: [], message: "", email: (!cloud.user?.relay && cloud.user?.email) || "",
    includeDevice: true, error: "", shot: null, shotBusy: false, shotErr: "" };
  busy = false;
  gate.open();
  // the share sheet's copy of a screenshot (this run, or one before the app was closed): removed once the sheet opens again
  if (shotFile || (native() && shotFile !== null)) { shotFile = null; import("@capacitor/filesystem").then(({ Filesystem, Directory }) => Filesystem.deleteFile({ path: SHOT_FILE, directory: Directory.Cache })).catch(() => {}); }
}
const native = () => Capacitor.isNativePlatform();
/** A browser that can share a file (Chrome on Android, Safari): the signed-out web path with a screenshot. */
function webShareFiles() {
  try { return !native() && !!navigator.canShare?.({ files: [new File([""], SHOT_FILE, { type: "image/jpeg" })] }); } catch (e) { return false; }
}
const route = () => signedOutRoute({ native: native(), shot: !!st.shot, webShareFiles: webShareFiles() });
/** The form opened with `token` is the one on screen. */
const formOpen = token => gate.isCurrent(token) && $("#scrim")?.classList.contains("on") && $("#sheet .fb")?.dataset.fb === String(token);

/* ---------- the sheet ---------- */
/** Add a screenshot (a file picker: the phone offers its photos), or the one attached, with Remove. */
function shotHTML() {
  if (st.shot) {
    return `<div class="fb-shot"><img src="${st.shot.url}" alt="${esc(F.shotAlt)}"><span class="t"><b>${esc(F.shotSize(Math.max(1, Math.round(st.shot.bytes / 1024))))}</b><small>${esc(!signedIn() && route() === "mail-noshot" ? F.shotSignedOut : F.shotWith)}</small></span><button type="button" class="link-btn" onclick="A.fbShotRemove()">${esc(F.shotRemove)}</button></div>`;
  }
  // signed out in a browser that can't share a file: the screenshot goes in the email by hand
  const hint = !signedIn() && !native() && !webShareFiles() ? F.shotSignedOut : F.shotNote;
  return `<label class="fb-shot-add${st.shotBusy ? " busy" : ""}"><input type="file" accept="image/*" aria-describedby="fbShotH" onchange="A.fbShotPick(this)"${st.shotBusy ? " disabled" : ""}>${svg(ICON.image)}<span>${esc(st.shotBusy ? F.shotBusy : F.shotAdd)}</span></label>
    <small class="fb-hint${st.shotErr ? " err" : ""}" id="fbShotH">${esc(st.shotErr || hint)}</small>`;
}
/** Signed out: where the message goes (the email app, or the share sheet when a screenshot is attached on a phone). */
function soHTML() {
  if (signedIn()) return "";
  const r = route(), share = r === "share" || r === "webshare";
  return `<div class="fb-so">${svg(ICON.info)}<span>${share ? F.signedOutShare : F.signedOut} ${esc(FEEDBACK_EMAIL)}.</span></div>`;
}
function btnHTML() {
  if (signedIn()) return `${svg(ICON.send)}${esc(busy ? F.sending : F.send)}`;
  const r = route();
  return r === "share" || r === "webshare" ? `${svg(ICON.share)}${esc(F.openShare)}` : `${svg(ICON.mail)}${esc(F.openMail)}`;
}
const canSend = () => !!st.message.trim() && !busy && !st.shotBusy;
/** Redraw the screenshot row, the signed-out box and the button (a screenshot changes how a signed-out send goes). */
function drawShot() {
  const r = $("#fbShot"), so = $("#fbSo"), b = sendBtn();
  if (r) r.innerHTML = shotHTML();
  if (so) so.innerHTML = soHTML();
  if (b && !busy) { b.innerHTML = btnHTML(); refreshBtn(); }
}

function formHTML() {
  const it = st.item, out = !signedIn();
  const chips = TYPES.map(k => `<button type="button" class="fb-chip${k === st.type ? " on" : ""}" role="radio" aria-checked="${k === st.type}" data-t="${k}" onclick="A.fbType('${k}')">${esc(F.types[k])}</button>`).join("");
  const facts = it?.facts?.length > 1 ? `<div class="field fb-fact"><label for="fbFact">${esc(F.whichFact)}</label><select id="fbFact" onchange="A.fbFact(this.value)">${it.facts.map(f => `<option value="${f.n}"${f.n === it.fact ? " selected" : ""}>${esc(f.label)}</option>`).join("")}</select></div>` : "";
  // a two-page spread on a tablet: which of the two pages is wrong
  const pages = it?.pages?.length > 1 ? `<div class="fb-lab" id="fbPageL">${esc(F.whichPage)}</div><div class="fb-chips sm" role="radiogroup" aria-labelledby="fbPageL">${it.pages.map(n => `<button type="button" class="fb-chip${n === it.page ? " on" : ""}" role="radio" aria-checked="${n === it.page}" data-pg="${n}" onclick="A.fbPage(${n})">${esc(F.page(n))}</button>`).join("")}</div>` : "";
  const scr = it?.kind === "screen";
  const itemBox = it ? `<div class="fb-item${scr ? " scr" : ""}"><span class="fb-item-ic">${scr ? svg(ICON.image) : FLAG_SVG}</span><div class="t"><small>${esc(scr ? F.kind.screen : F.reporting)}</small><b id="fbItemT">${esc(it.title)}</b></div><button type="button" class="fb-x" aria-label="${esc(scr ? F.removeScreen : F.removeItem)}" onclick="A.fbClearItem()">${svg(ICON.x)}</button></div>${facts}${pages}` : "";
  const parts = it?.parts?.length ? `<div class="fb-lab" id="fbPartsL">${esc(F.whatWrong)} <span>${esc(F.optional)}</span></div><div class="fb-chips sm" role="group" aria-labelledby="fbPartsL">${it.parts.map(p => `<button type="button" class="fb-chip${st.parts.includes(p) ? " on" : ""}" aria-pressed="${st.parts.includes(p)}" onclick="A.fbPart(this,'${p}')">${esc(F.parts[p])}</button>`).join("")}</div>` : "";
  const types = it || st.problem ? "" : `<div class="fb-lab" id="fbTypeL">${esc(F.about)}</div><div class="fb-chips" role="radiogroup" aria-labelledby="fbTypeL">${chips}</div>`;
  const email = out ? "" : `<div class="field"><label for="fbEmail">${esc(F.email)} <span>${esc(F.optional)}</span></label><input id="fbEmail" type="email" inputmode="email" autocomplete="email" maxlength="${LIMITS.email}" placeholder="name@example.com" value="${esc(st.email)}" aria-describedby="fbEmailH" oninput="A.fbEmail(this.value)"><small class="fb-hint" id="fbEmailH">${esc(F.emailHint)}</small></div>`;
  const title = st.problem ? F.problemTitle : it ? F.reportTitle : F.title;
  const lead = st.problem ? F.problemLead : it ? F.reportLead : F.lead;
  const label = st.problem ? F.messageProblem : it ? F.messageReport : F.message;
  return `<div class="fb" data-fb="${gate.token()}"><div class="sheet-head"><h3>${esc(title)}</h3><button type="button" class="link-btn" onclick="A.closeSheet()">${esc(COMMON.cancel)}</button></div>
  <p>${esc(lead)}</p>
  ${itemBox}${types}${parts}
  <div class="field"><label for="fbMsg">${esc(label)}</label><textarea id="fbMsg" maxlength="${LIMITS.message}" placeholder="${esc(F.placeholder[st.type])}" aria-describedby="fbCount" oninput="A.fbInput(this.value)">${esc(st.message)}</textarea><div class="fb-count" id="fbCount" aria-live="polite">${esc(F.count(st.message.length, LIMITS.message))}</div></div>
  <div id="fbShot">${shotHTML()}</div>
  ${email}
  <label class="chk"><input type="checkbox"${st.includeDevice ? " checked" : ""} onchange="A.fbDevice(this.checked)"><span><b>${esc(F.device)}</b><small>${esc(F.deviceSub(`Zad ${APP_VERSION} · ${device()}`))}</small></span></label>
  <div id="fbSo">${soHTML()}</div>
  <p class="note err" id="fbErr" role="alert">${esc(st.error)}</p>
  <div class="cta"><button type="button" class="btn primary" id="fbSend" onclick="A.fbSend()"${canSend() ? "" : " disabled"}>${btnHTML()}</button></div>
  <p class="note">${esc(F.never)}</p>
  <p class="note fb-mailto">${esc(F.preferEmail)} <a href="mailto:${FEEDBACK_EMAIL}">${esc(FEEDBACK_EMAIL)}</a></p></div>`;
}

function thanksHTML(how) {
  const it = st.item, email = how === "mail" || how === "mail-noshot" || how === "share";
  const lead = it && it.kind !== "screen" ? `${esc(F.thanksItem)} <b>${esc(it.short)}</b>. ${esc(F.thanksItemEnd)}` : esc(F.thanks);
  const reply = !email && st.email && validEmail(st.email.trim()) ? ` ${esc(F.thanksReply)}` : "";
  const sub = { mail: F.mailNext, "mail-noshot": F.shotByHand, share: F.shareNext(FEEDBACK_EMAIL), queued: F.queued, "sent-noshot": F.shotDropped }[how] || F.sent;
  return `<div class="fb"><div class="fb-done"><span class="fb-done-ic">${svg(ICON.check)}</span><h3>${esc(F.thanksTitle)}</h3>
    <p>${lead}${reply}</p><p class="sm">${esc(sub)}</p></div><div class="cta"><button type="button" class="btn primary" onclick="A.closeSheet()">${esc(COMMON.done)}</button></div></div>`;
}

const draw = () => openSheet(formHTML());
const sendBtn = () => $("#fbSend");
function refreshBtn() { const b = sendBtn(); if (b) b.disabled = !canSend(); }

/* ---------- actions ---------- */
/** Open the sheet. Pass an item (from the report helpers below) for "Report a mistake". */
A.feedback = (item = null, problem = false) => { fresh(item, problem); draw(); const s = $("#sheet"); if (s) s.scrollTop = 0; };
/** Report a problem: the screen the person was on (Settings and other pages over a tab: the one they came from). */
A.reportProblem = () => A.feedback(screenItem({ view: UI.view, lastView: UI.lastView, tool: T.screen, chapter: UI.progressCh }), true);

/** Make the picked image small (a JPEG, no metadata) and attach it. */
A.fbShotPick = async el => {
  const file = el?.files?.[0];
  if (el) el.value = ""; // picking the same image again still fires
  if (!file || st.shotBusy) return;
  const mine = st;
  st.shotBusy = true; st.shotErr = ""; drawShot();
  let got = null;
  try { got = await shrinkFile(file); } catch (e) { console.warn("screenshot", e); }
  if (st !== mine) return; // the sheet was closed or opened again meanwhile
  st.shotBusy = false;
  if (got) st.shot = { url: got.url, bytes: got.bytes }; else st.shotErr = F.shotBad;
  drawShot();
};
A.fbShotRemove = () => { st.shot = null; st.shotErr = ""; drawShot(); };

/** Decode the image (the phone turns it upright) and encode it again through a canvas (feedback.js shrinkShot). */
async function shrinkFile(file) {
  if (file.type && !file.type.startsWith("image/")) return null;
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas"), g = c.getContext("2d");
    if (!g || !img.naturalWidth || !img.naturalHeight) return null;
    return await shrinkShot((w, h, q) => {
      c.width = w; c.height = h;
      g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); // a see-through PNG would turn black in a JPEG
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, w, h);
      return c.toDataURL("image/jpeg", q);
    }, img.naturalWidth, img.naturalHeight);
  } finally {
    URL.revokeObjectURL(src);
  }
}
A.fbType = k => {
  if (!TYPES.includes(k)) return;
  st.type = k;
  document.querySelectorAll("#sheet .fb-chip[data-t]").forEach(b => { const on = b.dataset.t === k; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
  const m = $("#fbMsg"); if (m) m.placeholder = F.placeholder[k];
};
A.fbPart = (el, p) => {
  const i = st.parts.indexOf(p);
  if (i >= 0) st.parts.splice(i, 1); else st.parts.push(p);
  el.classList.toggle("on", i < 0); el.setAttribute("aria-pressed", i < 0);
};
A.fbInput = v => {
  st.message = v;
  const c = $("#fbCount"); if (c) c.textContent = F.count(v.length, LIMITS.message);
  refreshBtn();
};
A.fbEmail = v => { st.email = v; if (st.error) { st.error = ""; const e = $("#fbErr"); if (e) e.textContent = ""; } };
A.fbDevice = on => { st.includeDevice = !!on; };
A.fbClearItem = () => { st.item = null; st.parts = []; st.type = st.problem ? "bug" : "content"; draw(); $("#fbMsg")?.focus(); };
A.fbFact = n => {
  const it = st.item; if (!it?.facts) return;
  const f = it.facts.find(x => String(x.n) === String(n)); if (!f) return;
  Object.assign(it, sahabiItemFields(it.sb, f.n));
  const t = $("#fbItemT"); if (t) t.textContent = it.title;
};
A.fbPage = n => {
  const it = st.item; if (!it?.pages?.includes(n)) return;
  Object.assign(it, quranItem(it.mushaf, n, it.labels));
  const t = $("#fbItemT"); if (t) t.textContent = it.title;
  document.querySelectorAll("#sheet .fb-chip[data-pg]").forEach(b => { const on = +b.dataset.pg === n; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
};

function input() {
  return { type: st.type, message: st.message, item: st.item, parts: st.parts, email: st.email.trim(), includeDevice: st.includeDevice,
    appVersion: APP_VERSION, platform: Capacitor.getPlatform(), device: device(), screenshot: st.shot?.url || "" };
}
function showError(msg) { st.error = msg; const e = $("#fbErr"); if (e) e.textContent = msg; }

/** Signed out, with a screenshot: the text and the image to the share sheet (the person picks their email app). */
async function shareReport(inp, url) {
  const p = buildPayload({ ...inp, email: "", screenshot: "" });
  const title = mailSubject(p), text = mailBody(p), b64 = url.slice(SHOT_PREFIX.length);
  if (native()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([import("@capacitor/filesystem"), import("@capacitor/share")]);
    const f = await Filesystem.writeFile({ path: SHOT_FILE, data: b64, directory: Directory.Cache });
    shotFile = true;
    await Share.share({ title, text, files: [f.uri], dialogTitle: F.shareDialog });
    return;
  }
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  await navigator.share({ title, text, files: [new File([bytes], SHOT_FILE, { type: "image/jpeg" })] });
}
function openMail(inp) {
  const url = buildMailto(inp);
  if (!url) return;
  const a = Object.assign(document.createElement("a"), { href: url });
  document.body.appendChild(a); a.click(); a.remove();
}

A.fbSend = async () => {
  if (!canSend()) return;
  if (!signedIn()) {
    const inp = input(), shot = st.shot?.url, token = gate.token(), mine = st;
    busy = true; refreshBtn();
    const how = await sendSignedOut(route(), { share: () => shareReport(inp, shot), mail: () => openMail(inp) });
    if (st !== mine) return;
    busy = false;
    if (how === "cancel" || !formOpen(token)) { refreshBtn(); return; }
    openSheet(thanksHTML(how));
    return;
  }
  if (st.email.trim() && !validEmail(st.email.trim())) { showError(F.emailBad); $("#fbEmail")?.focus(); return; }
  const data = buildPayload(input());
  if (!data) return;
  const token = gate.token(), mine = st;
  busy = true; showError("");
  const b = sendBtn(); if (b) { b.disabled = true; b.lastChild.textContent = F.sending; }
  // The rules deployed before the screenshot field refuse it: then it goes again without (feedback.js sendWithFallback)
  const write = sendWithFallback(sendFeedback, data);
  write.catch(e => console.warn("feedback", e));
  // Offline: Firestore queues the write and sends it when the connection is back, so thank them now.
  // Online: wait for the server (up to 8 s, 15 s with a screenshot; a slow network counts as queued).
  const wait = navigator.onLine === false ? 0 : data.screenshot ? 15000 : 8000;
  const how = await Promise.race([write.then(r => (r.shotDropped ? "sent-noshot" : "sent")), new Promise(r => setTimeout(() => r("queued"), wait))]).catch(() => "error");
  // The sheet was closed (and maybe a new form opened, with its own st and busy) meanwhile: leave it alone
  if (!gate.isCurrent(token) || st !== mine) return;
  busy = false;
  if (!formOpen(token)) return;
  if (how === "error") { if (b?.isConnected) { b.lastChild.textContent = F.send; refreshBtn(); } showError(F.failed); return; }
  openSheet(thanksHTML(how));
};

/* ---------- items for "Report a mistake" ---------- */
const mk = (kind, rawId, sub, name, extra = {}) => {
  const id = itemId(kind, rawId, sub);
  const short = `${F.kind[kind]} ${rawId}${sub != null && sub !== "" ? "#" + sub : ""}`;
  return { id, kind, short, title: clip(name ? `${short} · ${name}` : short, LIMITS.itemTitle), parts: PARTS[kind] || ["other"], ...extra };
};

/** Fields of a Companion item for fact `n` (1-based). */
function sahabiItemFields(sb, n) {
  const short = `${sb.name}, ${F.fact(n)}`;
  return { fact: n, id: itemId("sahabi", sb.key || "X", n), short, title: clip(`${F.kind.sahabi} · ${short}`, LIMITS.itemTitle) };
}

/** Report the item a Home "This week" sheet shows. */
A.fbReport = kind => {
  if (!contentReady()) { loadContent().then(() => A.fbReport(kind)).catch(() => {}); return; }
  const now = NOW(), c = thisWeek(now);
  if (kind === "sahabi") {
    const sb = c.sahabi, mon = MON[now.getMonth()].slice(0, 3);
    const today = sb.fact ? [{ n: Math.min(sb.day, sb.facts.length), label: `${F.today} (${WEEK_UI.factDay(sb.day, mon)}) · ${headline(sb.fact)}` }] : [];
    const facts = [...today, ...sb.earlier.map(e => ({ n: e.day, label: `${WEEK_UI.factDay(e.day, mon)} · ${headline(e.text)}` }))];
    const n = facts[0]?.n || 1;
    A.feedback({ kind: "sahabi", parts: PARTS.sahabi, sb: { key: sb.key, name: sb.name }, facts, ...sahabiItemFields(sb, n) });
    return;
  }
  const it = c[kind]; if (!it?.id) return;
  A.feedback(mk(kind, it.id, null, it.title || it.name || headline(it.en || it.text || "")));
};
const headline = (s, n = 48) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s; };

/** The item a reader is on (for its Aa sheet), read from what is on screen. */
function readerItem(tool) {
  const v = document.querySelector("#v-tools");
  if (!v) return null;
  if (tool === "adhkar" || tool === "afterSalah") {
    const cards = [...v.querySelectorAll(".tl-ad[data-n], .tl-fold")];
    const cur = v.querySelector(".tl-ad.now") || v.querySelector(".tl-ad[data-n]");
    if (!cur) return null;
    const n = +cur.dataset.n, title = (cur.getAttribute("aria-label") || "").split(",")[0].trim();
    const total = cards.length;
    if (tool === "adhkar") {
      const set = T.set || autoSet(NOW());
      const it = mk("adhkar", set, n, `${set === "morning" ? TT.morningTitle : TT.eveningTitle} ${n}${title ? ", " + title : ""}`);
      return { ...it, short: `${set === "morning" ? TT.morningTitle : TT.eveningTitle} ${n}`, sub: F.inDhikr(n, total, title) };
    }
    const it = mk("aftersalah", n, null, title);
    return { ...it, short: `${TT.asTitle} ${n}`, sub: F.inDhikr(n, total, title) };
  }
  if (tool === "durud") {
    const n = T.durudN || 1, name = TT.durudNo(n);
    return { ...mk("durud", n, null, ""), short: name, title: name, sub: F.inItem(name) };
  }
  const pick = sel => {
    const secs = [...v.querySelectorAll(sel)], top = ($("#screen")?.getBoundingClientRect().top || 0) + 90;
    return { secs, el: secs.find(s => s.getBoundingClientRect().bottom > top) || secs[0] };
  };
  if (tool === "hizb") {
    const m = T.manzil || manzilToday(), { secs, el } = pick(".tl-hz[data-i]");
    if (!el) return null;
    const i = +el.dataset.i + 1, name = `${TT.manzil(m)}, ${i} of ${secs.length}`;
    return { ...mk("hizb", m, i, ""), short: `${F.kind.hizb}, ${name}`, title: `${F.kind.hizb} · ${name}`, sub: F.inItem(name) };
  }
  if (tool === "manzil") {
    const { secs, el } = pick(".tl-mz");
    if (!el) return null;
    const n = +(el.querySelector(".tl-no")?.textContent || secs.indexOf(el) + 1), ref = el.getAttribute("aria-label") || "";
    return { ...mk("manzil", n, null, ref), sub: F.inDhikr(n, secs.length, ref) };
  }
  return null;
}
const lastReader = {};
/** The "Report a mistake" row for a reader's Aa sheet (views/tools/index.js calls it). */
A.fbAaRow = tool => {
  const it = readerItem(tool); if (!it) return "";
  lastReader[tool] = it;
  return `<button type="button" class="fb-aarow" onclick="A.fbReportTool('${tool}')"><span class="ic">${FLAG_SVG}</span><span class="t"><b>${esc(F.reportMistake)}</b><small>${esc(it.sub)}</small></span><span class="chev">${svg(ICON.chev)}</span></button>`;
};
A.fbReportTool = tool => { const it = lastReader[tool] || readerItem(tool); if (it) A.feedback(it); };

/** The Qurʾān page menu's Report button: the page and mushaf on screen. */
/** On a tablet's two-page spread both pages are on screen: the sheet asks which one (A.fbPage), the page the reader is on first. */
A.fbReportQuran = () => {
  const m = quranMushaf(), ps = quranShown(), p = ps.includes(T.page) ? T.page : ps[0] || 1;
  const labels = { surah: document.querySelector("#v-tools .tl-qt b")?.textContent.trim() || "", mushafLabel: mushafName(m) };
  A.feedback({ ...quranItem(m, p, labels), parts: PARTS.quran, mushaf: m, labels, pages: ps.length > 1 ? ps : null });
};

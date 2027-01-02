// Owner, 1 Jan 2027 (the committee editor's "Update this month's start" did not show): Settings → Hijri date checks
// the signed-in user's editor rights every time it opens and draws the button with the answer; a check that couldn't be
// read says so (Try again); a failed save says why. The cloud side is tests/hijri-editor.test.js.
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { dkey } from "../src/util.js";

const mem = () => { const m = new Map(); return { get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear() }; };
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();

const S = store.defaultState(new Date(2026, 10, 1));
const A = {}, UI = { view: "settings" };
const root = { innerHTML: "" }, screen = { scrollTop: 0 };
const clock = { now: new Date(2026, 10, 20, 15) };
const env = { sheets: [], toasts: [], open: false, refresh: [], save: null, closed: 0, fields: {} };
const cl = vi.hoisted(() => ({ cloud: { available: true, user: null, lastSync: 0, hijriCheck: {} }, hijriEditors: {} }));
vi.mock("../src/app.js", () => ({
  S, UI, A, $: sel => (sel === "#v-settings" ? root : sel === "#screen" ? screen : sel === "#sheet" ? { querySelectorAll: () => [] }
    : sel === "#hijriSheetMark" ? (env.open ? {} : null) : env.fields[sel] || null),
  $$: () => [], NOW: () => clock.now, todayKey: () => dkey(clock.now),
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, toast: m => env.toasts.push(m), touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet: html => { env.sheets.push(html); env.open = true; }, closeSheet() { env.open = false; env.closed++; }, systemIsDark: () => false, replaceState() {},
}));
vi.mock("../src/platform.js", async importOriginal => ({
  ...(await importOriginal()),
  isNative: () => true, pageUrl: p => p, currentPosition() {}, cityName() {}, searchCity() {}, saveFile() {}, pickFile() {},
  biometryAvailable: async () => true, authenticate: async () => true, notificationsGranted: async () => true, requestNotifications: async () => true,
}));
vi.mock("../src/cloud.js", () => ({
  cloud: cl.cloud, hijriEditors: cl.hijriEditors, signIn() {}, signOut: async () => {}, sync: async () => {}, deleteAccount() {}, keepAccount() {}, agreeConsent() {},
  // the real one reads the committee document; here each call answers with what the test put in env.refresh
  refreshHijriCommittee: async id => { const r = env.refresh.shift() || { ok: false }; if (r.editor) cl.hijriEditors[id] = cl.cloud.user.uid; if (cl.cloud.user) cl.cloud.hijriCheck[id] = { uid: cl.cloud.user.uid, ok: r.ok }; return r.ok; },
  saveCommitteeMonth: async (...a) => { env.saved = a; if (env.save) throw env.save; },
}));
vi.mock("../src/notify.js", () => ({ reschedule() {}, askForExactAlarms: async () => true, exactAlarmStatus: async () => true, SNOOZE_MINS: [5, 10, 15, 20, 30], snoozeMinOf: st => st?.snoozeMin || 10 }));
vi.mock("../src/widget-bridge.js", () => ({ refreshWidgets: async () => {}, addTile: async () => null }));
vi.mock("../src/crash.js", () => ({ setCrashReporting: async () => {}, crashSupported: () => false }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "android", isNativePlatform: () => true } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };

const { hijriSaveError } = await import("../src/views/settings.js");
const { HIJRI_UI: H } = await import("../src/strings.js");
const { setHijriSource } = await import("../src/hijri.js");
const flush = () => new Promise(r => setTimeout(r, 0));
const last = () => env.sheets.at(-1);

beforeEach(() => {
  Object.assign(env, { sheets: [], toasts: [], open: false, refresh: [], save: null, saved: null, closed: 0, fields: {} });
  for (const k of Object.keys(cl.hijriEditors)) delete cl.hijriEditors[k];
  cl.cloud.hijriCheck = {};
  cl.cloud.user = { uid: "owner" };
  S.profile.onboarded = true;
  setHijriSource(() => ({ method: "committee", committee: "chc-na", adjust: 0 }));
});

describe("Settings → Hijri date: the editor's button", () => {
  it("opening the sheet checks (a new session knows nothing yet) and draws the button with the answer", async () => {
    env.refresh.push({ ok: true, editor: true });
    A.hijriSheet();
    expect(last()).not.toContain(H.editorRow); // not known yet
    await flush();
    expect(env.sheets).toHaveLength(2); // drawn again with the answer
    expect(last()).toContain(esc(H.editorRow));
    expect(last()).toContain("A.hijriEditorSheet()");
  });
  it("opening it again checks again (never kept from an earlier check), and the button shows at once", async () => {
    env.refresh.push({ ok: true, editor: true }, { ok: true, editor: true });
    A.hijriSheet(); await flush();
    env.open = false; env.sheets = [];
    A.hijriSheet();
    expect(last()).toContain(esc(H.editorRow)); // known from the first check: right away
    await flush();
    expect(env.refresh).toHaveLength(0); // and read again
  });
  it("not an editor: no button, no note", async () => {
    env.refresh.push({ ok: true });
    A.hijriSheet(); await flush();
    expect(last()).not.toContain(esc(H.editorRow));
    expect(last()).not.toContain(esc(H.checkFailed));
  });
  it("another account on the phone: the first account's rights don't count", async () => {
    env.refresh.push({ ok: true, editor: true }, { ok: true });
    A.hijriSheet(); await flush();
    cl.cloud.user = { uid: "bob" };
    env.open = false;
    A.hijriSheet();
    expect(last()).not.toContain(esc(H.editorRow));
  });
  it("the check couldn't be read (no connection): a short note with Try again", async () => {
    env.refresh.push({ ok: false });
    A.hijriSheet(); await flush();
    expect(last()).toContain(esc(H.checkFailed));
    expect(last()).toMatch(/onclick="A\.hijriSheet\(\)">Try again</);
  });
  it("signed out: no button and no note", async () => {
    cl.cloud.user = null;
    A.hijriSheet(); await flush();
    expect(last()).not.toContain(esc(H.editorRow));
    expect(last()).not.toContain(esc(H.checkFailed));
  });
});

describe("saving: what a failure says", () => {
  const editorSheet = async () => {
    env.refresh.push({ ok: true, editor: true });
    A.hijriSheet(); await flush();
    A.hijriEditorSheet();
    env.fields = { "#hjMonth": { value: "1448-6" }, "#hjDate": { value: "2026-11-11" }, "#hjNote": { value: "" }, "#hjSave": { disabled: false, isConnected: true } };
  };
  it("the editor sheet opens for an editor; Save sends the month and closes it", async () => {
    await editorSheet();
    expect(last()).toContain('id="hjSave"');
    await A.hijriEdSave();
    expect(env.saved.slice(0, 4)).toEqual(["chc-na", 1448, 6, "2026-11-11"]);
    expect(env.toasts.at(-1)).toBe(H.edSaved);
    expect(env.closed).toBe(1);
  });
  it("refused by the rules: says so (not \"check your connection\") and checks the rights again; the sheet stays", async () => {
    await editorSheet();
    env.save = Object.assign(new Error("denied"), { code: "permission-denied" });
    env.refresh.push({ ok: true });
    await A.hijriEdSave();
    expect(env.toasts.at(-1)).toBe(H.edDenied);
    expect(env.refresh).toHaveLength(0); // checked again
    expect(env.closed).toBe(0);
    expect(env.fields["#hjSave"].disabled).toBe(false); // can try again
  });
  it("each code has its words", () => {
    expect(hijriSaveError({ code: "timeout" })).toBe(H.edSlow);
    expect(hijriSaveError({ code: "offline" })).toBe(H.edFailed);
    expect(hijriSaveError({ code: "unavailable" })).toBe(H.edFailed);
    expect(hijriSaveError({ code: "unauthenticated" })).toBe(H.edSignIn);
    expect(hijriSaveError(new Error("x"))).toBe(H.edFailed);
    expect(hijriSaveError({ code: "failed-precondition" })).toBe("Couldn’t save (failed-precondition).");
  });
  it("a second tap while saving does nothing", async () => {
    await editorSheet();
    env.fields["#hjSave"].disabled = true;
    await A.hijriEdSave();
    expect(env.saved).toBeNull();
  });
});

function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

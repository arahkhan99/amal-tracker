// Privacy audit fixes (docs/legal/policy-update-2026-12.md, approved 24 Dec 2026):
// C1 a locked phone never shows an excused day (Siri is in shortcuts-voice.test.js; the native surfaces are checked here
//    from their sources, since Swift and the Android widgets aren't run by these tests),
// C3/C4 the consent block links the Consumer Health Data Privacy Policy and says how to withdraw; Privacy & data and
//    About link the health-data and licences pages,
// C5 Reset all data also clears what Zad keeps beside the state (helper caches, the native widget data),
// C6/C7 the crash-report answer is per phone (never synced, restored or merged), and only asked where it works (Android),
// C9 no "only you" / "anonymous" overstatements.
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import * as store from "../src/store.js";

/** A Storage-like map with key()/length, as the reset sweep needs. */
function memStorage() {
  const m = new Map();
  return {
    get length() { return m.size; }, key: i => [...m.keys()][i] ?? null,
    getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); },
    clear: () => m.clear(), _m: m,
  };
}
globalThis.localStorage = memStorage();
globalThis.sessionStorage = memStorage();

const S = store.defaultState(new Date(2026, 10, 1));
S.profile.onboarded = true;
S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago, IL", source: "gps" };
const A = {}, UI = { view: "settings" };
const root = { innerHTML: "" }, screen = { scrollTop: 0 };
const sheets = [];
const env = { plat: "android", native: true };
const calls = [];
vi.mock("../src/app.js", () => ({
  S, UI, A, $: sel => (sel === "#v-settings" ? root : sel === "#screen" ? screen : null), $$: () => [], NOW: () => new Date(2026, 10, 17, 15), todayKey: () => "2026-11-17",
  onRender() {}, onCommit() {}, commit() {}, render() {}, go() {}, toast() {}, touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: () => "", openSheet: h => sheets.push(h), closeSheet() {}, systemIsDark: () => false,
  replaceState: next => { calls.push("replaceState"); for (const k of Object.keys(S)) delete S[k]; Object.assign(S, next); },
}));
vi.mock("../src/platform.js", async importOriginal => ({
  ...(await importOriginal()),
  isNative: () => env.native, pageUrl: p => p, currentPosition() {}, cityName() {}, searchCity() {}, saveFile() {}, pickFile() {},
  biometryAvailable: async () => true, authenticate: async () => true, requestNotifications: async () => true,
}));
vi.mock("../src/cloud.js", () => ({
  cloud: { available: true, user: null, lastSync: 0 }, signIn() {}, signOut: async () => { calls.push("signOut"); }, sync: async () => {}, deleteAccount() {}, keepAccount() {},
  hijriEditors: {}, refreshHijriCommittee: async () => false, saveCommitteeMonth() {}, agreeConsent() {},
}));
vi.mock("../src/notify.js", () => ({
  reschedule() {}, askForExactAlarms: async () => true, exactAlarmStatus: async () => true, SNOOZE_MINS: [5, 10, 15, 20, 30], snoozeMinOf: st => st?.snoozeMin || 10,
  cancelAllReminders: async () => { calls.push("cancelAllReminders"); },
}));
vi.mock("../src/widget-bridge.js", () => ({
  refreshWidgets: async () => {}, addTile: async () => null, clearWidgets: async () => { calls.push("clearWidgets"); },
}));
vi.mock("../src/crash.js", () => ({
  setCrashReporting: async on => { calls.push(`crash:${on}`); }, crashSupported: () => env.native && env.plat === "android",
}));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => env.plat, isNativePlatform: () => env.native } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };

await import("../src/views/settings.js");
const consent = await import("../src/views/consent.js");
const { cloud } = await import("../src/cloud.js");
const { CONSENT, SETTINGS_X, STR } = await import("../src/strings.js");
const reset = await import("../src/reset.js");
const read = p => fs.readFileSync(p, "utf8");
const page = p => { UI.view = "settings"; A.settingsPage(p); return root.innerHTML; };

beforeEach(() => { calls.length = 0; localStorage.clear(); sessionStorage.clear(); env.native = true; env.plat = "android"; });

describe("C6/C7: the crash-report answer is per phone", () => {
  it("lives in this phone's own key, not in S", () => {
    const st = memStorage();
    expect(store.crashChoice(st)).toBeUndefined();
    store.setCrashChoice(true, st); expect(store.crashChoice(st)).toBe(true); expect(st.getItem(store.CRASH_KEY)).toBe("1");
    store.setCrashChoice(false, st); expect(store.crashChoice(st)).toBe(false);
    store.setCrashChoice(null, st); expect(store.crashChoice(st)).toBeUndefined();
  });
  it("an older save's own answer moves to the phone's key once; S never keeps it", () => {
    const st = memStorage(), old = store.defaultState(); old.profile.onboarded = true; old.settings.crashReports = true;
    st.setItem("amal-tracker-v1", JSON.stringify(old));
    const s = store.load(st);
    expect(s.settings).not.toHaveProperty("crashReports");
    expect(store.crashChoice(st)).toBe(true);
    // this phone already answered: an older copy can't change it
    store.setCrashChoice(false, st);
    store.load(st);
    expect(store.crashChoice(st)).toBe(false);
  });
  it("a restore, a cloud merge or a backup never carries another phone's answer", () => {
    const mine = store.normalize({ ...store.defaultState(), profile: { onboarded: true } });
    const theirs = store.defaultState(); theirs.profile.onboarded = true; theirs.settings.crashReports = true; theirs.updatedAt = Date.now() + 1e6;
    expect(store.normalize(theirs).settings).not.toHaveProperty("crashReports"); // a backup file restored (A.restore)
    expect(store.mergeStates(mine, theirs).settings).not.toHaveProperty("crashReports"); // the cloud copy is newer
    const fresh = store.defaultState(); // set-up not finished: the cloud copy is taken whole
    expect(store.mergeStates(fresh, theirs).settings).not.toHaveProperty("crashReports");
    expect(JSON.stringify(mine)).not.toContain("crashReports"); // so a backup or an upload never has it
  });
  it("the Settings switch is on Android only, and records this phone's answer", () => {
    expect(page("data")).toContain("A.crashToggle()");
    A.crashToggle();
    expect(store.crashChoice()).toBe(true);
    expect(S.settings).not.toHaveProperty("crashReports");
    expect(calls).toContain("crash:true");
    A.crashToggle();
    expect(store.crashChoice()).toBe(false);
    env.plat = "ios";
    expect(page("data")).not.toContain("A.crashToggle()"); // Crashlytics isn't in the iOS build yet
    env.native = false; env.plat = "web";
    expect(page("data")).not.toContain("A.crashToggle()");
  });
  it("crash.js says where reports can be sent, with a note for turning it on for iOS", () => {
    const src = read("src/crash.js");
    expect(src).toContain('export const crashSupported = () => native() && Capacitor.getPlatform() === "android";');
    expect(src).toMatch(/When it is linked there, return native\(\) here/);
  });
});

describe("C5: Reset all data clears what Zad keeps beside the state", () => {
  const seed = () => {
    for (const k of ["zad-geo-names", "zad-hijri-committees", "zad-dev", "zad-cloud-seen", "zad-pending-seen", "zad-wk-opened",
      "zad-mknow", "zad-pv-levelup", "zad-qnight", "zad-crash-reports", "amal-cloud-meta", "zad-phone-text", "zad-sync-full", "someone-else"])
      localStorage.setItem(k, "x");
    sessionStorage.setItem("zad-consent-pending", "x");
  };
  it("clearZadStorage removes every Zad key except the kept ones", () => {
    seed();
    const gone = reset.clearZadStorage(localStorage);
    expect(gone.sort()).toEqual(["zad-cloud-seen", "zad-crash-reports", "zad-dev", "zad-geo-names", "zad-hijri-committees", "zad-mknow", "zad-pending-seen", "zad-pv-levelup", "zad-qnight", "zad-wk-opened"]);
    expect([...localStorage._m.keys()].sort()).toEqual(["amal-cloud-meta", "someone-else", "zad-phone-text", "zad-sync-full"]);
    expect(reset.KEEP).toEqual(["amal-tracker-v1", "amal-cloud-meta", "zad-sync-full", "zad-phone-text"]);
  });
  it("A.reset: signs out, swaps the state, then clears storage and the native side (widgets, queue, reminders, shortcuts), then set-up", async () => {
    seed();
    S.settings.location = { lat: 1, lng: 2, label: "X", source: "gps" };
    cloud.user = { uid: "u1", email: "a@b.c" };
    A.startOnboarding = () => { calls.push("startOnboarding"); };
    await A.reset();
    cloud.user = null;
    expect(calls[0]).toBe("signOut");
    expect(calls[1]).toBe("replaceState"); // first: with set-up not finished nothing is written to the widgets again
    expect(calls).toEqual(expect.arrayContaining(["crash:false", "clearWidgets", "cancelAllReminders"]));
    expect(calls.at(-1)).toBe("startOnboarding"); // last: so set-up asks about crash reports again
    expect(S.profile.onboarded).toBe(false);
    for (const k of ["zad-geo-names", "zad-hijri-committees", "zad-dev", "zad-cloud-seen", "zad-crash-reports"]) expect(localStorage.getItem(k)).toBeNull();
    expect(sessionStorage.getItem("zad-consent-pending")).toBeNull();
    expect(localStorage.getItem("someone-else")).toBe("x");
  });
  it("on the web there is no native side to clear", async () => {
    env.native = false; env.plat = "web"; seed();
    A.startOnboarding = () => { calls.push("startOnboarding"); };
    await A.reset();
    expect(calls).not.toContain("clearWidgets");
    expect(localStorage.getItem("zad-geo-names")).toBeNull();
  });
  it("Delete account → Also clear Zad on this phone takes the same path", () => {
    const src = read("src/views/settings.js");
    expect(src).toContain("if (clearLocal) await wipePhone();");
    expect(src).not.toMatch(/replaceState\(store\.defaultState\(\)\); A\.startOnboarding\(\)/);
  });
  it("both native plugins have clear(): snapshot, queue, reminder map and shortcuts, then a redraw", () => {
    const j = read("android/app/src/main/java/com/zad/app/ZadWidgetsPlugin.java"), ws = read("android/app/src/main/java/com/zad/app/widget/WidgetStore.java");
    expect(j).toMatch(/public void clear\(PluginCall call\) \{\s+WidgetStore\.clearAll\(getContext\(\)\);\s+ZadShortcuts\.set\(getContext\(\), "\[\]"\);\s+WidgetUpdater\.updateAll\(getContext\(\)\);/);
    // (and the tasbīḥ queue and its "stopped" stamp, src/tasbih-widget.js, and the Goals widget's +1 / ✓ queue,
    // src/goals-widget.js)
    expect(ws).toMatch(/remove\(KEY\)\.remove\(KEY_PENDING\)\.remove\(KEY_TB\)\.remove\(KEY_GL\)\.remove\(KEY_TB_STOPPED\)\.remove\(ReminderCanceller\.KEY\)\.commit\(\)/);
    expect(read("ios/App/App/ZadWidgetsPlugin.swift")).toMatch(/@objc func clear\(_ call: CAPPluginCall\) \{[\s\S]*?writeTasbih\(\[\], store\)\s+PendingQueue\.writeGoals\(\[\], store\)/);
    const sw = read("ios/App/App/ZadWidgetsPlugin.swift");
    expect(sw).toContain('CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)');
    expect(sw).toMatch(/@objc func clear\(_ call: CAPPluginCall\) \{[\s\S]*?PendingQueue\.write\(\[\], store\)[\s\S]*?removeObject\(forKey: ZadWidgetsPlugin\.key\)[\s\S]*?removeObject\(forKey: "reminders"\)[\s\S]*?ZadQuickActions\.set\(\[\]\)[\s\S]*?reloadWidgets\(\)/);
    expect(read("src/widget-bridge.js")).toContain("await ZadWidgets.clear();");
  });
});

describe("C1: lock-screen surfaces never show an excused day", () => {
  it("Android Now notification: always private, with the times-only picture as the public version", () => {
    const src = read("android/app/src/main/java/com/zad/app/widget/NowNotification.java");
    expect(src).not.toContain("VISIBILITY_PUBLIC");
    expect(src).toContain("b.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);");
    expect(src).toContain("WidgetModel.buildTimesOnly(c, now)");
    expect(src).toContain("b.setPublicVersion(base(c, pub).build());");
    const m = read("android/app/src/main/java/com/zad/app/widget/WidgetModel.java");
    expect(m).toContain('m.showTimesOnly = forceTimesOnly || (snap.optBoolean("showTimesOnly", false) && !ignoreTimesOnly);');
  });
  it("Quick Settings tile: an excused day reads like a logged prayer (nothing to log, the next prayer's time)", () => {
    const src = read("android/app/src/main/java/com/zad/app/widget/ZadTileService.java");
    expect(src).toContain('m.nextName != null ? m.label("begins", m.nextName, m.nextTimeLabel) : null');
  });
  it("iPhone lock-screen widgets: an excused day is the Show times only picture; the dots are privacy-sensitive", () => {
    const w = read("ios/App/ZadWidget/ZadWidget.swift"), m = read("ios/App/ZadWidget/WidgetModel.swift");
    expect(w).toContain('StaticConfiguration(kind: "ZadLock", provider: ZadProvider(lock: true))');
    expect(w).toContain("lock ? WidgetModel.buildLock(snap, pending: pending, now: now) : WidgetModel.build(snap, pending: pending, now: now)");
    expect(w).toContain(".privacySensitive()");
    expect(m).toMatch(/static func buildLock[\s\S]*?if m\.showTimesOnly \|\| !m\.excusedNow \{ return m \}\s+return build\(snap, pending: pending, now: now, forceTimesOnly: true\)/);
    expect(m).toContain("let timesOnly = forceTimesOnly || (respectTimesOnly && snap.showTimesOnly == true)");
  });
  it("iOS Control: an excused day shows when the next prayer begins, as after a log", () => {
    const w = read("ios/App/ZadWidget/ZadWidget.swift");
    expect(w).toMatch(/case \.remembrance:\s+\/\/[^\n]*\n\s+if let n = m\.upNextName, let t = m\.upNextTime \{ return ZadControlValue\(title: m\.fill\("begins", p: n, t: t\)/);
  });
  it("Siri (Swift) has no excused reply and answers an excused day with the nothing-open words", () => {
    const v = read("ios/App/App/ZadVoice.swift");
    expect(v).not.toContain("voiceExcused");
    expect(v).not.toMatch(/excused day, so/);
    expect(v).toContain('"voiceNone": "There’s nothing to log right now. {p} begins at {t}."');
    expect(v).toMatch(/if logged \{ return refuse\(fill\("voiceAlready", n, ""\), day\.date, p\) \}\s+\/\/[^\n]*\n\s+if excused \{ return nothingOpen\(\) \}/);
  });
});

describe("C3/C4: consent links the health-data policy and says how to withdraw", () => {
  it("every consent block has both policy links and the withdrawal path", () => {
    cloud.user = { uid: "u1", email: "a@b.c" };
    A.consentSheet();
    cloud.user = null;
    for (const html of [consent.signInSheetHtml(), consent.loginBodyHtml(), sheets.at(-1)]) {
      expect(html).toContain('href="privacy.html#sensitive"');
      expect(html).toContain('href="health-data.html"');
      expect(html).toContain(CONSENT.healthPolicy);
      expect(html).toContain("withdraw this consent");
      expect(html).toContain("Settings → Privacy &amp; data → Delete account and data");
    }
    // the path names real labels
    expect(SETTINGS_X.pages.data).toBe("Privacy & data");
    expect(SETTINGS_X.deleteAcct).toBe("Delete account and data");
  });
  it("Privacy & data links the health-data and licences pages next to the privacy policy and terms; About links the licences", () => {
    const d = page("data");
    for (const p of ["privacy.html", "health-data.html", "terms.html", "licenses.html"]) expect(d).toContain(`href="${p}"`);
    expect(d).toContain(SETTINGS_X.healthData);
    expect(d).toContain(SETTINGS_X.licences);
    expect(page("about")).toContain('href="licenses.html"');
    expect(fs.existsSync("public/health-data.html") && fs.existsSync("public/licenses.html")).toBe(true);
  });
});

describe("C9: no overstated privacy wording", () => {
  it("no 'only you can see' or 'anonymous' claims in the app's text", () => {
    const all = JSON.stringify(STR) + read("src/strings.js");
    expect(all).not.toMatch(/Only you (can )?see/);
    expect(all).not.toMatch(/\bAnonymous\b/);
  });
});

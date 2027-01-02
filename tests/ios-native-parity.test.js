// The iPhone widget code keeps in step with the JS reference (src/widgets.js, src/voice.js) and Android (times /
// notifications / native review, 1 Jan 2027). Source checks: there is no Swift compiler here, so these read the files.
// - the default labels equal WIDGET_LABELS (the widgets' own, Siri's voice* ones in ZadVoice.swift);
// - the snapshot is read at exactly SNAPSHOT_VERSION (JS `snap.v !== SNAPSHOT_VERSION`), in the same time zone, with
//   days[].times decoded leniently (A5) and one shared "now / next" (A4) for the widgets, the Control and Siri;
// - the queue caps match Android's; the privacy manifests declare the App Group's UserDefaults reason (C1, C2).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { WIDGET_LABELS, SNAPSHOT_VERSION } from "../src/widgets.js";

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const model = read("ios/App/ZadWidget/WidgetModel.swift"), voice = read("ios/App/App/ZadVoice.swift");

/** The "key": "value" pairs of a Swift [String: String] literal that starts at `start` and ends at the next "]". */
function swiftDict(src, start) {
  const from = src.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  const body = src.slice(from + start.length, src.indexOf("]", from + start.length));
  return Object.fromEntries([...body.matchAll(/"([A-Za-z0-9]+)": "([^"]*)"/g)].map(m => [m[1], m[2]]));
}

describe("iPhone widgets follow the JS reference", () => {
  it("default labels: WIDGET_LABELS word for word (iPhone adds only `in`)", () => {
    const swift = swiftDict(model, "static let defaultLabels: [String: String] = [");
    const siri = swiftDict(voice, "static let defaults: [String: String] = [");
    for (const [k, v] of Object.entries(WIDGET_LABELS)) {
      if (k.startsWith("voice")) expect([k, siri[k]]).toEqual([k, v]);
      else expect([k, swift[k]]).toEqual([k, v]);
    }
    expect(Object.keys(swift).filter(k => !(k in WIDGET_LABELS))).toEqual(["in"]);
    expect(Object.keys(siri).filter(k => !(k in WIDGET_LABELS))).toEqual([]);
  });
  it("reads only SNAPSHOT_VERSION, from the phone's time zone, and decodes a bad time without failing the snapshot", () => {
    expect(model).toContain(`static let snapshotVersion = ${SNAPSHOT_VERSION}`);
    expect(model).toContain("guard let snap = snap, snap.v == snapshotVersion else { return nil }");
    expect(model).not.toMatch(/snap\.v >= 1/);
    expect(voice).not.toMatch(/snap\.v >= 1/);
    expect(model).toContain("if let tz = snap.tz, !tz.isEmpty, tz != TimeZone.current.identifier { return nil }");
    expect(model).toContain("let times: Times?");
    expect(model).not.toContain("let times: [String: Double]");
    expect(model).toContain("if let x = v.value, x.isFinite, x > 0 { out[k] = x }");
    expect(model).toContain('var usable: Bool { ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"].allSatisfy { time($0) != nil } }');
  });
  it("one now / next for the widgets, the Control and Siri (ʿIshāʾ after midnight: last night's Maghrib)", () => {
    expect(model).toContain('if nowMs < t(y, "Isha") { return (y, "Maghrib", t(y, "Isha")) }');
    expect(model).toContain('return (y, "Isha", t(today, "Fajr"))');
    expect(model).toContain('if nowMs < t(a.today, "Fajr"), let y = a.yesterday, t(y, "Isha") > nowMs { return (y, "Isha") }');
    expect(model).toContain("let cur = currentWindow(ctx, nowMs: nowMs)");
    expect(voice).toContain("let cur = WidgetModel.currentWindow(ctx, nowMs: nowMs)");
    expect(voice).toContain("guard let n = WidgetModel.nextPrayer(ctx, nowMs: nowMs)");
    expect(voice).not.toMatch(/stride\(from: prayers\.count - 1/); // no second copy of the rule
    // a named prayer before Fajr (src/voice.js voiceTarget): the one open now is last night's; ʿIshāʾ always is
    expect(voice).toMatch(/if beforeFajr, let c = cur, c\.p == p \{\s+day = c\.day\s+\} else if beforeFajr && p == "Isha" \{/);
  });
  it("tasbīḥ: a step without a whole target never fails the decode; its tasbīḥ counts freely (as the JS sends it)", () => {
    const tb = read("ios/App/ZadWidget/TasbihModel.swift");
    expect(tb).toContain("target = try? c.decodeIfPresent(Int.self, forKey: .target)");
    expect(tb).toContain("var isFree: Bool { free == true || steps.contains { ($0.target ?? 0) <= 0 } }");
    // the ⇄ entry's step: null, or a whole number 0…9, never a JSON boolean (validTbEntry)
    expect(tb).toContain("CFGetTypeID(s as CFTypeRef) != CFBooleanGetTypeID()");
  });
  it("the 12/24-hour setting is read each time, not once per process", () => {
    expect(model).toContain("static var uses24h: Bool {");
    expect(model).not.toContain("static let uses24h");
  });
  it("queue caps: the pending logs as Android's MAX_PENDING", () => {
    const java = read("android/app/src/main/java/com/zad/app/widget/WidgetStore.java");
    const cap = +java.match(/static final int MAX_PENDING = (\d+);/)[1];
    expect(model).toContain(`static let maxEntries = ${cap}`);
  });
  it("a log from an App Intent waits for the reminders to go; the reminder map is changed under the queue's lock", () => {
    const actions = read("ios/App/ZadWidget/ZadActions.swift"), plugin = read("ios/App/App/ZadWidgetsPlugin.swift");
    expect(actions).toContain("if added != nil { await cancelRemindersAndWait(date: date, prayer: prayer) }");
    expect(actions).toMatch(/let names: \[String\] = PendingStore\.withLock \{[\s\S]*?map\.removeValue\(forKey: key\)/);
    expect(voice).toContain("await ZadActions.cancelRemindersAndWait(date: decision.date, prayer: decision.prayer)");
    expect(plugin).toContain('PendingQueue.withLock { () -> Void in store.set(json, forKey: "reminders") }');
  });
  it("the large widget never says Excused (as Android's hideStatus)", () => {
    const w = read("ios/App/ZadWidget/ZadWidget.swift");
    expect(w).toContain('private var hideStatus: Bool { m.showTimesOnly || x.state == "excused" }');
    expect(w).toContain('let mark = hideStatus ? (open ? "now" : "upcoming") : x.state');
    expect(w).toContain('} else if !hideStatus && x.state != "upcoming" && x.state != "now" {');
  });
});

describe("iPhone privacy manifests", () => {
  const reasons = (xml, api) => {
    const at = xml.indexOf(`<string>${api}</string>`);
    if (at < 0) return [];
    const arr = xml.slice(at, xml.indexOf("</array>", at));
    return [...arr.matchAll(/<string>([0-9A-F]{4}\.\d)<\/string>/g)].map(m => m[1]);
  };
  it("the widget extension has its own: UserDefaults 1C8F.1 (App Group), no tracking, nothing collected", () => {
    const x = read("ios/App/ZadWidget/PrivacyInfo.xcprivacy");
    expect(reasons(x, "NSPrivacyAccessedAPICategoryUserDefaults")).toEqual(["1C8F.1"]);
    expect(x).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/);
    expect(x).toMatch(/<key>NSPrivacyCollectedDataTypes<\/key>\s*<array\/>/);
    // and the script puts it in the extension's Resources
    const rb = read("scripts/ios/add-widget-target.rb");
    expect(rb).toContain("WIDGET_RESOURCES = %w[PrivacyInfo.xcprivacy].freeze");
    expect(rb).toContain("widget.resources_build_phase.add_file_reference(ref, true)");
  });
  it("the app: UserDefaults CA92.1 and 1C8F.1; crash data declared exactly when Crashlytics is linked on iOS", () => {
    const x = read("ios/App/App/PrivacyInfo.xcprivacy");
    expect(reasons(x, "NSPrivacyAccessedAPICategoryUserDefaults")).toEqual(["CA92.1", "1C8F.1"]);
    const live = x.replace(/<!--[\s\S]*?-->/g, ""); // comments out
    const linked = read("ios/App/CapApp-SPM/Package.swift").includes("Crashlytics");
    // Linking it: uncomment the CrashData entry (the TODO in the manifest) and update the App Store label
    expect(live.includes("<string>NSPrivacyCollectedDataTypeCrashData</string>")).toBe(linked);
  });
});

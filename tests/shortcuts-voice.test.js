// Quick access (Dec 2026): app-icon shortcuts (src/shortcuts.js), their zad:// links (src/widgets.js), and voice
// logging (src/voice.js, the reference for Siri's App Intents in ios/App/App/ZadVoice.swift).
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { addDays, fmt12 } from "../src/util.js";
import { parseDeepLink, deepLink, prayerFromSpeech, buildSnapshot, WIDGET_LABELS } from "../src/widgets.js";
import { shortcutItems, logShortcut, MAX_SHORTCUTS } from "../src/shortcuts.js";
import { voiceDecision, voiceTarget } from "../src/voice.js";
import { applyPendingLogs, validEntry, QUEUE_SOURCES } from "../src/pending.js";

const DAY = new Date(2026, 10, 5); // Thu 5 Nov 2026 (Chicago, the test TZ)
const KEY = "2026-11-05";
const fresh = () => {
  const S = store.defaultState(DAY);
  S.createdKey = "2026-11-01";
  S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago" };
  return S;
};
const T = (S, d = DAY) => timesFor(d, S.settings);
const after = (d, min) => new Date(+d + min * 60000);

describe("zad:// links for the shortcuts and voice", () => {
  it("builds and parses the new kinds", () => {
    expect(parseDeepLink(deepLink.qibla())).toEqual({ kind: "qibla" });
    expect(parseDeepLink(deepLink.read())).toEqual({ kind: "read" });
    expect(parseDeepLink(deepLink.open("makeups"))).toEqual({ kind: "open", view: "makeups" });
    expect(deepLink.voice()).toBe("zad://voice");
    expect(deepLink.voice("Asr")).toBe("zad://voice?p=Asr");
    expect(deepLink.voice("Asr", true)).toBe("zad://voice?p=Asr&c=1");
    expect(deepLink.voice(null, true)).toBe("zad://voice?c=1");
    expect(parseDeepLink(deepLink.voice())).toEqual({ kind: "voice", p: null, congregation: false });
    expect(parseDeepLink(deepLink.voice("Asr", true))).toEqual({ kind: "voice", p: "Asr", congregation: true });
    expect(parseDeepLink(deepLink.voice(null, true))).toEqual({ kind: "voice", p: null, congregation: true });
  });
  it("reads spoken prayer names, and refuses anything that isn't one of the five", () => {
    expect(parseDeepLink("zad://voice?p=zuhr")).toEqual({ kind: "voice", p: "Dhuhr", congregation: false });
    expect(parseDeepLink("zad://voice?p=%CA%BFIsh%C4%81%CA%BE")).toMatchObject({ p: "Isha" }); // ʿIshāʾ
    expect(parseDeepLink("zad://voice?p=Lunch")).toBeNull();
    expect(prayerFromSpeech("ʿAsr")).toBe("Asr");
    expect(prayerFromSpeech("Dhuhr")).toBe("Dhuhr");
    expect(prayerFromSpeech("Sunrise")).toBeNull();
    expect(prayerFromSpeech("")).toBeNull();
  });
  it("maps an assistant's feature names (zad://feature?name=…)", () => {
    const f = name => parseDeepLink(`zad://feature?name=${encodeURIComponent(name)}`);
    expect(f("Qibla")).toEqual({ kind: "qibla" });
    expect(f("Continue reading")).toEqual({ kind: "read" });
    expect(f("Make-ups")).toEqual({ kind: "open", view: "makeups" });
    expect(f("log my prayer")).toEqual({ kind: "voice", p: null, congregation: false });
    expect(f("Log ʿAsr")).toEqual({ kind: "voice", p: "Asr", congregation: false });
    expect(f("log asr in congregation")).toEqual({ kind: "voice", p: "Asr", congregation: true });
    expect(f("Fajr")).toEqual({ kind: "voice", p: "Fajr", congregation: false });
    expect(f("weather")).toBeNull();
    expect(f("")).toBeNull();
  });
  it("still parses the widget links as before", () => {
    expect(parseDeepLink(deepLink.log("Asr", KEY))).toEqual({ kind: "log", p: "Asr", date: KEY });
    expect(parseDeepLink("zad://nothing")).toBeNull();
  });
});

describe("shortcutItems (long-press the app icon)", () => {
  it("is empty before set-up", () => {
    const S = fresh(); S.profile.onboarded = false;
    expect(shortcutItems(S, DAY)).toEqual([]);
  });
  it("names the open prayer and links to its log sheet, then Qibla, Continue reading, Make-ups", () => {
    const S = fresh(), now = after(T(S).Asr, 10);
    const items = shortcutItems(S, now);
    expect(items.map(i => i.id)).toEqual(["log", "qibla", "read", "makeups"]);
    expect(items.length).toBeLessThanOrEqual(MAX_SHORTCUTS);
    expect(items[0]).toMatchObject({ long: "Log ʿAsr", short: "Log ʿAsr", url: deepLink.log("Asr", KEY) });
    expect(items[1]).toMatchObject({ long: "Qibla", url: "zad://qibla" });
    expect(items[2]).toMatchObject({ long: "Read Qurʾān", url: "zad://read" }); // nothing read yet
    expect(items[2].sub).toBeUndefined();
    expect(items[3]).toMatchObject({ long: "Make-ups", url: "zad://open?v=makeups" });
  });
  it("falls back to 'Log a prayer' → Today once the open prayer is logged, or when none is open", () => {
    const S = fresh(), t = T(S);
    store.setPrayer(S, KEY, "Asr", "ontime", after(t.Asr, 5));
    expect(shortcutItems(S, after(t.Asr, 10))[0]).toMatchObject({ long: "Log a prayer", short: "Log prayer", url: "zad://today" });
    const morning = after(t.Sunrise, 60); // between sunrise and Zuhr nothing is open
    expect(shortcutItems(fresh(), morning)[0].url).toBe("zad://today");
  });
  it("on an excused day offers Today, not a log sheet", () => {
    const S = fresh(), t = T(S);
    store.ensureDay(S, KEY).excused = true;
    expect(shortcutItems(S, after(t.Asr, 10))[0].url).toBe("zad://today");
  });
  it("last night's ʿIshāʾ before Fajr is dated yesterday", () => {
    const S = fresh(), now = after(T(S).Fajr, -30);
    expect(shortcutItems(S, now)[0]).toMatchObject({ long: "Log ʿIshāʾ", url: deepLink.log("Isha", "2026-11-04") });
  });
  it("says Continue reading with the saved page once reading has started", () => {
    const S = fresh();
    S.tools = { ...(S.tools || {}), quran: { pages: { indopak15: 245 } } };
    expect(shortcutItems(S, DAY).find(i => i.id === "read")).toMatchObject({ long: "Continue reading", sub: "Page 245" });
  });
  it("leaves out Continue reading and Make-ups when they're off", () => {
    const S = fresh();
    S.settings.hiddenTools = ["quran"];
    S.settings.features = { ...S.settings.features, makeups: false };
    expect(shortcutItems(S, DAY).map(i => i.id)).toEqual(["log", "qibla"]);
  });
  it("reuses a snapshot passed in", () => {
    const S = fresh(), now = after(T(S).Asr, 10), snap = buildSnapshot(S, now);
    expect(shortcutItems(S, now, { snapshot: snap })).toEqual(shortcutItems(S, now));
  });
  it("logShortcut without a model (no snapshot for today) opens Today", () => {
    expect(logShortcut(null)).toMatchObject({ id: "log", url: "zad://today" });
  });
});

describe("voiceDecision (the rule Siri's App Intents port)", () => {
  it("logs the named prayer while its time is in, on time or in congregation", () => {
    const S = fresh(), now = after(T(S).Asr, 10);
    expect(voiceDecision(S, { prayer: "Asr" }, now)).toMatchObject({ ok: true, date: KEY, p: "Asr", status: "ontime", message: "ʿAsr logged, on time." });
    expect(voiceDecision(S, { prayer: "Asr", congregation: true }, now)).toMatchObject({ ok: true, status: "congregation", message: "ʿAsr logged, in congregation." });
  });
  it("logs nothing for a prayer whose time has ended, and says to open Zad", () => {
    const S = fresh(), now = after(T(S).Asr, 10);
    expect(voiceDecision(S, { prayer: "Fajr" }, now)).toMatchObject({ ok: false, reason: "ended", p: "Fajr", date: KEY, message: "Fajr’s time has ended. Open Zad to log it." });
    expect(voiceDecision(S, { prayer: "Dhuhr" }, now)).toMatchObject({ ok: false, reason: "ended", message: "Zuhr’s time has ended. Open Zad to log it." });
    // between sunrise and Zuhr, Fajr has ended too
    expect(voiceDecision(S, { prayer: "Fajr" }, after(T(S).Sunrise, 5))).toMatchObject({ ok: false, reason: "ended" });
    // already logged: says so rather than "ended"
    store.setPrayer(S, KEY, "Fajr", "ontime", after(T(S).Fajr, 5));
    expect(voiceDecision(S, { prayer: "Fajr" }, now)).toMatchObject({ ok: false, reason: "already", message: "Fajr is already logged." });
    expect(store.prayerStatus(S, KEY, "Dhuhr")).toBeNull();
  });
  it("'my prayer' is the prayer whose time is in now", () => {
    const S = fresh(), t = T(S);
    expect(voiceDecision(S, {}, after(t.Dhuhr, 5))).toMatchObject({ ok: true, p: "Dhuhr", message: "Zuhr logged, on time." });
    const r = voiceDecision(S, {}, after(t.Sunrise, 30));
    expect(r).toMatchObject({ ok: false, reason: "none" });
    expect(r.message).toBe(`There’s nothing to log right now. Zuhr begins at ${fmt12(t.Dhuhr)}.`);
  });
  it("refuses a prayer that hasn't begun, saying when it begins", () => {
    const S = fresh(), t = T(S), now = after(t.Dhuhr, 5);
    expect(voiceDecision(S, { prayer: "Maghrib" }, now)).toMatchObject({ ok: false, reason: "notStarted", message: `Maghrib hasn’t begun yet. It begins at ${fmt12(t.Maghrib)}.` });
  });
  it("ʿIshāʾ before Fajr is last night's", () => {
    const S = fresh(), now = after(T(S).Fajr, -20);
    expect(voiceDecision(S, { prayer: "Isha" }, now)).toMatchObject({ ok: true, date: "2026-11-04", p: "Isha" });
    expect(voiceDecision(S, {}, now)).toMatchObject({ ok: true, date: "2026-11-04", p: "Isha" });
  });
  it("answers 'already logged' and never overwrites", () => {
    const S = fresh(), t = T(S), now = after(t.Asr, 10);
    store.setPrayer(S, KEY, "Asr", "congregation", after(t.Asr, 2));
    expect(voiceDecision(S, { prayer: "Asr" }, now)).toMatchObject({ ok: false, reason: "already", message: "ʿAsr is already logged." });
    expect(voiceDecision(S, {}, now)).toMatchObject({ ok: false, reason: "already" });
  });
  it("sisters get On time only", () => {
    const S = fresh(), now = after(T(S).Asr, 10);
    S.profile.gender = "f";
    expect(voiceDecision(S, { prayer: "Asr", congregation: true }, now)).toMatchObject({ ok: true, status: "ontime", message: "ʿAsr logged, on time." });
  });
  it("logs nothing on an excused day or before set-up", () => {
    const S = fresh(), now = after(T(S).Asr, 10);
    store.ensureDay(S, KEY).excused = true;
    expect(voiceDecision(S, { prayer: "Asr" }, now)).toMatchObject({ ok: false, reason: "excused" });
    expect(store.prayerStatus(S, KEY, "Asr")).toBe("excused"); // nothing written
    const N = fresh(); N.profile.onboarded = false;
    expect(voiceDecision(N, { prayer: "Asr" }, now)).toMatchObject({ ok: false, reason: "notSetUp" });
  });
  // Siri answers on a locked phone: an excused day's reply must read like another day's (privacy audit 24 Dec, C1)
  it("never says the day is excused: the same words as on a day with nothing open or already logged", () => {
    const S = fresh(), t = T(S), now = after(t.Asr, 10), nothing = `There’s nothing to log right now. Maghrib begins at ${fmt12(t.Maghrib)}.`;
    store.setPrayer(S, KEY, "Fajr", "ontime", after(t.Fajr, 5)); // logged before the day was marked excused
    store.ensureDay(S, KEY).excused = true;
    const replies = [
      voiceDecision(S, { prayer: "Asr" }, now), voiceDecision(S, { prayer: "Asr", congregation: true }, now),
      voiceDecision(S, {}, now), voiceDecision(S, { congregation: true }, now),
    ];
    for (const r of replies) expect(r).toMatchObject({ ok: false, message: nothing });
    for (const r of [...replies, voiceDecision(S, { prayer: "Dhuhr" }, now), voiceDecision(S, { prayer: "Maghrib" }, now), voiceDecision(S, { prayer: "Fajr" }, now)])
      expect(r.message).not.toMatch(/excused|hay|nif/i);
    // a prayer whose time ended, one not begun, and one logged before: word for word what any other day says
    const O = fresh(); store.setPrayer(O, KEY, "Fajr", "ontime", after(t.Fajr, 5));
    for (const q of ["Dhuhr", "Maghrib", "Fajr"]) expect(voiceDecision(S, { prayer: q }, now).message).toBe(voiceDecision(O, { prayer: q }, now).message);
    // and the "nothing open" reply between sunrise and Zuhr is the same sentence
    expect(voiceDecision(O, {}, after(t.Sunrise, 30)).message).toMatch(/^There’s nothing to log right now\. /);
    // excused mode (no flag on the day yet) is treated the same
    const M = fresh(); M.excusedMode = { since: KEY };
    expect(voiceDecision(M, {}, now)).toMatchObject({ ok: false, reason: "excused", message: nothing });
  });
  it("names Friday's Zuhr Jumuʿah and logs it in congregation (as ZadVoice.swift and the app's one tap)", () => {
    const S = fresh(), fri = addDays(DAY, 1), now = after(T(S, fri).Dhuhr, 5);
    expect(voiceDecision(S, { prayer: "Dhuhr" }, now)).toMatchObject({ ok: true, status: "congregation", message: "Jumuʿah logged, in congregation." });
  });
});

describe("voiceTarget (zad://voice on Android opens this prayer's log sheet; it never logs)", () => {
  it("is the named prayer, last night's ʿIshāʾ before Fajr, or the open one", () => {
    const S = fresh(), t = T(S);
    expect(voiceTarget(S, "Fajr", after(t.Asr, 10))).toMatchObject({ p: "Fajr" });
    expect(voiceTarget(S, "Fajr", after(t.Asr, 10)).date.getDate()).toBe(5);
    expect(voiceTarget(S, "Isha", after(t.Fajr, -20)).date.getDate()).toBe(4);
    expect(voiceTarget(S, null, after(t.Asr, 10))).toMatchObject({ p: "Asr" });
    expect(voiceTarget(S, null, after(t.Sunrise, 30))).toBeNull(); // nothing open: Today
  });
});

describe("pending.js accepts the voice sources", () => {
  it("merges a Siri entry (src 'siri') like a widget tap", () => {
    const S = fresh(), t = T(S), at = +after(t.Asr, 3);
    const e = { id: "siri-1", date: KEY, prayer: "Asr", status: "ontime", at, src: "siri" };
    expect(validEntry(e)).toBe(true);
    expect(QUEUE_SOURCES).toContain("siri");
    expect(QUEUE_SOURCES).not.toContain("assistant"); // Android voice links never log
    const res = applyPendingLogs(S, [e], { now: after(t.Asr, 20) });
    expect(res.applied).toEqual(["siri-1"]);
    expect(store.prayerStatus(S, KEY, "Asr")).toBe("ontime");
  });
});

describe("snapshot labels for the native side", () => {
  it("carries Siri's replies and the 'Log a prayer' shortcut label", () => {
    expect(WIDGET_LABELS.voiceLogged).toBe("{p} logged, {t}.");
    expect(WIDGET_LABELS.voiceAlready).toBe("{p} is already logged.");
    expect(WIDGET_LABELS.voiceNotYet).toBe("{p} hasn’t begun yet. It begins at {t}.");
    expect(WIDGET_LABELS.voiceEnded).toBe("{p}’s time has ended. Open Zad to log it.");
    expect(WIDGET_LABELS.voiceNone).toBe("There’s nothing to log right now. {p} begins at {t}.");
    // no reply that names an excused day is sent to the phone at all
    expect(WIDGET_LABELS.voiceExcused).toBeUndefined();
    expect(JSON.stringify(WIDGET_LABELS)).not.toMatch(/excused day/i);
    expect(WIDGET_LABELS.logAny).toBe("Log a prayer");
    expect(WIDGET_LABELS.logTile).toBe("Log {p}");
    expect(buildSnapshot(fresh(), DAY).labels.voiceOnTime).toBe("on time");
  });
});

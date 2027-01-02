// Siri on Jumuʿah (owner, 1 Jan 2027; review A16): Friday's Zuhr, when it shows as Jumuʿah (strings.prayerName's rule:
// a Friday with settings.jumuah on), is logged in congregation, as the app's one tap (today.isJumuahRow) and
// ios/App/App/ZadVoice.swift do. Every other prayer keeps the usual rule (in congregation only when asked; sisters
// On time). Also: the "nothing open" reply names the next prayer for the day times.nextPrayer gives (nx.date).
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { addDays, fmt12 } from "../src/util.js";
import { voiceDecision } from "../src/voice.js";

// nextPrayer as it is, plus the `date` field the lead is adding (when a test sets one)
const hook = vi.hoisted(() => ({ date: null }));
vi.mock("../src/times.js", async importOriginal => {
  const real = await importOriginal();
  return { ...real, nextPrayer: (now, s) => { const r = real.nextPrayer(now, s); return hook.date ? { ...r, date: hook.date } : r; } };
});

const THU = new Date(2026, 10, 5), FRI = addDays(THU, 1); // Thu 5 and Fri 6 Nov 2026 (Chicago, the test TZ)
const FRI_KEY = "2026-11-06";
const fresh = ({ gender, jumuah } = {}) => {
  const S = store.defaultState(THU);
  S.createdKey = "2026-11-01";
  S.profile.onboarded = true;
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago" };
  if (gender) S.profile.gender = gender;
  if (jumuah !== undefined) S.settings.jumuah = jumuah;
  return S;
};
const at = (S, d, p, min) => new Date(+timesFor(d, S.settings)[p] + min * 60000);
const ASKS = [{ prayer: "Dhuhr" }, { prayer: "Dhuhr", congregation: true }, {}, { congregation: true }];

beforeEach(() => { hook.date = null; });

describe("voiceDecision on Jumuʿah", () => {
  it("logs Jumuʿah in congregation, named or as 'my prayer', whether or not 'in congregation' was said", () => {
    const S = fresh(), now = at(S, FRI, "Dhuhr", 5);
    for (const ask of ASKS)
      expect(voiceDecision(S, ask, now)).toMatchObject({ ok: true, date: FRI_KEY, p: "Dhuhr", status: "congregation", name: "Jumuʿah", message: "Jumuʿah logged, in congregation." });
    expect(store.prayerStatus(S, FRI_KEY, "Dhuhr")).toBeNull(); // pure: nothing written
  });
  it("a sister who turned Jumuʿah on: in congregation too; with it off (her default) Zuhr is On time", () => {
    const on = fresh({ gender: "f", jumuah: true }), now = at(on, FRI, "Dhuhr", 5);
    for (const ask of ASKS) expect(voiceDecision(on, ask, now)).toMatchObject({ ok: true, status: "congregation", message: "Jumuʿah logged, in congregation." });
    const off = fresh({ gender: "f", jumuah: false });
    for (const ask of ASKS) expect(voiceDecision(off, ask, now)).toMatchObject({ ok: true, status: "ontime", message: "Zuhr logged, on time." });
  });
  it("Jumuʿah switched off: Friday's Zuhr is Zuhr, with the usual rule", () => {
    const S = fresh({ jumuah: false }), now = at(S, FRI, "Dhuhr", 5);
    expect(voiceDecision(S, { prayer: "Dhuhr" }, now)).toMatchObject({ ok: true, status: "ontime", message: "Zuhr logged, on time." });
    expect(voiceDecision(S, { prayer: "Dhuhr", congregation: true }, now)).toMatchObject({ ok: true, status: "congregation", message: "Zuhr logged, in congregation." });
  });
  it("only Friday's Zuhr: Thursday's Zuhr and Friday's ʿAsr keep the usual rule", () => {
    const S = fresh();
    expect(voiceDecision(S, { prayer: "Dhuhr" }, at(S, THU, "Dhuhr", 5))).toMatchObject({ ok: true, status: "ontime", message: "Zuhr logged, on time." });
    expect(voiceDecision(S, {}, at(S, FRI, "Asr", 5))).toMatchObject({ ok: true, p: "Asr", status: "ontime", message: "ʿAsr logged, on time." });
  });
  it("a Jumuʿah already logged is never overwritten", () => {
    const S = fresh(), now = at(S, FRI, "Dhuhr", 20);
    store.setPrayer(S, FRI_KEY, "Dhuhr", "ontime", at(S, FRI, "Dhuhr", 5)); // "Prayed Zuhr instead"
    expect(voiceDecision(S, {}, now)).toMatchObject({ ok: false, reason: "already", message: "Jumuʿah is already logged." });
  });
});

describe("the 'nothing open' reply names the next prayer for its own day", () => {
  it("Friday between sunrise and Zuhr: Jumuʿah begins at …", () => {
    const S = fresh(), t = timesFor(FRI, S.settings);
    expect(voiceDecision(S, {}, at(S, FRI, "Sunrise", 30)).message).toBe(`There’s nothing to log right now. Jumuʿah begins at ${fmt12(t.Dhuhr)}.`);
  });
  it("uses nextPrayer's date when it gives one (nx.date), else today or tomorrow", () => {
    const S = fresh(), now = at(S, THU, "Sunrise", 30), zuhr = fmt12(timesFor(THU, S.settings).Dhuhr);
    expect(voiceDecision(S, {}, now).message).toBe(`There’s nothing to log right now. Zuhr begins at ${zuhr}.`);
    hook.date = FRI; // the day the prayer belongs to, as nextPrayer will say
    expect(voiceDecision(S, {}, now).message).toBe(`There’s nothing to log right now. Jumuʿah begins at ${zuhr}.`);
  });
});

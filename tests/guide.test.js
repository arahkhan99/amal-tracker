// Setup "Can you read Arabic?", the Home tour steps and the one-time tips' seen flags (src/guide.js).
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import * as F from "../src/features.js";
import * as G from "../src/guide.js";
import { GUIDE } from "../src/strings.js";

const NOW = new Date(2026, 10, 14, 15, 0);
const fresh = () => { const S = store.defaultState(NOW); S.profile.onboarded = true; return S; };
const ids = (S, env) => G.tourSteps(S, env).map(s => s.id);

describe("reading answer → tool prefs", () => {
  it("Yes turns transliteration and meaning off; A little and Not yet turn both on", () => {
    expect(G.readingPrefs("yes")).toEqual({ translit: false, translation: false });
    expect(G.readingPrefs("little")).toEqual({ translit: true, translation: true });
    expect(G.readingPrefs("notyet")).toEqual(G.readingPrefs("little"));
  });
  it("applyReading sets S.tools.prefs and keeps the other prefs", () => {
    const S = fresh();
    expect(G.applyReading(S, "notyet")).toBe(true);
    expect(S.settings.reading).toBe("notyet");
    expect(S.tools.prefs).toEqual({ translit: true, translation: true, size: 1, evWords: true });
    S.tools.prefs.size = 3;
    G.applyReading(S, "yes");
    expect(S.tools.prefs).toMatchObject({ translit: false, translation: false, size: 3, evWords: true });
  });
  it("rejects an unknown answer", () => {
    const S = fresh();
    expect(G.applyReading(S, "fluent")).toBe(false);
    expect(S.settings.reading).toBeUndefined();
  });
  it("readingOf reads the saved answer, or infers one for users who never answered", () => {
    const S = fresh();
    expect(G.readingOf(S)).toBe("yes");
    S.tools = { prefs: { translit: true, translation: false } };
    expect(G.readingOf(S)).toBe("little");
    G.applyReading(S, "notyet");
    expect(G.readingOf(S)).toBe("notyet");
  });
  it("the answer survives normalize (sync and reload)", () => {
    const S = fresh(); G.applyReading(S, "little");
    const back = store.normalize(JSON.parse(JSON.stringify(S)));
    expect(back.settings.reading).toBe("little");
    expect(back.tools.prefs.translit).toBe(true);
  });
  it("has copy for all three answers", () => {
    for (const k of G.READING) { expect(GUIDE.readOpts[k][0]).toBeTruthy(); expect(GUIDE.readShort[k]).toBeTruthy(); }
  });
});

describe("tour steps follow the features (7 Dec 2026: the arch, the row, the calendar, pills, tabs, Settings, finish)", () => {
  it("everything on: 7 steps in order", () => {
    const S = fresh();
    expect(ids(S)).toEqual(["now", "row", "cal", "pills", "tabs", "me", "finish"]);
    const st = G.tourSteps(S);
    expect(st.find(s => s.id === "pills").variant).toBe("both");
    expect(st.find(s => s.id === "tabs")).toMatchObject({ tabs: ["tools", "progress"], variant: "read+progress" });
    expect(st.find(s => s.id === "cal").target).toBe("cal");
  });
  it("Just prayers: no pills and no tabs step", () => {
    const S = fresh(); F.applyPreset(S, "prayers");
    expect(ids(S)).toEqual(["now", "row", "cal", "me", "finish"]);
    expect(G.tourSteps(S)[0].sunnah).toBe(false); // sunnah prayers are off
  });
  it("Good deeds and Make-ups: the pills step names only what is on (and drops out when both are off)", () => {
    const S = fresh(); F.setFeature(S, "makeups", false);
    expect(G.tourSteps(S).find(s => s.id === "pills").variant).toBe("deeds");
    F.setFeature(S, "makeups", true); F.setFeature(S, "deeds", false);
    expect(G.tourSteps(S).find(s => s.id === "pills").variant).toBe("makeups");
    expect(G.tourSteps(S, { mkPill: false }).map(s => s.id)).not.toContain("pills"); // nothing owed: no Make-ups pill on Today
    F.setFeature(S, "makeups", false);
    expect(ids(S)).not.toContain("pills");
  });
  it("Read and Progress: one step around both tabs, or one of them; Progress without Progress itself is Make-ups", () => {
    const S = fresh(); F.setFeature(S, "tools", false); F.setFeature(S, "week", false);
    expect(G.tourSteps(S).find(s => s.id === "tabs")).toMatchObject({ tabs: ["progress"], variant: "progress" });
    F.setFeature(S, "progress", false);
    expect(G.tourSteps(S).find(s => s.id === "tabs")).toMatchObject({ tabs: ["progress"], variant: "makeups" });
    F.setFeature(S, "makeups", false);
    expect(ids(S)).not.toContain("tabs");
    const R = fresh(); F.setFeature(R, "progress", false); F.setFeature(R, "makeups", false);
    expect(G.tourSteps(R).find(s => s.id === "tabs")).toMatchObject({ tabs: ["tools"], variant: "read" });
  });
  it("all tools hidden and no weekly readings: Read is gone from the tabs step", () => {
    const S = fresh(); for (const t of F.TOOLS) F.setToolHidden(S, t, true);
    expect(G.tourSteps(S).find(s => s.id === "tabs").tabs).toContain("tools"); // the weekly readings still live in Read
    F.setFeature(S, "week", false);
    expect(G.tourSteps(S).find(s => s.id === "tabs").tabs).toEqual(["progress"]);
  });
  it("the row step follows brother / sister / not set, and excused days", () => {
    const S = fresh();
    store.applyGender(S, "m", { todayKey: "2026-11-14" }, NOW);
    expect(G.tourSteps(S)[1]).toMatchObject({ id: "row", target: "row", variant: "brother", gender: "m", excused: false });
    store.applyGender(S, "f", { todayKey: "2026-11-14" }, NOW);
    expect(G.tourSteps(S)[1]).toMatchObject({ variant: "sister", gender: "f", excused: true });
    store.applyGender(S, null, { todayKey: "2026-11-14" }, NOW);
    expect(G.tourSteps(S)[1]).toMatchObject({ variant: "brother", gender: "", excused: true });
    S.settings.excusedDays = false;
    expect(G.tourSteps(S)[1].excused).toBe(false);
  });
  it("the arch step follows what the arch shows", () => {
    const S = fresh();
    expect(G.tourSteps(S)[0]).toMatchObject({ id: "now", target: "hero", variant: "pray", sunnah: true });
    expect(G.tourSteps(S, { chips: false })[0].sunnah).toBe(false);
    expect(G.tourSteps(S, { hero: "next" })[0]).toMatchObject({ variant: "next", sunnah: false });
    expect(G.tourSteps(S, { hero: "remember" })[0].variant).toBe("remember");
  });
  it("the Settings step mentions the provisions ring only when provisions are on", () => {
    const S = fresh();
    expect(G.tourSteps(S).find(s => s.id === "me").pv).toBe(false);
    S.settings.provisions = { on: true };
    expect(G.tourSteps(S).find(s => s.id === "me").pv).toBe(true);
  });
  it("always ends with the finish card: Log from anywhere on the phone app, You're all set on the web", () => {
    const S = fresh(); F.applyPreset(S, "prayers");
    expect(G.tourSteps(S).at(-1)).toMatchObject({ id: "finish", variant: "web" });
    expect(G.tourSteps(S, { native: true }).at(-1)).toMatchObject({ id: "finish", variant: "native" });
  });
});

describe("seen flags (S.settings.help)", () => {
  it("the tour is due only after setup queues it, and never again once ended", () => {
    const S = fresh();
    expect(G.tourDue(S)).toBe(false); // existing users don't get it unasked
    G.queueTour(S);
    expect(G.tourDue(S)).toBe(true);
    G.endTour(S);
    expect(G.tourDue(S)).toBe(false);
    expect(S.settings.help.tour).toBe("done");
  });
  it("not due before setup has finished", () => {
    const S = fresh(); S.profile.onboarded = false; G.queueTour(S);
    expect(G.tourDue(S)).toBe(false);
  });
  it("one-time tips show once each: Adhkār, Qurʾān, Hizb, and the first open of the calendar, Progress and Read", () => {
    const S = fresh();
    expect(G.TIP_TOOLS).toEqual(["adhkar", "quran", "hizb", "cal", "progress", "read"]);
    for (const t of G.TIP_TOOLS) expect(G.tipDue(S, t)).toBe(true);
    G.dismissTip(S, "cal");
    expect(G.tipDue(S, "cal")).toBe(false);
    expect(G.tipDue(S, "progress")).toBe(true);
    G.dismissTip(S, "progress");
    expect(G.tipDue(S, "progress")).toBe(false);
    expect(S.settings.help.tips).toMatchObject({ cal: true, progress: true });
    expect(G.tipDue(S, "durud")).toBe(false);
    G.dismissTip(S, "adhkar");
    expect(G.tipDue(S, "adhkar")).toBe(false);
    expect(G.tipDue(S, "quran")).toBe(true);
  });
  it("Replay queues the tour again and brings the tips back", () => {
    const S = fresh(); G.queueTour(S); G.endTour(S);
    for (const t of G.TIP_TOOLS) G.dismissTip(S, t);
    G.replayTour(S);
    expect(G.tourDue(S)).toBe(true);
    for (const t of G.TIP_TOOLS) expect(G.tipDue(S, t)).toBe(true);
  });
  it("Help & tour is New until opened", () => {
    const S = fresh();
    expect(G.helpIsNew(S)).toBe(true);
    G.markHelpOpened(S);
    expect(G.helpIsNew(S)).toBe(false);
  });
  it("flags live in settings, so they persist and travel with the cloud merge", () => {
    const S = fresh(); G.endTour(S); G.dismissTip(S, "hizb"); G.markHelpOpened(S);
    const back = store.normalize(JSON.parse(JSON.stringify(S)));
    expect(back.settings.help).toEqual({ tour: "done", tips: { hizb: true }, opened: true });
    const other = fresh(); other.updatedAt = 1; back.updatedAt = 2;
    expect(store.mergeStates(other, back).settings.help.tips.hizb).toBe(true);
  });
});

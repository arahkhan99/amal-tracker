// Jumuʿah is prayed in congregation (owner, 31 Dec 2026): on a Friday whose Zuhr shows as Jumuʿah (settings.jumuah on),
// one tap on the row or the Now card's Prayed button logs in congregation (then the next tap clears), a swipe to the
// right logs in congregation, and the options sheet puts congregation first with on time as "Prayed Zuhr instead".
// Every other prayer, and a sister's Friday without Jumuʿah, keep the usual cycle (on time → congregation → clear).
// Rules: src/today.js (isJumuahRow, tapNext, rowState, otherOptions). Drawing: src/views/home.js.
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as store from "../src/store.js";
import { timesFor } from "../src/times.js";
import { dkey } from "../src/util.js";
import * as today from "../src/today.js";

const FRI = new Date(2026, 10, 20, 12, 0); // Friday
const KEY = dkey(FRI);
const THU_KEY = dkey(new Date(2026, 10, 19));
const S = store.defaultState(new Date(2026, 9, 1));
const clock = { now: FRI };
const calls = { toast: [], sheet: [], commit: 0 };
vi.mock("../src/app.js", () => ({
  S, UI: { view: "home" }, A: {}, $: () => ({ classList: { contains: () => false } }), $$: () => [], NOW: () => clock.now, todayKey: () => dkey(clock.now),
  onRender() {}, onCommit() {}, commit() { calls.commit++; }, render() {}, go() {}, tick() {}, syncNav() {}, applyTheme() {}, resolvedTheme: () => "light",
  toast(m, o) { calls.toast.push([m, o]); }, touched() {}, revision: () => 1, avatarBtn: () => "",
  glossBtn: id => `<button class="info-btn" data-gl="${id}"></button>`, openSheet(h) { calls.sheet.push(h); }, closeSheet() {},
}));
vi.mock("../src/platform.js", () => ({ isNative: () => false, pageUrl: p => p }));
vi.mock("../src/cloud.js", () => ({ cloud: { available: false, user: null } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } }));
globalThis.addEventListener ||= () => {};
globalThis.document ||= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } };

const { A } = await import("../src/app.js");
const home = await import("../src/views/home.js");
const { TODAY, PRAYER_NAME } = await import("../src/strings.js");
const { _today } = home;

const at = (p, mins, d = FRI) => new Date(+timesFor(d, S.settings)[p] + mins * 60000);
function reset({ gender = "m", jumuah, hintSeen = true } = {}) {
  const fresh = store.defaultState(new Date(2026, 9, 1));
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, fresh);
  S.profile.onboarded = true;
  S.createdKey = "2026-10-01";
  S.settings.location = { lat: 41.88, lng: -87.63, label: "Chicago", source: "city" }; // the tests run in America/Chicago
  S.settings.method = "MoonsightingCommittee"; S.settings.asr = "hanafi"; S.settings.madhhab = "hanafi";
  store.applyGender(S, gender, { todayKey: KEY }, FRI);
  if (jumuah !== undefined) S.settings.jumuah = jumuah;
  store.setPrayer(S, "2026-11-16", "Fajr", "ontime", new Date(2026, 10, 16, 7)); // the first-run guide line is done
  S.settings.help = { tour: "done", tips: hintSeen ? { tapAgain: true } : {} };
  calls.toast.length = 0; calls.sheet.length = 0; calls.commit = 0;
  clock.now = at("Dhuhr", 30);
}
const status = (p, key = KEY) => store.prayerStatus(S, key, p);
const lastToast = () => calls.toast.at(-1);
const html = (p, key = KEY) => {
  const m = _today.model(clock.now), i = m.rows.findIndex(r => r.p === p && r.key === key);
  return _today.rowHTML(m.states[i], clock.now, m.focus);
};
const hero = () => { const m = _today.model(clock.now); return _today.heroHTML(m.hero, m.focus, clock.now); };
// the Now card once its prayer is logged (Today moves the card on to the next prayer, so draw it as it was)
const heroAs = st => { const m = _today.model(clock.now); return _today.heroHTML({ ...m.hero, status: st }, m.focus, clock.now); };
const order = (h, a, b) => h.indexOf(a) >= 0 && h.indexOf(b) >= 0 && h.indexOf(a) < h.indexOf(b);

describe("tapNext: Jumuʿah's own cycle", () => {
  it("not logged → in congregation → cleared; Prayed Zuhr instead clears too; the rest open the sheet", () => {
    expect(today.tapNext(null, { jumuah: true })).toBe("congregation");
    expect(today.tapNext("congregation", { jumuah: true })).toBe(null);
    expect(today.tapNext("ontime", { jumuah: true })).toBe(null);
    for (const s of ["madeup", "missed", "excused"]) expect(today.tapNext(s, { jumuah: true })).toBe("sheet");
  });
  it("a normal prayer keeps on time → congregation → clear", () => {
    expect(today.tapNext(null)).toBe("ontime");
    expect(today.tapNext("ontime")).toBe("congregation");
    expect(today.tapNext("congregation")).toBe(null);
  });
});

describe("rowState on a Friday with Jumuʿah, and on other days", () => {
  beforeEach(() => reset());
  it("Friday's Zuhr (shown as Jumuʿah): a tap logs congregation", () => {
    expect(home.pName("Dhuhr", KEY)).toBe(PRAYER_NAME.Jumuah);
    expect(today.isJumuahRow(S, KEY, "Dhuhr")).toBe(true);
    expect(today.rowState(S, { p: "Dhuhr", key: KEY }, clock.now)).toMatchObject({ tap: "congregation", jumuah: true });
  });
  it("the other prayers that Friday, and Thursday's Zuhr, keep on time first", () => {
    clock.now = at("Asr", 30);
    expect(today.rowState(S, { p: "Asr", key: KEY }, clock.now)).toMatchObject({ tap: "ontime", jumuah: false });
    clock.now = at("Dhuhr", 30, new Date(2026, 10, 19, 12));
    expect(today.isJumuahRow(S, THU_KEY, "Dhuhr")).toBe(false);
    expect(today.rowState(S, { p: "Dhuhr", key: THU_KEY }, clock.now)).toMatchObject({ tap: "ontime", jumuah: false });
  });
  it("with the Jumuʿah switch off, Friday's Zuhr is an ordinary Zuhr", () => {
    reset({ jumuah: false });
    expect(home.pName("Dhuhr", KEY)).toBe(PRAYER_NAME.Dhuhr);
    expect(today.rowState(S, { p: "Dhuhr", key: KEY }, clock.now)).toMatchObject({ tap: "ontime", jumuah: false });
  });
});

describe("one tap and the Prayed button on Jumuʿah", () => {
  beforeEach(() => reset({ hintSeen: false }));
  it("first tap logs in congregation (no on-time hint), the next clears", () => {
    const n = home.pName("Dhuhr", KEY);
    expect(html("Dhuhr")).toContain(`aria-label="${n}, not logged, current prayer. Tap to log it as prayed in congregation."`);
    A.rowTap("Dhuhr");
    expect(status("Dhuhr")).toBe("congregation");
    expect(lastToast()[0]).toBe(`${n}: In congregation`);
    expect(lastToast()[1].sub).toBeUndefined(); // "Tap the tick again for congregation" never shows for Jumuʿah
    expect(today.tapHintDue(S)).toBe(true); // and isn't used up: it still shows on the first on-time tap of another prayer
    expect(html("Dhuhr")).toContain(`${n}, prayed in congregation. Tap to clear it.`);
    A.rowTap("Dhuhr");
    expect(status("Dhuhr")).toBe(null);
    lastToast()[1].undo();
    expect(status("Dhuhr")).toBe("congregation");
  });
  it("the Now card's Prayed button is the same tap", () => {
    const n = home.pName("Dhuhr", KEY);
    expect(hero()).toContain(TODAY.prayedAriaJumuah(n));
    expect(heroAs("congregation")).toContain(`${n}, prayed in congregation. Tap to clear it.`);
    A.heroPray("Dhuhr", KEY);
    expect(status("Dhuhr")).toBe("congregation");
  });
  it("Prayed Zuhr instead (from the sheet) shows as such, and a tap clears it", () => {
    const n = home.pName("Dhuhr", KEY), card = heroAs("ontime");
    expect(card).toContain(TODAY.jumuahZuhr.short);
    expect(card).toContain(`${n}, prayed Zuhr instead. Tap to clear it.`);
    A.logTap("Dhuhr", "ontime", KEY);
    expect(status("Dhuhr")).toBe("ontime");
    expect(html("Dhuhr")).toContain(`${n}, prayed Zuhr instead. Tap to clear it.`);
    A.rowTap("Dhuhr");
    expect(status("Dhuhr")).toBe(null);
  });
  it("a normal prayer still logs on time first, with the one-time hint", () => {
    clock.now = at("Asr", 30);
    A.rowTap("Asr");
    expect(status("Asr")).toBe("ontime");
    expect(lastToast()[1].sub).toBe(TODAY.tapHintToast);
  });
});

describe("swipe right on Jumuʿah", () => {
  beforeEach(() => reset());
  it("logs in congregation, however far it went", () => {
    expect(A.rowSwipe("Dhuhr", KEY, "ontime")).toBe(true);
    expect(status("Dhuhr")).toBe("congregation");
    expect(lastToast()[0]).toBe(`${home.pName("Dhuhr", KEY)}: In congregation`);
    expect(A.rowSwipe("Dhuhr", KEY, "congregation")).toBe(false); // already so: nothing to do
    expect(lastToast()[0]).toMatch(/already logged in congregation/);
  });
  it("over Prayed Zuhr instead, it logs in congregation", () => {
    store.setPrayer(S, KEY, "Dhuhr", "ontime", clock.now);
    expect(A.rowSwipe("Dhuhr", KEY, "ontime")).toBe(true);
    expect(status("Dhuhr")).toBe("congregation");
  });
  it("another prayer that Friday keeps on time for the short swipe", () => {
    clock.now = at("Asr", 30);
    expect(A.rowSwipe("Asr", KEY, "ontime")).toBe(true);
    expect(status("Asr")).toBe("ontime");
  });
});

describe("the options sheets on Jumuʿah", () => {
  beforeEach(() => reset());
  it("long press / ⋯: congregation first, on time reads Prayed Zuhr instead", () => {
    A.rowMore("Dhuhr", KEY);
    const h = calls.sheet.at(-1);
    expect(order(h, 'data-f="opt-congregation"', 'data-f="opt-ontime"')).toBe(true);
    expect(h).toContain(TODAY.jumuahZuhr.label);
    expect(h).toContain(TODAY.jumuahZuhr.sub);
    expect(h).not.toContain(TODAY.prayedAs.ontime);
    expect(today.otherOptions(S, KEY, "Dhuhr", clock.now, { all: true })[0]).toBe("congregation");
  });
  it("the prayer's own sheet too; choosing Zuhr instead says so", () => {
    A.prayerSheet("Dhuhr", KEY);
    const h = calls.sheet.at(-1);
    expect(order(h, "A.setPrayer('Dhuhr','congregation'", "A.setPrayer('Dhuhr','ontime'")).toBe(true);
    expect(h).toContain(TODAY.jumuahZuhr.label);
    A.setPrayer("Dhuhr", "ontime", KEY);
    expect(lastToast()[0]).toBe(`${home.pName("Dhuhr", KEY)}: ${TODAY.jumuahZuhr.short}`);
  });
  it("another prayer's sheet is unchanged", () => {
    clock.now = at("Asr", 30);
    A.rowMore("Asr", KEY);
    const h = calls.sheet.at(-1);
    expect(order(h, 'data-f="opt-congregation"', 'data-f="opt-ontime"')).toBe(true); // a brother's order, as before
    expect(h).toContain(TODAY.prayedAs.ontime);
    expect(h).not.toContain(TODAY.jumuahZuhr.label);
  });
});

describe("sisters", () => {
  it("without Jumuʿah (the default): Friday's Zuhr is Zuhr, on time first, as every day", () => {
    reset({ gender: "f" });
    expect(home.pName("Dhuhr", KEY)).toBe(PRAYER_NAME.Dhuhr);
    expect(today.rowState(S, { p: "Dhuhr", key: KEY }, clock.now)).toMatchObject({ tap: "ontime", jumuah: false });
    A.rowTap("Dhuhr");
    expect(status("Dhuhr")).toBe("ontime");
    expect(A.rowSwipe("Dhuhr", KEY, "congregation")).toBe(true); // as before (row-swipe.js offers her on time only)
    A.rowMore("Dhuhr", KEY);
    const h = calls.sheet.at(-1);
    expect(order(h, 'data-f="opt-ontime"', 'data-f="opt-congregation"')).toBe(true);
    expect(h).not.toContain(TODAY.jumuahZuhr.label);
  });
  it("with Jumuʿah turned on: the same as a brother's Jumuʿah", () => {
    reset({ gender: "f", jumuah: true });
    expect(home.pName("Dhuhr", KEY)).toBe(PRAYER_NAME.Jumuah);
    A.rowTap("Dhuhr");
    expect(status("Dhuhr")).toBe("congregation");
    expect(today.otherOptions(S, KEY, "Dhuhr", clock.now, { all: true })[0]).toBe("congregation");
    A.rowMore("Dhuhr", KEY);
    expect(order(calls.sheet.at(-1), 'data-f="opt-congregation"', 'data-f="opt-ontime"')).toBe(true);
  });
});

// The store's age range (src/age.js): the pure decision (signal → behaviour), the per-phone record, when to ask,
// and that nothing leaves the phone / nothing changes on the web.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  AGE_KEY, AGE_TIMING, bucket, ageDecision, readAge, clearAge, gateOf, uploadsBlocked, ageDue, nextRecord, checkAge,
} from "../src/age.js";

function mem(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k),
    get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, _m: m,
  };
}
const play = (o = {}) => ({ platform: "android", applies: true, access: "SHARED", lower: null, upper: null, source: null, change: null, ...o });
const apple = (o = {}) => ({ platform: "ios", status: "sharing", lower: null, upper: null, ...o });

describe("bucket: an age band → the range", () => {
  it("places Play's default bands and Apple's ranges (gates 13, 16, 18)", () => {
    expect(bucket(0, 12)).toBe("under13");
    expect(bucket(null, 12)).toBe("under13"); // Apple: no lower bound
    expect(bucket(13, 15)).toBe("13-17");
    expect(bucket(16, 17)).toBe("13-17");
    expect(bucket(18, null)).toBe("18+");
    expect(bucket(18, 18)).toBe("18+");
  });
  it("a band it can't place is unknown", () => {
    expect(bucket(null, null)).toBe("unknown");
    expect(bucket(10, 15)).toBe("unknown"); // a custom band across 13
    expect(bucket(16, 20)).toBe("unknown"); // across 18
    expect(bucket(13, null)).toBe("unknown"); // 13 and over: could be an adult
    expect(bucket("0", "12")).toBe("unknown"); // not numbers
  });
});

describe("ageDecision: the store's answer → what Zad does", () => {
  it("Play, 18+ or unknown: nothing changes", () => {
    expect(ageDecision(play({ lower: 18, upper: null, source: "TIER_D" }))).toMatchObject({ range: "18+", gate: "none", failed: false });
    expect(ageDecision(play({ applies: false, access: undefined }))).toMatchObject({ range: "unknown", gate: "none", failed: false });
    expect(ageDecision(play({ access: "NOT_SHARED" }))).toMatchObject({ range: "unknown", gate: "none" });
    expect(ageDecision(play({ access: "VERIFICATION_REQUIRED" }))).toMatchObject({ range: "unknown", gate: "none" });
  });
  it("Play, 13-17: works as usual unless a parent's approval is pending or declined", () => {
    expect(ageDecision(play({ lower: 13, upper: 15, source: "TIER_B" }))).toMatchObject({ range: "13-17", approval: null, gate: "none" });
    expect(ageDecision(play({ lower: 16, upper: 17, change: "APPROVED" }))).toMatchObject({ range: "13-17", approval: null, gate: "none" });
    expect(ageDecision(play({ lower: 13, upper: 15, change: "PENDING" }))).toMatchObject({ range: "13-17", approval: "pending", gate: "parent" });
    expect(ageDecision(play({ lower: 16, upper: 17, change: "DECLINED" }))).toMatchObject({ range: "13-17", approval: "declined", gate: "parent" });
  });
  it("Play, under 13: the child screen, whatever the approval says", () => {
    expect(ageDecision(play({ lower: 0, upper: 12, source: "TIER_B" }))).toMatchObject({ range: "under13", gate: "child", approval: null });
    expect(ageDecision(play({ lower: 0, upper: 12, change: "APPROVED" }))).toMatchObject({ gate: "child" });
    expect(ageDecision(play({ lower: 0, upper: 12, change: "PENDING" }))).toMatchObject({ gate: "child", approval: null });
  });
  it("an adult's change status never gates", () => {
    expect(ageDecision(play({ lower: 18, upper: null, change: "DECLINED" }))).toMatchObject({ range: "18+", approval: null, gate: "none" });
  });
  it("Apple: a shared range places it; declined / ineligible / unavailable change nothing", () => {
    expect(ageDecision(apple({ lower: null, upper: 12 }))).toMatchObject({ range: "under13", gate: "child" });
    expect(ageDecision(apple({ lower: 13, upper: 15 }))).toMatchObject({ range: "13-17", gate: "none" });
    expect(ageDecision(apple({ lower: 18, upper: null }))).toMatchObject({ range: "18+", gate: "none" });
    for (const status of ["declined", "ineligible", "unavailable"]) {
      expect(ageDecision(apple({ status, lower: 0, upper: 12 }))).toMatchObject({ range: "unknown", gate: "none", failed: false });
    }
  });
  it("errors and junk: unknown, marked failed (retry when it may pass)", () => {
    expect(ageDecision({ platform: "android", error: -3, retry: true })).toMatchObject({ range: "unknown", gate: "none", failed: true, retry: true });
    expect(ageDecision({ platform: "android", error: -9, retry: false })).toMatchObject({ failed: true, retry: false });
    expect(ageDecision({ platform: "ios", error: "notAvailable" })).toMatchObject({ failed: true, retry: true });
    expect(ageDecision(null)).toMatchObject({ range: "unknown", failed: true });
    expect(ageDecision("x")).toMatchObject({ range: "unknown", failed: true });
    expect(ageDecision({ platform: "web" })).toMatchObject({ range: "unknown", gate: "none", failed: false });
  });
});

describe("the record on this phone", () => {
  it("keeps only the range, an approval state and the time", async () => {
    const st = mem();
    const plugin = { get: async () => play({ lower: 13, upper: 15, source: "TIER_B", change: "PENDING" }) };
    await checkAge({ plugin, storage: st, now: () => 1000 });
    expect(JSON.parse(st.getItem(AGE_KEY))).toEqual({ range: "13-17", at: 1000, approval: "pending" });
    expect([...st._m.keys()]).toEqual([AGE_KEY]); // nothing else written
    expect(readAge(st)).toEqual({ range: "13-17", approval: "pending", at: 1000, retry: false });
  });
  it("reads junk as no record, and clears", () => {
    expect(readAge(mem({ [AGE_KEY]: "{" }))).toBe(null);
    expect(readAge(mem({ [AGE_KEY]: JSON.stringify({ range: "12", at: 5 }) }))).toBe(null);
    expect(readAge(mem({ [AGE_KEY]: JSON.stringify({ range: "18+" }) }))).toBe(null);
    expect(readAge(mem({ [AGE_KEY]: JSON.stringify({ range: "13-17", at: 5, approval: "x" }) }))).toMatchObject({ approval: null });
    const st = mem({ [AGE_KEY]: JSON.stringify({ range: "under13", at: 5 }) });
    expect(uploadsBlocked(st)).toBe(true);
    clearAge(st);
    expect(readAge(st)).toBe(null);
    expect(uploadsBlocked(st)).toBe(false);
    expect(readAge(null)).toBe(null);
    expect(uploadsBlocked({ getItem() { throw new Error("blocked"); } })).toBe(false);
  });
  it("gateOf and uploadsBlocked follow the range", () => {
    expect(gateOf(null)).toBe("none");
    expect(gateOf({ range: "under13" })).toBe("child");
    expect(gateOf({ range: "13-17", approval: "declined" })).toBe("parent");
    expect(gateOf({ range: "13-17", approval: null })).toBe("none");
    expect(gateOf({ range: "18+", approval: "pending" })).toBe("none");
    expect(uploadsBlocked(mem({ [AGE_KEY]: JSON.stringify({ range: "13-17", approval: "pending", at: 5 }) }))).toBe(false); // only under 13 stops uploads
  });
});

describe("when to ask", () => {
  const H = 3600e3;
  it("each time Zad opens or comes back to the front (the owner, 2 Jan 2027), at most once a minute", () => {
    expect(AGE_TIMING.every).toBe(60e3);
    expect(ageDue(null, 0)).toBe(true);
    expect(ageDue({ range: "18+", at: 1000 }, 1000 + 59e3)).toBe(false); // the guard: no ask loop
    expect(ageDue({ range: "18+", at: 1000 }, 1000 + 60e3)).toBe(true);
    expect(ageDue({ range: "unknown", at: 1000 }, 1000 + H)).toBe(true);
    expect(ageDue({ range: "18+", at: 5000 }, 1000)).toBe(true); // the clock went back
  });
  it("after an error that may pass: the same minute", () => {
    expect(ageDue({ range: "unknown", at: 0, retry: true }, 60e3 - 1)).toBe(false);
    expect(ageDue({ range: "unknown", at: 0, retry: true }, 60e3)).toBe(true);
  });
  it("each time Zad opens while a screen is up (at most once a minute)", () => {
    expect(ageDue({ range: "under13", at: 0 }, AGE_TIMING.gated - 1)).toBe(false);
    expect(ageDue({ range: "under13", at: 0 }, AGE_TIMING.gated)).toBe(true);
    expect(ageDue({ range: "13-17", approval: "pending", at: 0 }, AGE_TIMING.gated)).toBe(true);
  });
});

describe("nextRecord: only a range from the store changes what Zad knows", () => {
  const d = sig => ageDecision(sig);
  it("a fresh range replaces the record (a screen lifts when the store says so)", () => {
    expect(nextRecord({ range: "under13", at: 1 }, d(play({ lower: 13, upper: 15 })), 9)).toEqual({ range: "13-17", approval: null, at: 9, retry: false });
    expect(nextRecord({ range: "13-17", approval: "pending", at: 1 }, d(play({ lower: 13, upper: 15, change: "APPROVED" })), 9)).toMatchObject({ approval: null });
  });
  it("a failed ask keeps the screen, and asks sooner when it may pass", () => {
    expect(nextRecord({ range: "under13", at: 1 }, d({ platform: "android", error: -3, retry: true }), 9)).toEqual({ range: "under13", approval: null, at: 9, retry: true });
    expect(nextRecord({ range: "13-17", approval: "declined", at: 1 }, d({ platform: "android", error: -9, retry: false }), 9)).toEqual({ range: "13-17", approval: "declined", at: 9, retry: false });
    expect(nextRecord(null, d({ platform: "ios", error: "x" }), 9)).toEqual({ range: "unknown", approval: null, at: 9, retry: true });
  });
  it("an answer without a range keeps a screen that is up, but doesn't make one", () => {
    expect(nextRecord({ range: "under13", at: 1 }, d(play({ access: "NOT_SHARED" })), 9)).toMatchObject({ range: "under13" });
    expect(nextRecord({ range: "under13", at: 1 }, d(apple({ status: "declined" })), 9)).toMatchObject({ range: "under13" });
    expect(nextRecord({ range: "18+", at: 1 }, d(play({ applies: false })), 9)).toMatchObject({ range: "unknown", retry: false });
  });
});

describe("checkAge", () => {
  it("records the answer and says when the screen changes", async () => {
    const st = mem();
    let sig = play({ lower: 0, upper: 12 });
    const plugin = { get: vi.fn(async () => sig) };
    expect(await checkAge({ plugin, storage: st, now: () => 10 })).toMatchObject({ gate: "child", changed: true });
    expect(uploadsBlocked(st)).toBe(true);
    expect(await checkAge({ plugin, storage: st, now: () => 20 })).toMatchObject({ gate: "child", changed: false });
    sig = play({ lower: 13, upper: 15 });
    expect(await checkAge({ plugin, storage: st, now: () => 30 })).toMatchObject({ gate: "none", changed: true });
    expect(uploadsBlocked(st)).toBe(false);
    expect(plugin.get).toHaveBeenCalledTimes(3);
  });
  it("never throws: a missing plugin or a rejected call is a failed ask", async () => {
    const st = mem({ [AGE_KEY]: JSON.stringify({ range: "under13", at: 1 }) });
    const r = await checkAge({ plugin: { get: async () => { throw Object.assign(new Error("not implemented"), { code: "UNIMPLEMENTED" }); } }, storage: st, now: () => 5 });
    expect(r).toMatchObject({ gate: "child", changed: false });
    expect(readAge(st)).toMatchObject({ range: "under13", at: 5 });
    expect(await checkAge({ plugin: null, storage: mem(), now: () => 5 })).toMatchObject({ gate: "none" });
  });
  it("gives up after the timeout (an error that may pass)", async () => {
    vi.useFakeTimers();
    try {
      const st = mem();
      const p = checkAge({ plugin: { get: () => new Promise(() => {}) }, storage: st, now: () => 7, timeout: 50 });
      await vi.advanceTimersByTimeAsync(60);
      expect(await p).toMatchObject({ gate: "none", rec: { range: "unknown", retry: true, at: 7 } });
    } finally { vi.useRealTimers(); }
  });
});

describe("wiring", () => {
  const src = f => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  it("the record is this phone's own: never part of the state, a backup or a sync", () => {
    // age.js reads and writes only localStorage (AGE_KEY), never S; nothing in it fetches or uploads
    const age = src("src/age.js");
    expect(age).not.toMatch(/\bfetch\(|XMLHttpRequest|firebase|from "\.\/app\.js"|from "\.\/cloud\.js"/);
    expect(src("src/store.js")).not.toContain(AGE_KEY);
    expect(src("src/cloud.js")).not.toContain("readAge(");
  });
  it("under 13 pauses sync, refuses sign-in and feedback, and keeps crash reports and place names off", () => {
    const cloud = src("src/cloud.js");
    expect(cloud).toMatch(/const paused = \(\) => .*\|\| uploadsBlocked\(\)( \|\| [^;]*)?;/);
    expect(cloud).toMatch(/export async function signIn[\s\S]{0,300}if \(uploadsBlocked\(\)\) throw/);
    expect(cloud).toMatch(/export async function sendFeedback[\s\S]{0,200}if \(uploadsBlocked\(\)\) throw/);
    const main = src("src/main.js");
    expect(main).toMatch(/initCrash\(\{ enabled: crashSupported\(\) && crashChoice\(\) === true && !uploadsBlocked\(\)/);
    expect(main).toMatch(/function travelCheck\(\) \{[\s\S]{0,200}uploadsBlocked\(\)\) return;/);
    expect(main).toContain("initAgeGate();");
  });
  it("the screen runs only in the phone apps", () => {
    // (the dev server's screenshot hook aside: import.meta.env.DEV is false in every build)
    expect(src("src/views/age-gate.js")).toMatch(/export function initAgeGate\(\) \{\n  const dev = !!\(import\.meta\.env\?\.DEV && globalThis\.__zadAgeDev\);.*\n  if \(!isNative\(\) && !dev\) return;/);
  });
  it("Reset all data forgets the record (a zad- key, not kept), so the next open asks again", () => {
    // reset.js imports the app, so its rule is read from the source: every zad-/amal- key except KEEP goes
    const reset = src("src/reset.js");
    expect(reset).toContain("/^(zad-|amal-)/.test(k)");
    expect(AGE_KEY.startsWith("zad-")).toBe(true);
    expect(reset.match(/export const KEEP = \[[^\]]*\]/)[0]).not.toContain(AGE_KEY);
  });
  it("native plugins: registered on both platforms with the same name", () => {
    expect(src("android/app/src/main/java/com/zad/app/MainActivity.java")).toContain("registerPlugin(ZadAgePlugin.class);");
    expect(src("android/app/src/main/java/com/zad/app/ZadAgePlugin.java")).toContain('@CapacitorPlugin(name = "ZadAge")');
    const ios = src("ios/App/App/ZadBridgeViewController.swift");
    expect(ios).toContain("bridge?.registerPluginInstance(ZadAgePlugin())");
    expect(ios).toContain('public let jsName = "ZadAge"');
    expect(src("android/app/build.gradle")).toContain('implementation "com.google.android.play:age-signals:0.0.6"');
  });
});

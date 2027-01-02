// The under-13 screen offers to delete the cloud backup when signed in (the owner, 2 Jan 2027; views/age-gate.js):
// a button, a confirm step on the screen, then cloud.js deleteAccount. Nothing is deleted without both taps.
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ deleted: 0, fail: null, renderers: [] }));
const gateEl = { hidden: true, innerHTML: "", querySelector: () => null };
vi.mock("../src/app.js", () => ({ A: {}, $: sel => (sel === "#agegate" ? gateEl : null), onRender: fn => h.renderers.push(fn) }));
vi.mock("../src/cloud.js", () => ({
  cloud: { user: null },
  backgroundSync() {},
  deleteAccount: async () => { if (h.fail) throw h.fail; h.deleted++; (await import("../src/cloud.js")).cloud.user = null; },
}));
vi.mock("../src/crash.js", () => ({ setCrashReporting: async () => {}, crashSupported: () => false }));
vi.mock("../src/platform.js", () => ({ isNative: () => true }));
vi.mock("@capacitor/core", () => ({ registerPlugin: () => ({ get: async () => ({ platform: "android", applies: true, access: "SHARED", lower: 0, upper: 12 }) }) }));
const mem = {};
globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
globalThis.document ||= { addEventListener() {} };

const { gateHtml, initAgeGate } = await import("../src/views/age-gate.js");
const { A } = await import("../src/app.js");
const { cloud } = await import("../src/cloud.js");
const { AGE, SETTINGS } = await import("../src/strings.js");
const { AGE_KEY } = await import("../src/age.js");

const CHILD = { range: "under13", at: 1 }, PARENT = { range: "13-17", approval: "pending", at: 1 };
const esc = s => s.replaceAll("'", "&#39;");

describe("the under-13 screen: Delete my cloud backup", () => {
  it("only under 13 and signed in; never on the parent screen", () => {
    expect(gateHtml(CHILD)).not.toContain("A.ageDelete");
    expect(gateHtml(CHILD, { signedIn: true })).toContain(`onclick="A.ageDelete()">${AGE.deleteBackup}`);
    expect(gateHtml(PARENT, { signedIn: true })).not.toContain("A.ageDelete");
  });
  it("the confirm step: the question, Cancel and Delete; busy while deleting", () => {
    const c = gateHtml(CHILD, { signedIn: true, del: "confirm" });
    expect(c).toContain(esc(AGE.deleteConfirm));
    expect(c).toContain(`A.ageDelete('cancel')`);
    expect(c).toContain(`A.ageDelete('go')">${AGE.deleteGo}`);
    expect(gateHtml(CHILD, { signedIn: true, del: "busy" })).toContain(`disabled>${SETTINGS.deleting}`);
    expect(gateHtml(CHILD, { done: SETTINGS.deletedToast })).toContain(SETTINGS.deletedToast);
  });

  beforeEach(() => { h.deleted = 0; h.fail = null; mem[AGE_KEY] = JSON.stringify(CHILD); });
  it("on the phone: appears once signed in; two taps delete; Cancel deletes nothing", async () => {
    cloud.user = null;
    initAgeGate();
    expect(gateEl.hidden).toBe(false);
    expect(gateEl.innerHTML).not.toContain("A.ageDelete");
    cloud.user = { uid: "u1", email: "kid@example.com" };
    h.renderers.forEach(f => f()); // the sign-in became known (cloud.js render)
    expect(gateEl.innerHTML).toContain(AGE.deleteBackup);
    await A.ageDelete();
    expect(gateEl.innerHTML).toContain(esc(AGE.deleteConfirm));
    await A.ageDelete("cancel");
    expect(gateEl.innerHTML).not.toContain(esc(AGE.deleteConfirm));
    expect(h.deleted).toBe(0);
    await A.ageDelete();
    await A.ageDelete("go");
    expect(h.deleted).toBe(1);
    expect(gateEl.innerHTML).toContain(SETTINGS.deletedToast);
    expect(gateEl.innerHTML).not.toContain("A.ageDelete");
    expect(gateEl.innerHTML).toContain(AGE.childTitle); // the screen stays
  });
  it("a failed deletion says so and keeps the confirm step (Try again)", async () => {
    cloud.user = { uid: "u1" };
    h.fail = Object.assign(new Error("offline"), { step: "data" });
    await A.ageDelete();
    await A.ageDelete("go");
    expect(h.deleted).toBe(0);
    expect(gateEl.innerHTML).toContain(esc(SETTINGS.delDataFailed));
    expect(gateEl.innerHTML).toContain("A.ageDelete('go')");
  });
});

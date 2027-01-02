// The first-sync question sheet (views/sync-choice.js): the right buttons for each case, the numbers shown.
import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({ opened: [], picks: [], files: [], fail: false, toasts: [] }));
vi.mock("../src/app.js", () => ({ S: { profile: { name: "A" }, days: { "2027-01-01": { prayers: { Fajr: "ontime" } } } }, A: {}, openSheet: html => h.opened.push(html), closeSheet() {}, toast: m => h.toasts.push(m), render() {} }));
vi.mock("../src/cloud.js", () => ({ cloud: { choice: null }, answerChoice: async p => { h.picks.push(p); } }));
vi.mock("../src/platform.js", () => ({ keepFile: async (name, text, mime) => { if (h.fail) throw new Error("disk"); h.files.push({ name, text, mime }); return "documents"; } }));

const { syncChoiceHtml } = await import("../src/views/sync-choice.js");
const { A } = await import("../src/app.js");
const { cloud } = await import("../src/cloud.js");
const { SYNC_CHOICE } = await import("../src/strings.js");
const { whereLine } = await import("../src/views/sync-choice.js");
const mem = {};
globalThis.localStorage ||= { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
const { nudgeInfo } = await import("../src/backup-nudge.js");

describe("the first-sync question", () => {
  it("both have make-ups: the two numbers, Use the backup and Keep this phone's", () => {
    const html = syncChoiceHtml({ uid: "u1", kind: "first", here: 0, backup: 1200, hasBackup: true });
    expect(html).toContain("Your backup has 1,200 make-ups left; this phone has 0.");
    expect(html).toContain(`A.syncPick('remote')">${SYNC_CHOICE.useBackup}`);
    expect(html).toContain(`A.syncPick('local')">Keep this phone&#39;s`);
  });
  it("another account's data: Start fresh only when this account has a backup; Add and Cancel always", () => {
    const withBackup = syncChoiceHtml({ uid: "u2", kind: "switch", hasBackup: true });
    expect(withBackup).toContain("A.syncPick('fresh')");
    expect(withBackup).toContain("A.syncPick('add')");
    expect(withBackup).toContain("A.syncPick('cancel')");
    const none = syncChoiceHtml({ uid: "u2", kind: "switch", hasBackup: false });
    expect(none).not.toContain("A.syncPick('fresh')");
    expect(none).toContain("A.syncPick('add')");
  });
  it("opens from A.syncChoice and answers through cloud.answerChoice", async () => {
    cloud.choice = { uid: "u1", kind: "first", here: 3, backup: 9, hasBackup: true };
    A.syncChoice();
    expect(h.opened.at(-1)).toContain("this phone has 3");
    await A.syncPick("local");
    expect(h.picks).toEqual(["local"]);
  });

  it("Start fresh saves this phone's data to a dated backup file first, says where, then replaces it", async () => {
    h.opened.length = 0; h.picks.length = 0; h.files.length = 0;
    cloud.choice = { uid: "u2", kind: "switch", hasBackup: true };
    expect(syncChoiceHtml()).toContain("after saving a copy to a file");
    await A.syncPick("fresh");
    expect(h.files.length).toBe(1);
    expect(h.files[0].name).toMatch(/^zad-backup-\d{4}-\d\d-\d\d-\d{4}\.json$/);
    expect(JSON.parse(h.files[0].text).days["2027-01-01"].prayers.Fajr).toBe("ontime");
    expect(h.files[0].mime).toBe("application/json");
    expect(h.opened.at(-1)).toContain(SYNC_CHOICE.savedTitle);
    expect(h.opened.at(-1)).toContain(`Documents › ${h.files[0].name}`);
    expect(h.picks).toEqual(["fresh"]);
    expect(nudgeInfo().lastBackup > 0).toBe(true); // a file backup, as Back up to a file
  });
  it("the copy can't be saved: nothing is replaced, the question comes back with the error", async () => {
    h.opened.length = 0; h.picks.length = 0; h.fail = true;
    cloud.choice = { uid: "u2", kind: "switch", hasBackup: true };
    await A.syncPick("fresh");
    expect(h.picks).toEqual([]);
    expect(h.opened.at(-1)).toContain(SYNC_CHOICE.saveFailed.replaceAll("'", "&#39;"));
    expect(h.opened.at(-1)).toContain("A.syncPick('fresh')");
    h.fail = false;
    // Add this phone's data replaces nothing: no file
    h.files.length = 0;
    await A.syncPick("add");
    expect(h.files).toEqual([]);
    expect(h.picks).toEqual(["add"]);
  });
  it("where the copy is, in each platform's words", () => {
    const n = "zad-backup-2027-01-02-1432.json";
    expect(whereLine("documents", n, "android")).toBe(`This phone's old data is in Documents › ${n}`);
    expect(whereLine("documents", n, "ios")).toBe(`This phone's old data is in Files › On My iPhone › Zad › ${n}`);
    expect(whereLine("external", n, "android")).toContain("Android › data › com.zad.app › files");
    expect(whereLine("data", n, "android")).toContain("Zad's storage");
    expect(whereLine("download", n, "web")).toContain("downloads");
  });
});

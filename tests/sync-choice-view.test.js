// The first-sync question sheet (views/sync-choice.js): the right buttons for each case, the numbers shown.
import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({ opened: [], picks: [] }));
vi.mock("../src/app.js", () => ({ A: {}, openSheet: html => h.opened.push(html), closeSheet() {}, toast() {}, render() {} }));
vi.mock("../src/cloud.js", () => ({ cloud: { choice: null }, answerChoice: async p => { h.picks.push(p); } }));

const { syncChoiceHtml } = await import("../src/views/sync-choice.js");
const { A } = await import("../src/app.js");
const { cloud } = await import("../src/cloud.js");
const { SYNC_CHOICE } = await import("../src/strings.js");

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
});

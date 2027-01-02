// Report a problem: the screen it was on, the optional screenshot (limits, the document's size, the retry without
// it while the deployed rules refuse the field) and the signed-out share-sheet path (src/feedback.js).
import { describe, it, expect, vi } from "vitest";
import { buildPayload, buildMailto, mailBody, screenItem, fitSize, shotBytes, shrinkShot, validShot, SHOT, SHOT_PREFIX, LIMITS,
  docBytes, DOC_MAX, sendWithFallback, signedOutRoute, sendSignedOut, ITEM_ID } from "../src/feedback.js";

/** A fake JPEG data URL of `bytes` bytes (base64 of that many bytes). */
const jpeg = bytes => SHOT_PREFIX + "A".repeat(Math.ceil(bytes / 3) * 4);
/** A fake encoder: the JPEG's size grows with the pixels and the quality (about a photo's 1.6 bits per pixel at 0.82). */
const encoder = (bpp = 1.6) => vi.fn(async (w, h, q) => jpeg(Math.round(((w * h * bpp) / 8) * (q / 0.82))));

describe("screenItem (the screen Report a problem is about)", () => {
  it("names the tab and the screen inside it", () => {
    expect(screenItem({ view: "tools", tool: "quran" })).toMatchObject({ id: "screen:tools.quran", kind: "screen", title: "Read → Qurʾān" });
    expect(screenItem({ view: "tools", tool: "hub" })).toMatchObject({ id: "screen:tools", title: "Read" });
    expect(screenItem({ view: "progress", chapter: "goals" })).toMatchObject({ id: "screen:progress.goals", title: "Progress → Goals" });
    expect(screenItem({ view: "calendar" })).toMatchObject({ id: "screen:home.calendar", title: "Today → Calendar" });
    expect(screenItem({ view: "home" })).toMatchObject({ id: "screen:home", title: "Today" });
    expect(screenItem({ view: "qada" })).toMatchObject({ id: "screen:qada", title: "Make-ups" });
  });
  it("from Settings, the screen Settings was opened from", () => {
    expect(screenItem({ view: "settings", lastView: "tools", tool: "tasbih" })).toMatchObject({ id: "screen:tools.tasbih", title: "Read → Tasbīh" });
    expect(screenItem({ view: "settings", lastView: "settings" }).id).toBe("screen:home");
    expect(screenItem({}).id).toBe("screen:home");
    expect(screenItem({ view: "nope" }).id).toBe("screen:home");
  });
  it("is a valid item for the rules deployed today (itemId + itemTitle), so the report never fails for it", () => {
    for (const tool of ["adhkar", "tasbih", "afterSalah", "durud", "durudRead", "hizb", "hizbRead", "manzil", "quran", "picker"]) {
      const s = screenItem({ view: "tools", tool });
      expect(ITEM_ID.test(s.id) && s.id.length <= LIMITS.itemId).toBe(true);
    }
    const p = buildPayload({ type: "bug", message: "The page jumps", item: screenItem({ view: "tools", tool: "quran" }), includeDevice: false });
    expect(p).toEqual({ type: "bug", message: "The page jumps", itemId: "screen:tools.quran", itemTitle: "Read → Qurʾān" });
  });
  it("reads as a Screen line in an email", () => {
    const p = buildPayload({ type: "bug", message: "x", item: screenItem({ view: "tools", tool: "quran" }) });
    expect(mailBody(p)).toContain("Screen: Read → Qurʾān");
  });
});

describe("screenshot limits", () => {
  it("fitSize keeps the longest side at 1280 px and never enlarges", () => {
    expect(fitSize(4032, 3024)).toEqual({ w: 1280, h: 960 });
    expect(fitSize(1170, 2532)).toEqual({ w: 591, h: 1280 });
    expect(fitSize(800, 600)).toEqual({ w: 800, h: 600 });
    expect(fitSize(3, 20000)).toEqual({ w: 1, h: 1280 });
  });
  it("shotBytes counts the decoded bytes", () => {
    expect(shotBytes(SHOT_PREFIX + "AAAA")).toBe(3);
    expect(shotBytes(SHOT_PREFIX + "AAA=")).toBe(2);
    expect(shotBytes(SHOT_PREFIX + "AA==")).toBe(1);
  });
  it("a phone screenshot fits at the first try: longest side 1280, under 250 KB", async () => {
    const enc = encoder(0.9);
    const r = await shrinkShot(enc, 1170, 2532);
    expect(Math.max(r.w, r.h)).toBe(1280);
    expect(r.bytes).toBeLessThanOrEqual(SHOT.target);
    expect(enc).toHaveBeenCalledTimes(1);
    expect(validShot(r.url)).toBe(true);
  });
  it("a busy photo lowers the quality, then the size, until it is under 250 KB", async () => {
    const enc = encoder(4);
    const r = await shrinkShot(enc, 4032, 3024);
    expect(r.bytes).toBeLessThanOrEqual(SHOT.target);
    expect(Math.max(r.w, r.h)).toBeLessThanOrEqual(SHOT.side);
    expect(Math.max(r.w, r.h)).toBeGreaterThanOrEqual(SHOT.minSide);
    const qs = enc.mock.calls.map(c => c[2]);
    expect(qs.slice(0, SHOT.qualities.length)).toEqual(SHOT.qualities); // every quality first, at 1280
    expect(enc.mock.calls.some(c => Math.max(c[0], c[1]) < SHOT.side)).toBe(true); // then smaller
  });
  it("gives up (null) when nothing fits the cap, or the phone can't make a JPEG", async () => {
    expect(await shrinkShot(async () => jpeg(400 * 1024), 2000, 2000)).toBeNull();
    expect(await shrinkShot(async () => "data:image/png;base64,AAAA", 100, 100)).toBeNull();
    expect(await shrinkShot(async () => "", 100, 100)).toBeNull();
  });
  it("keeps the smallest try above the target when it still fits the cap", async () => {
    const r = await shrinkShot(async () => jpeg(255 * 1024), 2000, 2000);
    expect(r.bytes).toBe(shotBytes(jpeg(255 * 1024)));
    expect(r.url.length).toBeLessThanOrEqual(LIMITS.shot);
  });
  it("validShot: a JPEG data URL within LIMITS.shot, as the rules check it", () => {
    expect(validShot(jpeg(1000))).toBe(true);
    expect(validShot(SHOT_PREFIX + "A".repeat(LIMITS.shot - SHOT_PREFIX.length))).toBe(true);
    expect(validShot(SHOT_PREFIX + "A".repeat(LIMITS.shot - SHOT_PREFIX.length + 1))).toBe(false);
    for (const bad of ["data:image/png;base64,AAAA", "AAAA", SHOT_PREFIX, SHOT_PREFIX + "AA AA", SHOT_PREFIX + "<b>", 5, null, undefined]) expect(validShot(bad)).toBe(false);
  });
  it("the 250 KB target is inside the cap", () => {
    expect(jpeg(SHOT.target).length).toBeLessThanOrEqual(LIMITS.shot);
  });
});

describe("the feedback document with a screenshot", () => {
  const full = { type: "bug", message: "ب".repeat(LIMITS.message), item: { id: "screen:tools.quran", title: "ح".repeat(LIMITS.itemTitle) }, parts: [],
    email: "a".repeat(240) + "@example.com", includeDevice: true, appVersion: "9".repeat(20), platform: "android", device: "x".repeat(80) };
  it("carries a valid screenshot, and drops an oversized or malformed one", () => {
    expect(buildPayload({ ...full, screenshot: jpeg(1000) }).screenshot).toBe(jpeg(1000));
    expect(buildPayload({ ...full, screenshot: SHOT_PREFIX + "A".repeat(LIMITS.shot) }).screenshot).toBeUndefined();
    expect(buildPayload({ ...full, screenshot: "data:image/png;base64,AAAA" }).screenshot).toBeUndefined();
    expect(buildPayload({ ...full, screenshot: "" }).screenshot).toBeUndefined();
  });
  it("stays well under Firestore's 1 MB even with everything at its limit", () => {
    const p = buildPayload({ ...full, screenshot: SHOT_PREFIX + "A".repeat(LIMITS.shot - SHOT_PREFIX.length) });
    expect(p.screenshot.length).toBe(LIMITS.shot);
    expect(docBytes(p)).toBeLessThan(DOC_MAX * 0.4);
  });
  it("a mailto link never carries it", () => {
    const u = buildMailto({ ...full, message: "short", screenshot: jpeg(1000) });
    expect(u).not.toContain("base64");
    expect(u.length).toBeLessThanOrEqual(LIMITS.mailto);
  });
});

describe("sendWithFallback (rules deployed before the screenshot field)", () => {
  const data = { type: "bug", message: "x", screenshot: jpeg(100) };
  const denied = Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" });
  it("sends once when the rules accept it", async () => {
    const send = vi.fn(async () => ({ id: "n1" }));
    expect(await sendWithFallback(send, data)).toEqual({ shotDropped: false });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].screenshot).toBe(data.screenshot);
  });
  it("sends again without the screenshot when the rules refuse it, and says so", async () => {
    const send = vi.fn().mockRejectedValueOnce(denied).mockResolvedValueOnce({ id: "n2" });
    expect(await sendWithFallback(send, data)).toEqual({ shotDropped: true });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toEqual({ type: "bug", message: "x" });
  });
  it("does not retry without a screenshot, or for other errors", async () => {
    const send = vi.fn().mockRejectedValue(denied);
    await expect(sendWithFallback(send, { type: "bug", message: "x" })).rejects.toBe(denied);
    expect(send).toHaveBeenCalledTimes(1);
    const other = vi.fn().mockRejectedValue(new Error("not signed in"));
    await expect(sendWithFallback(other, data)).rejects.toThrow("not signed in");
    expect(other).toHaveBeenCalledTimes(1);
  });
  it("throws when the retry fails too", async () => {
    const send = vi.fn().mockRejectedValueOnce(denied).mockRejectedValueOnce(new Error("offline"));
    await expect(sendWithFallback(send, data)).rejects.toThrow("offline");
  });
});

describe("signed out: the share sheet, else the email app", () => {
  it("picks the route", () => {
    expect(signedOutRoute({ native: true, shot: true })).toBe("share");
    expect(signedOutRoute({ native: true, shot: false })).toBe("mail");
    expect(signedOutRoute({ native: false, shot: true, webShareFiles: true })).toBe("webshare");
    expect(signedOutRoute({ native: false, shot: true, webShareFiles: false })).toBe("mail-noshot");
    expect(signedOutRoute()).toBe("mail");
  });
  it("shares when it can", async () => {
    const share = vi.fn(async () => {}), mail = vi.fn();
    expect(await sendSignedOut("share", { share, mail })).toBe("share");
    expect(mail).not.toHaveBeenCalled();
  });
  it("a cancelled share keeps the sheet open (no email)", async () => {
    const mail = vi.fn();
    expect(await sendSignedOut("share", { share: async () => { throw new Error("Share canceled"); }, mail })).toBe("cancel");
    expect(await sendSignedOut("webshare", { share: async () => { throw Object.assign(new Error("x"), { name: "AbortError" }); }, mail })).toBe("cancel");
    expect(mail).not.toHaveBeenCalled();
  });
  it("a share that fails falls back to the email app (screenshot added by hand)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mail = vi.fn();
    expect(await sendSignedOut("share", { share: async () => { throw new Error("only file urls are supported"); }, mail })).toBe("mail-noshot");
    expect(mail).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
  it("without a screenshot it is the email app, as before", async () => {
    const share = vi.fn(), mail = vi.fn();
    expect(await sendSignedOut("mail", { share, mail })).toBe("mail");
    expect(await sendSignedOut("mail-noshot", { share, mail })).toBe("mail-noshot");
    expect(share).not.toHaveBeenCalled();
    expect(mail).toHaveBeenCalledTimes(2);
  });
});

// Apple-like polish (Dec 2026): the back stack and transitions (src/nav.js), the edge swipe, the prayer-row swipe
// (src/row-swipe.js) and Text size → Match phone (src/appearance.js). Pure parts only (src/gestures.js).
import { describe, it, expect } from "vitest";
import * as g from "../src/gestures.js";
import * as ap from "../src/appearance.js";
import { readFileSync } from "node:fs";

const ROOTS = ["home", "tools:hub", "progress", "community"];
const isRoot = l => ROOTS.includes(l);
const locs = r => r.stack.map(e => e.loc);
const st = (...l) => l.map(loc => ({ loc }));

describe("screens: push, pop, tab fade", () => {
  it("opening a page from a tab is a push; its back is a pop to the entry below", () => {
    let r = g.classify(st("home"), "home", "settings:main", { isRoot });
    expect(r.kind).toBe("push"); expect(locs(r)).toEqual(["home", "settings:main"]);
    r = g.classify(r.stack, "settings:main", "settings:appearance", { isRoot });
    expect(r.kind).toBe("push"); expect(locs(r)).toEqual(["home", "settings:main", "settings:appearance"]);
    r = g.classify(r.stack, "settings:appearance", "settings:main", { isRoot });
    expect(r.kind).toBe("pop"); expect(r.at).toBe(1); expect(locs(r)).toEqual(["home", "settings:main"]);
    r = g.classify(r.stack, "settings:main", "home", { isRoot, back: true });
    expect(r.kind).toBe("pop"); expect(locs(r)).toEqual(["home"]);
  });
  it("switching tabs cross-fades and starts a new stack", () => {
    const r = g.classify(st("home"), "home", "progress", { isRoot });
    expect(r.kind).toBe("fade"); expect(locs(r)).toEqual(["progress"]);
    // Android back from a tab to Today is a fade too, not a slide
    expect(g.classify(st("progress"), "progress", "home", { isRoot, back: true }).kind).toBe("fade");
  });
  it("a tab from a pushed page that isn't its own: fade; the tab's own page: pop", () => {
    expect(g.classify(st("home", "calendar"), "calendar", "tools:hub", { isRoot }).kind).toBe("fade");
    expect(g.classify(st("home", "calendar"), "calendar", "home", { isRoot }).kind).toBe("pop");
  });
  it("a Back to a page that wasn't recorded is still a pop (Qibla from a Settings page → Settings)", () => {
    const r = g.classify(st("home", "settings:times", "qibla"), "qibla", "settings:main", { isRoot, back: true });
    expect(r.kind).toBe("pop"); expect(r.at).toBe(-1); expect(locs(r)).toEqual(["home", "settings:main"]);
  });
  it("same place, or set-up, never animates", () => {
    expect(g.classify(st("home"), "home", "home", { isRoot }).kind).toBe("none");
    expect(g.classify(st("onboard"), "onboard", "home", { isRoot }).kind).toBe("none");
  });
});

describe("the edge swipe", () => {
  it("starts only at the very left edge", () => {
    expect(g.edgeStart(0)).toBe(true); expect(g.edgeStart(g.EDGE_PX)).toBe(true);
    expect(g.edgeStart(g.EDGE_PX + 1)).toBe(false); expect(g.edgeStart(-3)).toBe(false);
  });
  it("is a swipe only once it moves clearly to the right; a scroll or a left swipe is left alone", () => {
    expect(g.edgeIntent(3, 2)).toBe(null);
    expect(g.edgeIntent(14, 3)).toBe("drag");
    expect(g.edgeIntent(4, 20)).toBe("no");
    expect(g.edgeIntent(-15, 0)).toBe("no");
    expect(g.edgeIntent(12, 11)).toBe("no"); // diagonal: not clearly sideways
  });
  it("goes back past 40 % of the width or with a flick to the right, not when flung back", () => {
    expect(g.edgeRelease(170, 0, 390)).toBe(true);
    expect(g.edgeRelease(120, 0, 390)).toBe(false);
    expect(g.edgeRelease(60, 0.6, 390)).toBe(true);
    expect(g.edgeRelease(250, -0.5, 390)).toBe(false);
    expect(g.edgeRelease(10, 1, 390)).toBe(false); // a tiny flick
    expect(g.edgeRelease(200, 0, 0)).toBe(false);
  });
  it("the page underneath comes in from a third to the left", () => {
    expect(g.underX(0, 390)).toBeCloseTo(-117);
    expect(g.underX(1, 390)).toBeCloseTo(0);
    expect(g.edgeProgress(195, 390)).toBe(0.5);
    expect(g.edgeProgress(-20, 390)).toBe(0);
    expect(g.edgeProgress(900, 390)).toBe(1);
  });
});

describe("prayer-row swipe", () => {
  const w = 390, { t1, t2 } = g.rowThresholds(w);
  it("has two lines to the right and one to the left", () => {
    expect(t1).toBeGreaterThanOrEqual(56); expect(t1).toBeLessThanOrEqual(84);
    expect(t2).toBeGreaterThan(t1 + 60);
    expect(g.rowZone(t1 - 1, w)).toBe(null);
    expect(g.rowZone(t1, w)).toBe("ontime");
    expect(g.rowZone(t2, w)).toBe("congregation");
    expect(g.rowZone(-t1, w)).toBe("more");
    expect(g.rowZone(-(t1 - 1), w)).toBe(null);
  });
  it("sisters get on time only, however far the swipe goes", () => {
    expect(g.rowZone(t2 + 100, w, false)).toBe("ontime");
  });
  it("the row follows the finger, then resists", () => {
    expect(g.rowFollow(40, w)).toBe(40);
    expect(g.rowFollow(-40, w)).toBe(-40);
    const far = g.rowFollow(t2 + 200, w);
    expect(far).toBeLessThan(t2 + 200); expect(far).toBeGreaterThan(t2);
    expect(g.rowFollow(t1 + 200, w, false)).toBeLessThan(t1 + 100);
  });
  it("only a clearly sideways move is a swipe (scrolling is never taken for one)", () => {
    expect(g.rowIntent(5, 4)).toBe(null);
    expect(g.rowIntent(20, 5)).toBe("swipe");
    expect(g.rowIntent(-20, 5)).toBe("swipe");
    expect(g.rowIntent(12, 10)).toBe("no");
    expect(g.rowIntent(3, 30)).toBe("no");
  });
  it("does what a tap would: nothing before the prayer begins, the options for Made up / Missed / Excused", () => {
    expect(g.swipeAct({ tap: "none", status: null }, "ontime")).toBe("notYet");
    expect(g.swipeAct({ tap: "sheet", status: "missed" }, "ontime")).toBe("sheet");
    expect(g.swipeAct({ tap: "ontime", status: null }, "ontime")).toBe("log");
    expect(g.swipeAct({ tap: "congregation", status: "ontime" }, "congregation")).toBe("log");
    expect(g.swipeAct({ tap: "congregation", status: "ontime" }, "ontime")).toBe("same");
    expect(g.swipeAct({ tap: null, status: "congregation" }, "ontime")).toBe("log"); // a deliberate change down
    expect(g.swipeAct(null, "ontime")).toBe("notYet");
  });
});

describe("Text size: Match phone", () => {
  const root = () => { const props = {}; return { props, style: { setProperty: (k, v) => { props[k] = v; }, getPropertyValue: k => props[k] ?? "" } }; };
  it("maps the phone's font scale onto Zad's scale, within what the layout is designed for", () => {
    expect(ap.phoneScaleFrom(1)).toBe(1);
    expect(ap.phoneScaleFrom(1.15)).toBe(1.15);
    expect(ap.phoneScaleFrom(2)).toBe(ap.TEXT_SIZES.at(-1)); // Android 14's 200 % → Zad's largest
    expect(ap.phoneScaleFrom(0.5)).toBe(ap.PHONE_MIN);
    expect(ap.phoneScaleFrom("x")).toBe(1);
    expect(ap.phoneScaleFrom(0)).toBe(1);
    expect(ap.phoneScaleFrom(23 / 17)).toBe(1.32); // iPhone xxxLarge (23 pt body)
  });
  it("new users (and anyone who never chose) follow the phone; a chosen size overrides it", () => {
    ap.setPhoneScale(1.2);
    try {
      expect(ap.matchesPhone({ settings: {} })).toBe(true);
      expect(ap.textScale({ settings: {} })).toBe(1.2);
      expect(ap.textScale({ settings: { textSize: "phone" } })).toBe(1.2);
      expect(ap.matchesPhone({ settings: { textSize: 1 } })).toBe(false);
      expect(ap.textScale({ settings: { textSize: 1 } })).toBe(1); // an existing user's own size is kept
      const r = root();
      ap.applyScales({ settings: {} }, r);
      expect(r.props["--ui-scale"]).toBe("1.2");
      // the slider sits at the step nearest the phone's size while matching
      expect(ap.textSizeIndex({ settings: {} })).toBe(ap.TEXT_SIZES.indexOf(1.2));
    } finally { ap.setPhoneScale(1); }
  });
  it("Match phone off keeps the size it is now; moving the slider is choosing your own; on again follows", () => {
    ap.setPhoneScale(1.1);
    try {
      const S = { settings: {} };
      ap.setMatchPhone(S, false);
      expect(S.settings.textSize).toBe(ap.TEXT_SIZES.indexOf(1.1));
      expect(ap.matchesPhone(S)).toBe(false);
      ap.setMatchPhone(S, true);
      expect(ap.matchesPhone(S)).toBe(true);
      ap.setSize(S, "text", 4);
      expect(ap.matchesPhone(S)).toBe(false);
      expect(ap.textScale(S)).toBe(ap.TEXT_SIZES[4]);
    } finally { ap.setPhoneScale(1); }
  });
  it("nearestStep picks the closest step", () => {
    expect(ap.nearestStep(1)).toBe(1);
    expect(ap.nearestStep(0.85)).toBe(0);
    expect(ap.nearestStep(1.27)).toBe(4);
    expect(ap.nearestStep(1.14)).toBe(2);
  });
});

describe("Text size: the native ZadText plugin is wired on both platforms", () => {
  const read = f => readFileSync(f, "utf8");
  it("Android: registered in MainActivity, named ZadText, holds the WebView's text zoom at 100 %", () => {
    expect(read("android/app/src/main/java/com/zad/app/MainActivity.java")).toContain("registerPlugin(ZadTextPlugin.class)");
    const j = read("android/app/src/main/java/com/zad/app/ZadTextPlugin.java");
    expect(j).toContain('@CapacitorPlugin(name = "ZadText")');
    expect(j).toContain("setTextZoom(100)");
    expect(j).toContain("fontScale");
  });
  it("iPhone: registered by ZadBridgeViewController, jsName ZadText, from Dynamic Type", () => {
    const s = read("ios/App/App/ZadBridgeViewController.swift");
    expect(s).toContain("registerPluginInstance(ZadTextPlugin())");
    expect(s).toContain('jsName = "ZadText"');
    expect(s).toContain("preferredFont(forTextStyle: .body)");
  });
  it("the web app asks for that name", () => {
    expect(read("src/appearance.js")).toContain('registerPlugin("ZadText")');
  });
});

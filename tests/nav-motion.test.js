// Navigation Lab picks (31 Dec 2026): the floating capsule's highlight, tabs fading through, the sheets' spring and
// reduced motion as short fades. Pure parts (src/gestures.js) plus the CSS that carries them.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { spring, SPRING_BAR, SPRING_SHEET, barIndex, changeMotion, REDUCED_FADE } from "../src/gestures.js";

const css = f => readFileSync(`src/css/${f}`, "utf8");

describe("the tab bar's highlight", () => {
  const tabs = [{ id: "home" }, { id: "tools" }, { id: "progress" }];
  it("sits under the active tab, and nowhere when the view is no tab's", () => {
    expect(barIndex(tabs, "home")).toBe(0);
    expect(barIndex(tabs, "progress")).toBe(2);
    expect(barIndex([...tabs, { id: "community" }], "community")).toBe(3);
    expect(barIndex(tabs, "settings")).toBe(-1);
  });
});

describe("springs", () => {
  it("are written as CSS linear(): start at 0, end at 1, overshoot a little, settle in under a second", () => {
    for (const k of [SPRING_BAR, SPRING_SHEET]) {
      const s = spring(...k);
      expect(s.easing.startsWith("linear(0, ")).toBe(true);
      const pts = s.easing.slice(7, -1).split(", ").map(Number);
      expect(pts).toHaveLength(49);
      expect(pts.at(-1)).toBe(1);
      const peak = Math.max(...pts);
      expect(peak).toBeGreaterThan(1);
      expect(peak).toBeLessThan(1.12);
      expect(s.duration).toBeGreaterThan(250);
      expect(s.duration).toBeLessThan(1000);
    }
  });
  it("fall back to a cubic-bézier overshoot without linear()", () => {
    expect(spring(...SPRING_SHEET, false)).toEqual({ easing: "cubic-bezier(.34,1.36,.64,1)", duration: 480 });
  });
});

describe("changing screens", () => {
  it("tabs fade through: out in 90 ms, then in from 96 % over 210 ms", () => {
    const m = changeMotion("fade", false);
    expect(m.out.duration).toBe(90);
    expect(m.in).toMatchObject({ delay: 90, duration: 210, from: 0.96 });
    expect(m.total).toBe(300);
  });
  it("pages keep the iPhone push (nav.js plays it)", () => {
    expect(changeMotion("push", false)).toBeNull();
    expect(changeMotion("pop", false)).toBeNull();
  });
  it("reduced motion: every change is the same short linear fade", () => {
    for (const k of ["push", "pop", "fade"]) {
      const m = changeMotion(k, true);
      expect(m.out).toEqual({ duration: REDUCED_FADE, easing: "linear" });
      expect(m.in).toBeUndefined();
    }
    expect(REDUCED_FADE).toBe(150);
  });
});

describe("the CSS", () => {
  const polish = css("polish.css");
  it("floats the bar as a blurred capsule with a solid fallback, above the home indicator", () => {
    expect(polish).toMatch(/:root:root \.nav\{position:absolute;[^}]*bottom:calc\(var\(--nav-bottom\)/);
    expect(polish).toContain("--nav-bottom:max(14px,calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)) + 4px))");
    expect(polish).toMatch(/@supports not \(\(backdrop-filter:blur\(1px\)\) or \(-webkit-backdrop-filter:blur\(1px\)\)\)\{:root:root \.nav\{background:var\(--card\)\}\}/);
  });
  it("leaves room at the end of every page the bar floats over", () => {
    expect(polish).toContain(":root:root .phone[data-nav=on] :is(.zt-page,.zt-ch)::after{content:\"\";display:block;flex:none;height:var(--nav-room)}");
    expect(polish).toContain(":root:root .phone[data-nav=on] .screen > :is(#v-calendar,#v-community).view.on{padding-bottom:var(--nav-room)}");
  });
  it("sheets: spring card; reduced motion fades them instead of leaving them still", () => {
    expect(polish).toContain("animation:zsheet-in var(--sp-sheet-dur,520ms) var(--sp-sheet-ease,");
    expect(polish).toContain("transform:translateY(26px) scale(.92)");
    const rm = polish.slice(polish.indexOf("/* reduced motion: sheets fade"));
    expect(rm).toContain(":root:root .sheet{animation:z-fade .15s linear}");
    expect(rm).toContain(":root:root .scrim.out .sheet{transform:none!important;opacity:0;transition:opacity .15s linear}");
    expect(polish).not.toContain(":root:root .scrim.out{display:none}");
  });
});

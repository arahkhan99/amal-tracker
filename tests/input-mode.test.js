// Owner, 1 Jan 2027: "when I long press any button or press a button again, I see this blue kind of box": the WebView's
// tap highlight (off in CSS), focus rings after a tap (keyboards only: src/input-mode.js) and the WebView's long-press
// menu (never on buttons; in the apps nowhere but text fields).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { inputModeOf, blockCallout, initInputMode } from "../src/input-mode.js";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
/** A stand-in element: closest() matches when the selector list names one of its "kinds". */
const el = (...kinds) => ({ closest: sel => (sel.split(",").some(s => kinds.includes(s.trim())) ? {} : null) });

describe("touch or keyboard", () => {
  it("a press means touch; a plain key means keyboard; a shortcut changes nothing", () => {
    expect(inputModeOf({ type: "pointerdown", pointerType: "touch" })).toBe("touch");
    expect(inputModeOf({ type: "pointerdown", pointerType: "mouse" })).toBe("touch");
    expect(inputModeOf({ type: "keydown", key: "Tab" })).toBe("key");
    expect(inputModeOf({ type: "keydown", key: "c", ctrlKey: true })).toBeNull();
    expect(inputModeOf({ type: "scroll" })).toBeNull();
  });
  it("html[data-input] follows the last input, starting as touch", () => {
    const root = { dataset: {} }, on = {}, doc = { addEventListener(t, f) { on["doc:" + t] = f; } };
    const win = { addEventListener(t, f) { on[t] = f; } };
    initInputMode({ root, win, doc });
    expect(root.dataset.input).toBe("touch");
    on.keydown({ type: "keydown", key: "Tab" });
    expect(root.dataset.input).toBe("key");
    on.pointerdown({ type: "pointerdown", pointerType: "touch" });
    expect(root.dataset.input).toBe("touch");
  });
  it("focus rings are hidden only while the input is touch (keyboard focus stays visible)", () => {
    expect(css).toMatch(/html\[data-input=touch\] :focus-visible\{outline:none!important\}/);
    expect(readFileSync(new URL("../src/css/theme.css", import.meta.url), "utf8")).toMatch(/button:focus-visible,[^{]*\{outline:2px solid var\(--focus\)/);
  });
});

describe("no blue box, no callout", () => {
  it("the tap highlight is transparent everywhere", () => {
    expect(css).toMatch(/html,\*,\*::before,\*::after\{-webkit-tap-highlight-color:transparent\}/);
  });
  it("buttons, rows and links never start a selection or the callout; text fields keep theirs", () => {
    const rule = css.match(/button,a,label[^{]*\{([^}]*)\}/);
    expect(rule[1]).toContain("user-select:none");
    expect(rule[1]).toContain("-webkit-touch-callout:none");
    expect(css).toMatch(/input,textarea,\[contenteditable\][^{]*\{-webkit-user-select:text;user-select:text;-webkit-touch-callout:default\}/);
  });
  it("the WebView's long-press menu: never on a button; in the apps nowhere but a text field", () => {
    expect(blockCallout(el("button"), false)).toBe(true);
    expect(blockCallout(el("[onclick]"), false)).toBe(true);
    expect(blockCallout(el("p"), false)).toBe(false); // the web: plain text keeps the browser's menu
    expect(blockCallout(el("p"), true)).toBe(true); // the apps: no menu
    expect(blockCallout(el("input"), true)).toBe(false); // paste into a field
    expect(blockCallout(el("textarea", "[onclick]"), true)).toBe(false);
  });
  it("is set up at start (main.js)", () => {
    expect(readFileSync(new URL("../src/main.js", import.meta.url), "utf8")).toMatch(/initInputMode\(\{ native: isNative\(\) \}\)/);
  });
});

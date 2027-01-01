// The single-tap surfaces outside the app log Jumuʿah in congregation on its day (owner, 31 Dec 2026), as the one tap
// in the app does: the Android Quick Settings tile, the iOS 18 Control and Siri. Source checks (native code).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("Jumuʿah on the quick-log tile, the Control and Siri", () => {
  it("Android tile logs congregation and reads Congregation when Zuhr shows as Jumuʿah", () => {
    const s = read("android/app/src/main/java/com/zad/app/widget/ZadTileService.java");
    expect(s).toContain('LogActionReceiver.log(this, m.focusDate, m.focusP, m.focusJumuah ? "congregation" : "ontime", "tile");');
    expect(s.split('sub = m.label(m.focusJumuah ? "congregation" : "onTime");').length - 1).toBe(2);
    expect(s).not.toContain('sub = m.label("onTime");');
  });
  it("iOS Control logs congregation and reads “Log Jumuʿah” on Jumuʿah", () => {
    const a = read("ios/App/ZadWidget/ZadActions.swift"), w = read("ios/App/ZadWidget/ZadWidget.swift");
    expect(a).toContain('status: m.focusJumuah ? "congregation" : "ontime", src: src, now: now)');
    expect(w).toContain('m.fill(m.focusJumuah ? "logTile" : "logOnTime", p: m.focusName)');
    expect(w).toContain('t.fill(t.focusJumuah ? "logTile" : "logOnTime", p: t.focusName)');
    expect(read("ios/App/ZadWidget/WidgetModel.swift")).toContain('"logTile": "Log {p}"');
  });
  it("Siri logs Jumuʿah in congregation", () => {
    const v = read("ios/App/App/ZadVoice.swift");
    expect(v).toContain('let jumuah = p == "Dhuhr" && day.jumuah == true');
    expect(v).toContain('let status = jumuah || (congregation && snap.gender != "f") ? "congregation" : "ontime"');
  });
});

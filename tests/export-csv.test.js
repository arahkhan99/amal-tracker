// "Export my data" (src/export-csv.js): the CSV rows for every kind of log, the make-ups owed and the goals, and the
// quoting of cells. Settings → A.exportCsv only saves csvText(csvRows(S)).
import { describe, it, expect } from "vitest";
import * as store from "../src/store.js";
import * as GD from "../src/goals-data.js";
import * as GL from "../src/goals.js";
import * as qg from "../src/quran-goal.js";
import { csvRows, csvCell, csvText, csvLabels } from "../src/export-csv.js";
import { SETTINGS as T, SETTINGS_X as X, STATUS, WITR_STATUS, READ, GOALS, PRAYER_NAME } from "../src/strings.js";

const NOW = new Date(2026, 11, 17, 15, 0); // Thu 17 Dec 2026
const TODAY = "2026-12-17";
const THU = "2026-12-10", FRI = "2026-12-11", SAT = "2026-12-12";
const fresh = (madhhab = "hanafi") => {
  const S = store.defaultState(new Date(2026, 9, 1));
  S.profile.onboarded = true; S.settings.madhhab = madhhab;
  return S;
};
const owedRows = (S, q = {}) => [
  ...store.qadaKeys(S).map(p => [TODAY, X.csvOwed, PRAYER_NAME[p], q[p] || 0, ""]),
  [TODAY, X.csvOwed, X.csvFasts, q.fasts || 0, ""],
];

describe("csvRows: every kind of log", () => {
  const S = fresh();
  // Thursday: prayers, Witr (missed with ʿIshāʾ), sunnah, readings, the Qurʾān goal, tasbīḥ, a goal number, a note
  store.setPrayer(S, THU, "Fajr", "ontime", NOW);
  store.setPrayer(S, THU, "Dhuhr", "missed", NOW);
  store.setPrayer(S, THU, "Maghrib", "congregation", NOW);
  store.setPrayer(S, THU, "Isha", "missed", NOW); // Hanafi: Witr missed too, owed
  store.setSunnah(S, THU, "fajr-b2", true, NOW);
  store.setSunnah(S, THU, "maghrib-a2", true, NOW);
  S.days[THU].sunnah["dhuhr-b4"] = true; // logged before Zuhr was marked missed: doesn't count
  S.settings.sunnahNafl = true; store.setSunnah(S, THU, "ishraq", true, NOW);
  store.setAmal(S, THU, "sadaqah", true, "Bread, for the neighbours");
  store.setRead(S, THU, "mulk", true); store.setRead(S, THU, "durud", true);
  qg.addAutoPages(S, THU, ["indopak15:12", "indopak15:13"]);
  qg.addManual(S, THU, { unit: "pages", n: 1 }, NOW);
  qg.addAutoSec(S, THU, "p1", 600);
  S.settings.tasbih = { custom: [{ id: "abc", name: "My dhikr", target: 100, rounds: 1 }] };
  S.days[THU].tb = { "three.istighfar": 70, "c-abc": 5, "fatimah.subhan": 33, "fatimah.hamd": 0 };
  const walk = GD.addGoal(S, { src: "custom", name: "Walk", unit: "km", n: 5, per: "day" }, "2026-12-01", 1000);
  GD.setManual(S, walk.id, THU, 3, 2000);
  S.days[THU].note = 'Said "ameen", then\nslept';
  // Friday: the Jumuʿah sunnah
  store.setPrayer(S, FRI, "Dhuhr", "congregation", NOW);
  store.setSunnah(S, FRI, "jumuah-b4", true, NOW);
  // Saturday: an excused day, remembrance at Fajr
  store.setExcusedDay(S, SAT, true, NOW);
  store.setRemember(S, SAT, "Fajr", true, NOW);
  S.qada.fasts = 2;
  S.qada.monthLog = { "2026-11": { prayers: 3, fasts: 1 } };
  const rows = csvRows(S, csvLabels(), NOW);

  it("starts with the header and keeps five columns everywhere", () => {
    expect(rows[0]).toEqual(["date", "type", "item", "status", "detail"]);
    expect(rows.every(r => r.length === 5)).toBe(true);
  });

  it("prayers (Not logged too) and Witr, days oldest first", () => {
    expect(rows).toContainEqual([THU, X.csvPrayer, "Fajr", STATUS.ontime, ""]);
    expect(rows).toContainEqual([THU, X.csvPrayer, "Zuhr", STATUS.missed, ""]);
    expect(rows).toContainEqual([THU, X.csvPrayer, "ʿAsr", T.csvNotLogged, ""]);
    expect(rows).toContainEqual([THU, X.csvWitr, "Witr", WITR_STATUS.missed, ""]);
    expect(rows).toContainEqual([SAT, X.csvPrayer, "ʿIshāʾ", STATUS.excused, ""]);
    const dated = rows.slice(1).filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && r[0] !== TODAY).map(r => r[0]);
    expect(dated).toEqual([...dated].sort());
    expect(dated[0]).toBe(THU);
  });

  it("sunnah prayers that count, by prayer and chip (a missed fard's chip left out)", () => {
    const sunnah = rows.filter(r => r[1] === X.csvSunnah);
    expect(sunnah).toEqual([
      [THU, X.csvSunnah, "Fajr · 2 before", T.csvDone, ""],
      [THU, X.csvSunnah, "Maghrib · 2 after", T.csvDone, ""],
      [THU, X.csvSunnah, "Ishrāq 2", T.csvDone, ""],
      [FRI, X.csvSunnah, "Jumuʿah · 4 before", T.csvDone, ""],
    ]);
  });

  it("readings, and the Qurʾān goal's pages and minutes", () => {
    expect(rows).toContainEqual([THU, X.csvReading, READ.item.mulk, T.csvDone, ""]);
    expect(rows).toContainEqual([THU, X.csvReading, READ.item.durud, T.csvDone, ""]);
    expect(rows).toContainEqual([THU, X.csvReading, GOALS.src.quran, 3, GOALS.unit.pages]);
    expect(rows).toContainEqual([THU, X.csvReading, GOALS.src.quran, 10, GOALS.unit.min]);
  });

  it("tasbīḥ counts as numbers, by name (a count undone to 0 left out)", () => {
    expect(rows.filter(r => r[1] === X.csvTasbih)).toEqual([
      [THU, X.csvTasbih, "Tasbīh Fātimah · Subhānallāh", 33, ""],
      [THU, X.csvTasbih, "Istighfār", 70, ""],
      [THU, X.csvTasbih, "My dhikr", 5, ""],
    ]);
  });

  it("a goal's number entered by hand, and the goals running now with their target", () => {
    expect(rows).toContainEqual([THU, X.csvGoal, "Walk", 3, "km"]);
    expect(rows).toContainEqual([TODAY, X.csvGoalNow, "Walk", GL.targetText(S, walk), ""]);
  });

  it("remembrance, an excused day, a good deed and the note", () => {
    expect(rows).toContainEqual([SAT, X.csvRemember, "Fajr", T.csvDone, ""]);
    expect(rows).toContainEqual([SAT, X.csvExcused, "", "", ""]);
    expect(rows).toContainEqual([THU, X.csvDeed, "Sadaqah", T.csvDone, "Bread, for the neighbours"]);
    expect(rows).toContainEqual([THU, X.csvNote, "", "", 'Said "ameen", then\nslept']);
  });

  it("the make-ups made up each month, then the balances owed, dated today", () => {
    expect(rows).toContainEqual(["2026-11", T.csvMadeUp, X.csvPrayers, 3, ""]);
    expect(rows).toContainEqual(["2026-11", T.csvMadeUp, X.csvFasts, 1, ""]);
    const owed = rows.filter(r => r[1] === X.csvOwed);
    expect(owed).toEqual(owedRows(S, { Dhuhr: 1, Isha: 1, Witr: 1, fasts: 2 }));
    expect(owed.map(r => r[2])).toContain("Witr");
  });

  it("the whole file parses back into the same cells", () => {
    const text = csvText(rows);
    expect(text.split("\n")[0]).toBe("date,type,item,status,detail");
    expect(text).toContain(`${THU},${X.csvNote},,,"Said ""ameen"", then\nslept"`);
    expect(text).toContain(`${THU},${X.csvDeed},Sadaqah,${T.csvDone},"Bread, for the neighbours"`);
  });
});

describe("csvRows: an empty state", () => {
  it("gives the header and the balances only (Witr owed for Hanafī)", () => {
    const S = fresh();
    expect(csvRows(S, csvLabels(), NOW)).toEqual([X.csvHead, ...owedRows(S)]);
    expect(owedRows(S).map(r => r[2])).toEqual(["Fajr", "Zuhr", "ʿAsr", "Maghrib", "ʿIshāʾ", "Witr", X.csvFasts]);
  });
  it("leaves Witr out where it isn't owed", () => {
    const S = fresh("shafii");
    const rows = csvRows(S, csvLabels(), NOW);
    expect(rows).toEqual([X.csvHead, ...owedRows(S)]);
    expect(rows.map(r => r[2])).not.toContain("Witr");
  });
  it("works with the default labels and clock", () => {
    const rows = csvRows(fresh());
    expect(rows[0]).toEqual(X.csvHead);
    expect(rows.length).toBe(8);
  });
});

describe("csvCell: quoting", () => {
  it("leaves plain cells and numbers alone", () => {
    expect(csvCell("On time")).toBe("On time");
    expect(csvCell(33)).toBe("33");
    expect(csvCell(0)).toBe("0");
    expect(csvCell("")).toBe("");
    expect(csvCell(undefined)).toBe("");
  });
  it("quotes commas, quotes and line breaks, doubling quotes", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line 1\nline 2")).toBe('"line 1\nline 2"');
    expect(csvCell("line 1\r\nline 2")).toBe('"line 1\r\nline 2"');
  });
  it("joins rows with commas and line breaks", () => {
    expect(csvText([["a", "b,c"], [1, ""]])).toBe('a,"b,c"\n1,');
  });
});

package com.zad.app.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Calendar;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The port of src/widgets.js widgetModel (tests/widgets.test.js specifies the reference): the parts added in Jan 2027
 * (review A4, A5, A14; Hijri at Maghrib; B1 showNextInstead) and the tasbīḥ parity fixes (review E). Plain JVM tests:
 * org.json comes from the test dependency, nothing else of Android is touched.
 */
public class WidgetModelTest {
    private static final String ZONE = "Europe/London";
    private TimeZone saved;

    @Before
    public void zone() {
        saved = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone(ZONE));
    }

    @After
    public void restore() {
        TimeZone.setDefault(saved);
    }

    /** Local time on 21 Jun 2027 + dayOffset days. */
    private static long at(int dayOffset, int h, int m) {
        Calendar c = Calendar.getInstance();
        c.clear();
        c.set(2027, Calendar.JUNE, 21 + dayOffset, h, m, 0);
        return c.getTimeInMillis();
    }

    /**
     * A high-latitude summer day: ʿIshāʾ begins after local midnight (00:40 the next day), Fajr at 02:00.
     * skip: a time left out (as the snapshot does with one that isn't finite), or null.
     */
    private static JSONObject day(int off, String hijri, String skip) throws Exception {
        JSONObject t = new JSONObject()
            .put("Fajr", at(off, 2, 0)).put("Sunrise", at(off, 4, 43)).put("Dhuhr", at(off, 13, 3))
            .put("Asr", at(off, 17, 25)).put("Maghrib", at(off, 21, 22)).put("Isha", at(off + 1, 0, 40));
        if (skip != null) t.remove(skip);
        JSONObject names = new JSONObject();
        for (String p : WidgetModel.PRAYERS) names.put(p, p);
        return new JSONObject().put("date", String.format("2027-06-%02d", 21 + off)).put("hijri", hijri)
            .put("names", names).put("times", t).put("status", new JSONObject());
    }

    private static JSONObject snap(JSONObject... days) throws Exception {
        JSONArray a = new JSONArray();
        for (JSONObject d : days) a.put(d);
        return new JSONObject().put("v", 1).put("tz", ZONE).put("days", a).put("labels", new JSONObject());
    }

    private static JSONObject normal() throws Exception {
        return snap(day(-1, "H-yesterday", null), day(0, "H-today", null), day(1, "H-tomorrow", null));
    }

    private static WidgetModel build(JSONObject s, long now) {
        return WidgetModel.build(s.toString(), now, true, new JSONArray(), false);
    }

    @Test
    public void afterMidnightBeforeIshaItIsStillYesterdaysMaghrib() throws Exception {
        WidgetModel m = build(normal(), at(0, 0, 30));
        assertNotNull(m);
        assertEquals("now", m.mode);
        assertEquals("log", m.action);
        assertEquals("Maghrib", m.focusP);
        assertEquals("2027-06-20", m.focusDate);
        assertEquals(at(0, 0, 40), m.focusEnd);
        // the next prayer to begin is last night's ʿIshāʾ
        assertEquals("Isha", m.nextP);
        assertEquals("2027-06-20", m.nextDate);
        assertEquals(at(0, 0, 40), m.nextTime);
    }

    @Test
    public void afterYesterdaysIshaBeginsItRunsToTodaysFajr() throws Exception {
        WidgetModel m = build(normal(), at(0, 1, 0));
        assertEquals("Isha", m.focusP);
        assertEquals("2027-06-20", m.focusDate);
        assertEquals(at(0, 2, 0), m.focusEnd);
        assertEquals("Fajr", m.nextP);
        assertEquals("2027-06-21", m.nextDate);
    }

    @Test
    public void loggedMaghribAfterMidnightShowsTheComingIsha() throws Exception {
        JSONObject s = normal();
        s.getJSONArray("days").getJSONObject(0).getJSONObject("status").put("Maghrib", "ontime");
        WidgetModel m = build(s, at(0, 0, 30));
        assertEquals("next", m.mode);
        assertEquals("Isha", m.focusP);
        assertEquals("2027-06-20", m.focusDate);
    }

    @Test
    public void theHijriDateTurnsAtMaghrib() throws Exception {
        assertEquals("H-today", build(normal(), at(0, 21, 21)).hijri);
        assertEquals("H-tomorrow", build(normal(), at(0, 21, 22)).hijri);
        // an unusable tomorrow is absent: today's date stays
        JSONObject s = snap(day(-1, "H-yesterday", null), day(0, "H-today", null), day(1, "H-tomorrow", "Isha"));
        assertEquals("H-today", build(s, at(0, 21, 30)).hijri);
    }

    @Test
    public void aDayNeedsAllSixTimes() throws Exception {
        // today without Sunrise: nothing to draw ("Open Zad to update")
        assertNull(build(snap(day(-1, "", null), day(0, "", "Sunrise"), day(1, "", null)), at(0, 12, 0)));
        // yesterday without ʿIshāʾ is absent: before Fajr nothing is in, the next prayer is today's Fajr
        WidgetModel m = build(snap(day(-1, "", "Isha"), day(0, "", null), day(1, "", null)), at(0, 1, 0));
        assertEquals("next", m.mode);
        assertEquals("Fajr", m.focusP);
        assertEquals("2027-06-21", m.focusDate);
    }

    @Test
    public void aSnapshotFromAnotherTimeZoneIsStale() throws Exception {
        JSONObject s = normal();
        assertNotNull(build(s, at(0, 12, 0)));
        s.put("tz", "Asia/Karachi");
        assertNull(build(s, at(0, 12, 0)));
        s.remove("tz"); // an older app: no check
        assertNotNull(build(s, at(0, 12, 0)));
        s.put("tz", "");
        assertNotNull(build(s, at(0, 12, 0)));
    }

    @Test
    public void anExcusedDayShowsTheNextPrayerOnTheNowNotification() throws Exception {
        JSONObject s = normal();
        s.getJSONArray("days").getJSONObject(1).put("excused", true);
        WidgetModel m = build(s, at(0, 14, 0));
        assertEquals("now", m.mode);
        assertEquals("remember", m.action);
        assertEquals("Dhuhr", m.focusP);
        assertTrue(m.showNextInstead());
        assertEquals("next", m.mode);
        assertNull(m.action);
        assertEquals("Asr", m.focusP);
        assertEquals(at(0, 17, 25), m.countdownTo);
        assertEquals(0, m.focusEnd);
        assertEquals("Asr begins " + WidgetModel.fmtTime(at(0, 17, 25), true), m.countdownLabel);
    }

    @Test
    public void theNewLabelsHaveEnglishDefaults() {
        assertEquals("Time zone changed", WidgetModel.label(null, "tzTitle"));
        assertEquals("Open Zad to update prayer times.", WidgetModel.label(null, "tzBody"));
        assertEquals("Nothing to log now", WidgetModel.label(null, "nothingOpen"));
    }

    /* ---------- tasbīḥ parity (src/tasbih-widget.js) ---------- */

    private static String tasbih(JSONArray steps, boolean free) throws Exception {
        JSONObject def = new JSONObject().put("id", "d1").put("name", "D").put("free", free).put("steps", steps);
        JSONObject tb = new JSONObject().put("v", 1).put("cur", "d1").put("defs", new JSONArray().put(def)).put("days", new JSONArray());
        return new JSONObject().put("v", 1).put("tasbih", tb).toString();
    }

    @Test
    public void aStepWithoutATargetMakesTheTasbihFree() throws Exception {
        JSONArray steps = new JSONArray()
            .put(new JSONObject().put("unit", "a").put("target", 33))
            .put(new JSONObject().put("unit", "b").put("target", JSONObject.NULL));
        TasbihModel.Snap s = TasbihModel.parse(tasbih(steps, false));
        assertNotNull(s);
        assertEquals(1, s.defs.size());
        assertTrue(s.defs.get(0).free);
    }

    @Test
    public void aSwitchEntryStepIsNullOrZeroToNine() throws Exception {
        JSONObject e = new JSONObject().put("id", "x").put("kind", "tbsel").put("def", "d1").put("at", 5);
        assertTrue(TasbihModel.validEntry(new JSONObject(e.toString())));
        assertTrue(TasbihModel.validEntry(new JSONObject(e.toString()).put("step", JSONObject.NULL)));
        assertTrue(TasbihModel.validEntry(new JSONObject(e.toString()).put("step", 0)));
        assertTrue(TasbihModel.validEntry(new JSONObject(e.toString()).put("step", 9)));
        assertFalse(TasbihModel.validEntry(new JSONObject(e.toString()).put("step", 10)));
        assertFalse(TasbihModel.validEntry(new JSONObject(e.toString()).put("step", -1)));
        assertFalse(TasbihModel.validEntry(new JSONObject(e.toString()).put("step", 1.5)));
        assertFalse(TasbihModel.validEntry(new JSONObject(e.toString()).put("step", "1")));
    }
}

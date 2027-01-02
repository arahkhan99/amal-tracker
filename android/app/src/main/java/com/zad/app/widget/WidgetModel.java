package com.zad.app.widget;

import android.content.Context;
import android.text.format.DateFormat;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What the widgets, the Quick Settings tile and the ongoing "Now" notification show at a given moment, worked out
 * from the snapshot (src/widgets.js buildSnapshot) plus the one-tap queue not merged yet, so a tap shows at once and
 * everything stays right while the app is closed.
 *
 * Modes:
 * - "now": a prayer's time is in and it's open (not logged). action "log" (the buttons: Jamāʿah / On time, on
 *   Jumuʿah Jumuʿah / Prayed Zuhr: buttons()) or, on an
 *   excused day, "remember" (Remembrance at prayer time) when not ticked yet.
 * - "next": nothing open: the next prayer, "Zuhr begins 11:50", no buttons. After a prayer's time ends, and as soon
 *   as it is logged (a one-tap log too: no "logged ✓ · Undo" step, a mistaken tap is put right in the app), the
 *   widget moves straight on to the next prayer.
 * Show times only: no status, dots or buttons; the hero is the prayer whose time is in (whatever its status), else
 * the next one, so nothing about what's logged shows.
 */
public final class WidgetModel {
    public static final String[] PRAYERS = { "Fajr", "Dhuhr", "Asr", "Maghrib", "Isha" };
    /** The times a day needs to be usable (Day.usable). */
    private static final String[] SIX = { "Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha" };
    static final int SNAPSHOT_VERSION = 1;

    public static final class Prayer {
        public String p, name, timeLabel;
        /** congregation | ontime | madeup | missed | excused | now (its time is in, open) | due (begun, not logged) | upcoming */
        public String state;
        public long time;
        public boolean focus, begun;
        /** Zuhr shows as Jumuʿah today (snapshot days[].jumuah): its buttons read Jumuʿah / Prayed Zuhr. */
        public boolean jumuah;
    }

    /** A sunnah chip (snapshot days[].sunnahChips) with the unmerged ticks laid over done; base: done in the snapshot. */
    public static final class Chip {
        public String id, label;
        public boolean done, base, witr, nafl;
    }

    public String date, hijri;
    /** The day as the widgets write it: "Wed 25 Nov" (the phone's language), the Hijri date without its year
     *  ("15 Jumādā al-Ākhirah") and short ("15 Jumādā II", for the small widget). */
    public String dateLabel, hijriNoYear, hijriShort;
    /** The time of day, at the app's prayer boundaries (src/band.js bandAt): dawn | day | afternoon | dusk | night. */
    public String band;
    public String mode; // "now" | "next"
    public String action; // "log" | "remember" | null (only in mode "now")
    public String focusP, focusName, focusDate, focusTimeLabel;
    /** The focus prayer shows as Jumuʿah (Zuhr on its day's days[].jumuah). */
    public boolean focusJumuah;
    public long focusTime;
    /** The end of the focus prayer's time (mode "now"), else 0. */
    public long focusEnd;
    public String focusEndLabel;
    public long countdownTo;
    public String countdownLabel; // under the countdown: "left · until 16:05", "Zuhr begins 11:50"
    public String nextP, nextName, nextTimeLabel; // the next prayer to begin (null when unknown)
    /** The next prayer's day, start and Jumuʿah flag (showNextInstead). */
    String nextDate;
    long nextTime;
    boolean nextJumuah;
    public String gender; // "m" | "f" | null (null: as "m")
    public boolean excusedToday, showTimesOnly, ongoingNow, lockDots;
    public boolean use24;
    public final List<Prayer> prayers = new ArrayList<>();
    /**
     * Sunnah logging on (snapshot sunnahOn) and the one-tap sunnah chips to offer (src/widgets.js widgetModel chips):
     * the open prayer's, only before its fard is logged (mode "now", action "log"); once ʿIshāʾ is logged, its Witr
     * chip until Fajr when it isn't done in the app. Empty otherwise (Show times only, an excused day, a missed fard,
     * sunrise to Zuhr). chipsP / chipsDate / chipsName: their prayer (in mode "next", last night's or tonight's ʿIshāʾ).
     */
    public boolean sunnahOn;
    public final List<Chip> chips = new ArrayList<>();
    public String chipsP, chipsDate, chipsName;
    public long nextChange; // the next moment the picture changes (a boundary, midnight)
    public long builtAt;
    public final Map<String, String> labels = new HashMap<>();

    private WidgetModel() {}

    public boolean sister() { return "f".equals(gender); }
    public boolean focusToday() { return date != null && date.equals(focusDate); }

    /**
     * The one-tap log buttons of an open prayer, { status, label } (src/widgets.js widgetButtons): brothers (and
     * "prefer not to say") Jamāʿah, On time; sisters On time; on Jumuʿah (jumuah) everyone it shows for Jumuʿah (logs
     * congregation) and Prayed Zuhr (logs on time). solo: room for one button: On time, or on Jumuʿah Jumuʿah.
     */
    public List<String[]> buttons(boolean jumuah, boolean solo) {
        String[] cong = { "congregation", label(jumuah ? "jumuah" : "jamaah") };
        String[] on = { "ontime", label(jumuah ? "prayedZuhr" : "onTime") };
        List<String[]> out = new ArrayList<>();
        if (jumuah) { out.add(cong); if (!solo) out.add(on); }
        else if (solo || sister()) out.add(on);
        else { out.add(cong); out.add(on); }
        return out;
    }

    private static final Map<String, String> DEFAULT_LABELS = new HashMap<>();
    static {
        DEFAULT_LABELS.put("next", "Next");
        DEFAULT_LABELS.put("now", "Now");
        DEFAULT_LABELS.put("left", "left");
        DEFAULT_LABELS.put("until", "until");
        DEFAULT_LABELS.put("toMiddle", "to middle of night");
        DEFAULT_LABELS.put("stale", "Open Zad to update");
        DEFAULT_LABELS.put("onTime", "On time");
        DEFAULT_LABELS.put("congregation", "Congregation");
        DEFAULT_LABELS.put("jamaah", "Jamāʿah");
        DEFAULT_LABELS.put("jumuah", "Jumuʿah");
        DEFAULT_LABELS.put("prayedZuhr", "Prayed Zuhr");
        DEFAULT_LABELS.put("begins", "{p} begins {t}");
        DEFAULT_LABELS.put("beginsShort", "Begins {t}");
        DEFAULT_LABELS.put("remembrance", "Remembrance at prayer time");
        DEFAULT_LABELS.put("remembranceShort", "Remembrance");
        DEFAULT_LABELS.put("notLogged", "Not logged");
        DEFAULT_LABELS.put("madeup", "Made up");
        DEFAULT_LABELS.put("missed", "Missed");
        DEFAULT_LABELS.put("excused", "Excused");
        DEFAULT_LABELS.put("logOnTime", "Log {p} · on time");
        DEFAULT_LABELS.put("logTile", "Log {p}");
        DEFAULT_LABELS.put("nothingOpen", "Nothing to log now");
        DEFAULT_LABELS.put("ends", "{p} · ends {t}");
        DEFAULT_LABELS.put("nextAt", "Next {p} {t}");
        DEFAULT_LABELS.put("sunnahWord", "Sunnah");
        DEFAULT_LABELS.put("chipOff", "{p} sunnah, {t}: tap when prayed");
        DEFAULT_LABELS.put("chipOn", "{p} sunnah, {t}: prayed, tap to clear");
        DEFAULT_LABELS.put("witrOff", "Witr: tap when prayed");
        DEFAULT_LABELS.put("witrOn", "Witr: prayed, tap to clear");
        // The quiet notification when the phone's time zone changes (TimeZoneNotice)
        DEFAULT_LABELS.put("tzTitle", "Time zone changed");
        DEFAULT_LABELS.put("tzBody", "Open Zad to update prayer times.");
    }

    /** A label from the snapshot, else the English default. */
    public static String label(Map<String, String> labels, String key) {
        String v = labels != null ? labels.get(key) : null;
        if (v == null || v.isEmpty()) v = DEFAULT_LABELS.get(key);
        return v != null ? v : key;
    }

    public String label(String key) { return label(labels, key); }

    /** A label with {p} (prayer name) and {t} (a time) filled in. */
    public String label(String key, String p, String t) {
        return label(key).replace("{p}", p == null ? "" : p).replace("{t}", t == null ? "" : t);
    }

    /** Labels when there is no usable snapshot (only the defaults, or the stale snapshot's). */
    public static Map<String, String> labelsOf(String json) {
        Map<String, String> out = new HashMap<>(DEFAULT_LABELS);
        try {
            JSONObject l = new JSONObject(json).optJSONObject("labels");
            if (l != null) for (java.util.Iterator<String> it = l.keys(); it.hasNext(); ) {
                String k = it.next();
                out.put(k, l.optString(k));
            }
        } catch (Exception ignored) { /* no snapshot */ }
        return out;
    }

    /** A top-level boolean of the snapshot (false when missing). */
    public static boolean flag(String json, String key) {
        try { return json != null && new JSONObject(json).optBoolean(key, false); } catch (Exception e) { return false; }
    }

    static String dayKey(long ms) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        return f.format(new Date(ms));
    }

    /** "16:05" or "4:05 PM", as the phone is set. */
    public static String fmtTime(long ms, boolean use24) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        int h = c.get(Calendar.HOUR_OF_DAY), m = c.get(Calendar.MINUTE);
        if (use24) return String.format(Locale.US, "%02d:%02d", h, m);
        return String.format(Locale.US, "%d:%02d %s", (h % 12) == 0 ? 12 : h % 12, m, h < 12 ? "AM" : "PM");
    }

    private static long nextMidnight(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 0);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        c.add(Calendar.DAY_OF_MONTH, 1);
        return c.getTimeInMillis();
    }

    /** One day of the snapshot with the unmerged one-tap logs laid over it. */
    private static final class Day {
        final JSONObject raw;
        final String date;
        final boolean excused;
        final Map<String, String> status = new HashMap<>();
        final Set<String> remember = new HashSet<>();
        final Map<String, List<Chip>> chips = new HashMap<>();

        Day(JSONObject raw) {
            this.raw = raw;
            date = raw.optString("date");
            excused = raw.optBoolean("excused");
            JSONObject s = raw.optJSONObject("status");
            JSONObject r = raw.optJSONObject("remember");
            for (String p : PRAYERS) {
                if (s != null && !s.isNull(p)) {
                    String v = s.optString(p, "");
                    if (!v.isEmpty()) status.put(p, v);
                }
                if (r != null && r.optBoolean(p)) remember.add(p);
            }
            // { Asr: [{ id, label, done?, witr?, nafl? }], ... } (src/widgets.js, only where the app shows chips)
            JSONObject sc = raw.optJSONObject("sunnahChips");
            for (String p : PRAYERS) {
                JSONArray a = sc == null ? null : sc.optJSONArray(p);
                if (a == null) continue;
                List<Chip> list = new ArrayList<>();
                for (int k = 0; k < a.length(); k++) {
                    JSONObject o = a.optJSONObject(k);
                    if (o == null || o.optString("id").isEmpty() || o.optString("label").isEmpty()) continue;
                    Chip ch = new Chip();
                    ch.id = o.optString("id");
                    ch.label = o.optString("label");
                    ch.done = ch.base = o.optBoolean("done");
                    ch.witr = o.optBoolean("witr");
                    ch.nafl = o.optBoolean("nafl");
                    list.add(ch);
                }
                if (!list.isEmpty()) chips.put(p, list);
            }
        }

        /** A prayer time (epoch ms), or 0 when it is missing (the snapshot leaves out a time that isn't finite). */
        long time(String p) { JSONObject t = raw.optJSONObject("times"); return t == null ? 0 : Math.max(0, t.optLong(p, 0)); }
        /** Usable only with all six times (src/widgets.js): else today shows "Open Zad to update", another day is absent. */
        boolean usable() {
            for (String p : SIX) if (time(p) <= 0) return false;
            return true;
        }
        String name(String p) { JSONObject n = raw.optJSONObject("names"); return n == null ? p : n.optString(p, p); }
        /** Zuhr shows as Jumuʿah this day (days[].jumuah). */
        boolean jumuah(String p) { return "Dhuhr".equals(p) && raw.optBoolean("jumuah", false); }
        /** What's logged, else "excused" on an excused day, else null (store.statusOf). */
        String statusOf(String p) {
            String v = status.get(p);
            return v == null && excused ? "excused" : v;
        }
    }

    /** Build from the stored snapshot and queue. Null when there's no snapshot for today. */
    public static WidgetModel build(Context c, long now, boolean ignoreTimesOnly) {
        return build(WidgetStore.read(c), now, DateFormat.is24HourFormat(c), WidgetStore.pending(c), ignoreTimesOnly);
    }

    /**
     * The Show times only picture whatever the setting (the lock-screen version of the ongoing notification: what a
     * locked phone shows never tells what is logged or that the day is excused).
     */
    public static WidgetModel buildTimesOnly(Context c, long now) {
        return build(WidgetStore.read(c), now, DateFormat.is24HourFormat(c), WidgetStore.pending(c), false, true);
    }

    /**
     * ignoreTimesOnly: work out the full picture even when "Show times only" is on (the unlocked form of the
     * ongoing notification and the tile).
     */
    public static WidgetModel build(String json, long now, boolean use24, JSONArray pending, boolean ignoreTimesOnly) {
        return build(json, now, use24, pending, ignoreTimesOnly, false);
    }

    /** forceTimesOnly: the Show times only picture whatever the setting (buildTimesOnly). */
    public static WidgetModel build(String json, long now, boolean use24, JSONArray pending, boolean ignoreTimesOnly, boolean forceTimesOnly) {
        if (json == null) return null;
        try {
            JSONObject snap = new JSONObject(json);
            if (snap.optInt("v") != SNAPSHOT_VERSION) return null;
            // Built in another time zone (the phone has travelled): its times are another place's, "Open Zad to update"
            if (!tzMatches(snap)) return null;
            JSONArray days = snap.optJSONArray("days");
            if (days == null) return null;
            List<Day> all = new ArrayList<>();
            Map<String, Day> byDate = new HashMap<>();
            for (int k = 0; k < days.length(); k++) {
                Day d = new Day(days.getJSONObject(k));
                all.add(d);
                byDate.put(d.date, d);
            }
            String todayKey = dayKey(now);
            int i = -1;
            for (int k = 0; k < all.size(); k++) if (todayKey.equals(all.get(k).date)) i = k;
            if (i < 0) return null;
            Day today = all.get(i);
            // A day without all six times (polar day or night): today can't be drawn, yesterday / tomorrow are absent
            if (!today.usable()) return null;
            Day yesterday = i > 0 && all.get(i - 1).usable() ? all.get(i - 1) : null;
            Day tomorrow = i + 1 < all.size() && all.get(i + 1).usable() ? all.get(i + 1) : null;

            overlay(byDate, pending);

            WidgetModel m = new WidgetModel();
            m.labels.putAll(labelsOf(json));
            m.builtAt = now;
            m.use24 = use24;
            m.date = todayKey;
            // The Hijri day begins at Maghrib (owner, 1 Jan 2027): from today's Maghrib on, tomorrow's date
            String tomorrowHijri = tomorrow == null || tomorrow.raw.isNull("hijri") ? "" : tomorrow.raw.optString("hijri", "");
            m.hijri = now >= today.time("Maghrib") && !tomorrowHijri.isEmpty() ? tomorrowHijri
                : today.raw.isNull("hijri") ? "" : today.raw.optString("hijri", "");
            m.dateLabel = new SimpleDateFormat("EEE d MMM", Locale.getDefault()).format(new Date(now));
            m.hijriNoYear = m.hijri.replaceAll("\\s+\\d+( AH)?$", "");
            m.hijriShort = shortHijri(m.hijriNoYear);
            m.band = now < today.time("Fajr") ? "night" : now < today.time("Sunrise") ? "dawn" : now < today.time("Asr") ? "day"
                : now < today.time("Maghrib") ? "afternoon" : now < today.time("Isha") ? "dusk" : "night";
            String g = snap.optString("gender", "");
            m.gender = snap.isNull("gender") || g.isEmpty() ? null : g;
            // Today's own flag: the top-level "excused" is the day the snapshot was built, wrong after midnight
            m.excusedToday = today.excused;
            m.showTimesOnly = forceTimesOnly || (snap.optBoolean("showTimesOnly", false) && !ignoreTimesOnly);
            m.ongoingNow = snap.optBoolean("ongoingNow", false);
            m.lockDots = snap.optBoolean("lockDots", false);
            m.sunnahOn = snap.optBoolean("sunnahOn", false);

            // The prayer whose time is in now (times.currentWindow)
            Day curDay = null;
            String curP = null;
            long curEnd = 0;
            if (now < today.time("Fajr")) {
                // Still last night. ʿIshāʾ can begin after local midnight (high latitudes in summer): until it does,
                // yesterday's Maghrib is in.
                if (yesterday != null) {
                    curDay = yesterday;
                    if (now < yesterday.time("Isha")) { curP = "Maghrib"; curEnd = yesterday.time("Isha"); }
                    else { curP = "Isha"; curEnd = today.time("Fajr"); }
                }
            } else {
                for (int k = PRAYERS.length - 1; k >= 0; k--) {
                    String p = PRAYERS[k];
                    if (now < today.time(p)) continue;
                    long end = p.equals("Fajr") ? today.time("Sunrise")
                        : p.equals("Isha") ? (tomorrow != null ? tomorrow.time("Fajr") : 0)
                        : today.time(PRAYERS[k + 1]);
                    if (end > 0 && now < end) { curDay = today; curP = p; curEnd = end; }
                    break;
                }
            }

            // The next prayer to begin
            Day nextDay = null;
            String nextP = null;
            if (now < today.time("Fajr") && yesterday != null && yesterday.time("Isha") > now) {
                nextDay = yesterday; nextP = "Isha"; // last night's ʿIshāʾ, beginning after midnight
            } else {
                for (String p : PRAYERS) if (today.time(p) > now) { nextDay = today; nextP = p; break; }
                if (nextP == null && tomorrow != null) { nextDay = tomorrow; nextP = "Fajr"; }
            }
            if (nextP != null) {
                m.nextP = nextP;
                m.nextName = nextDay.name(nextP);
                m.nextTime = nextDay.time(nextP);
                m.nextTimeLabel = fmtTime(m.nextTime, use24);
                m.nextDate = nextDay.date;
                m.nextJumuah = nextDay.jumuah(nextP);
            }

            if (curDay != null && m.showTimesOnly) {
                m.mode = "now";
            } else if (curDay != null && curDay.statusOf(curP) == null) {
                m.mode = "now";
                m.action = "log";
            } else if (curDay != null && "excused".equals(curDay.statusOf(curP)) && !curDay.remember.contains(curP)) {
                m.mode = "now";
                m.action = "remember";
            } else if (nextP != null) {
                m.mode = "next";
            } else {
                return null;
            }

            if (!"next".equals(m.mode)) {
                long best = curP.equals("Isha") ? curDay.raw.optLong("ishaBest", 0) : 0;
                boolean toBest = best > 0 && now < best;
                m.focusP = curP;
                m.focusName = curDay.name(curP);
                m.focusJumuah = curDay.jumuah(curP);
                m.focusDate = curDay.date;
                m.focusTime = curDay.time(curP);
                m.focusEnd = curEnd;
                m.focusEndLabel = fmtTime(curEnd, use24);
                m.countdownTo = toBest ? best : curEnd;
                m.countdownLabel = toBest ? m.label("toMiddle") + " · " + fmtTime(best, use24)
                    : m.label("left") + " · " + m.label("until") + " " + m.focusEndLabel;
            } else {
                m.focusP = nextP;
                m.focusName = nextDay.name(nextP);
                m.focusJumuah = nextDay.jumuah(nextP);
                m.focusDate = nextDay.date;
                m.focusTime = nextDay.time(nextP);
                m.countdownTo = m.focusTime;
                m.countdownLabel = m.label("begins", m.focusName, fmtTime(m.focusTime, use24));
            }
            m.focusTimeLabel = fmtTime(m.focusTime, use24);

            // The one-tap sunnah chips: the open prayer's while its fard isn't logged; once ʿIshāʾ is logged, its Witr
            // (not done in the app) until Fajr. A missed or excused fard has none in the snapshot.
            if (!m.showTimesOnly && curDay != null && curDay.chips.containsKey(curP)) {
                List<Chip> list = curDay.chips.get(curP);
                String st = curDay.statusOf(curP);
                if ("now".equals(m.mode) && "log".equals(m.action)) m.chips.addAll(list);
                else if ("Isha".equals(curP) && ("congregation".equals(st) || "ontime".equals(st) || "madeup".equals(st))) {
                    for (Chip ch : list) if (ch.witr && !ch.base) m.chips.add(ch);
                }
                if (!m.chips.isEmpty()) {
                    m.chipsP = curP;
                    m.chipsDate = curDay.date;
                    m.chipsName = curDay.name(curP);
                }
            }

            boolean focusToday = todayKey.equals(m.focusDate);
            for (String p : PRAYERS) {
                Prayer x = new Prayer();
                x.p = p;
                x.name = today.name(p);
                x.time = today.time(p);
                x.timeLabel = fmtTime(x.time, use24);
                x.focus = focusToday && p.equals(m.focusP);
                x.begun = x.time <= now;
                x.jumuah = today.jumuah(p);
                String s = today.statusOf(p);
                boolean inWindow = curDay == today && p.equals(curP);
                if (s != null) x.state = s;
                else if (inWindow) x.state = "now";
                else x.state = x.begun ? "due" : "upcoming";
                m.prayers.add(x);
            }

            // Next change: any prayer start, sunrise, middle of the night, or midnight
            long nc = nextMidnight(now);
            for (Day d : all) {
                JSONObject t = d.raw.optJSONObject("times");
                if (t != null) for (java.util.Iterator<String> it = t.keys(); it.hasNext(); ) {
                    long b = t.optLong(it.next());
                    if (b > now && b < nc) nc = b;
                }
                long best = d.raw.optLong("ishaBest", 0);
                if (best > now && best < nc) nc = best;
            }
            m.nextChange = nc;
            return m;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Whether the snapshot was built in the phone's time zone now (snapshot tz, an IANA id; none: an older app, taken
     * as yes). Otherwise its times are another place's, and everything shows "Open Zad to update".
     */
    static boolean tzMatches(JSONObject snap) {
        Object tz = snap.opt("tz");
        return !(tz instanceof String) || ((String) tz).isEmpty() || tz.equals(TimeZone.getDefault().getID());
    }

    /**
     * The next prayer's picture in place of the open one (mode "next": no buttons or chips), as after a log. The ongoing
     * Now notification uses it on an excused day (action "remember"), which must look just like a logged prayer
     * (privacy review B1). False when the snapshot has no next prayer (the caller then shows nothing).
     */
    public boolean showNextInstead() {
        if (nextP == null) return false;
        mode = "next";
        action = null;
        focusP = nextP;
        focusName = nextName;
        focusDate = nextDate;
        focusJumuah = nextJumuah;
        focusTime = nextTime;
        focusTimeLabel = nextTimeLabel;
        focusEnd = 0;
        focusEndLabel = null;
        countdownTo = nextTime;
        countdownLabel = label("begins", nextName, nextTimeLabel);
        chips.clear();
        chipsP = chipsDate = chipsName = null;
        for (Prayer x : prayers) x.focus = date != null && date.equals(focusDate) && x.p.equals(focusP);
        return true;
    }

    /** The long Hijri month names shortened for the small widget (src/hijri.js HIJRI_MONTHS). */
    private static final String[][] HIJRI_SHORT = {
        { "Rabīʿ al-Awwal", "Rabīʿ I" }, { "Rabīʿ al-Thānī", "Rabīʿ II" }, { "Jumādā al-Ūlā", "Jumādā I" },
        { "Jumādā al-Ākhirah", "Jumādā II" }, { "Dhū al-Qaʿdah", "Dhul-Qaʿdah" }, { "Dhū al-Hijjah", "Dhul-Hijjah" },
    };

    static String shortHijri(String s) {
        for (String[] r : HIJRI_SHORT) s = s.replace(r[0], r[1]);
        return s;
    }

    /**
     * Lay the unmerged queue over the snapshot, in time order, the way src/pending.js will apply it: a log sets the
     * status (or ticks remembrance), an undo puts back what the latest log of that prayer replaced (nothing, when
     * that log was already merged: buttons only show for open prayers).
     */
    private static void overlay(Map<String, Day> byDate, JSONArray pending) {
        if (pending == null || pending.length() == 0) return;
        List<JSONObject> list = new ArrayList<>();
        for (int k = 0; k < pending.length(); k++) {
            JSONObject e = pending.optJSONObject(k);
            if (e != null) list.add(e);
        }
        Collections.sort(list, (a, b) -> Long.compare(a.optLong("at"), b.optLong("at")));
        Map<String, List<String[]>> undoStack = new HashMap<>(); // date|p → [kind, previous value]
        for (JSONObject e : list) {
            Day d = byDate.get(e.optString("date"));
            String p = e.optString("prayer"), st = e.optString("status");
            if (d == null || !Arrays.asList(PRAYERS).contains(p)) continue;
            String key = d.date + "|" + p;
            List<String[]> stack = undoStack.get(key);
            if (stack == null) { stack = new ArrayList<>(); undoStack.put(key, stack); }
            switch (st) {
                case "congregation":
                case "ontime":
                    stack.add(new String[] { "status", d.status.get(p) });
                    d.status.put(p, st);
                    break;
                case "remember":
                    if (!"excused".equals(d.statusOf(p))) break;
                    stack.add(new String[] { "remember", d.remember.contains(p) ? "1" : null });
                    d.remember.add(p);
                    break;
                case "sunnah": {
                    // A chip ticked or cleared: { chip: id, on: bool } (the last one wins; no Undo stack, a tap undoes it)
                    List<Chip> cl = d.chips.get(p);
                    String id = e.optString("chip");
                    if (cl != null) for (Chip ch : cl) if (ch.id.equals(id)) ch.done = e.optBoolean("on");
                    break;
                }
                case "undo":
                    if (!stack.isEmpty()) {
                        String[] last = stack.remove(stack.size() - 1);
                        if ("status".equals(last[0])) { if (last[1] == null) d.status.remove(p); else d.status.put(p, last[1]); }
                        else if (last[1] == null) d.remember.remove(p);
                    } else if (d.remember.contains(p) && "excused".equals(d.statusOf(p))) {
                        d.remember.remove(p); // merged earlier: the tap was on an open prayer
                    } else {
                        d.status.remove(p);
                    }
                    break;
                default:
                    break;
            }
        }
    }

    /** Whether the snapshot's day `date` has prayer `p` begun at `now` (the one-tap rule). */
    public static boolean begun(String json, String date, String p, long now) {
        try {
            JSONArray days = new JSONObject(json).optJSONArray("days");
            for (int k = 0; days != null && k < days.length(); k++) {
                JSONObject d = days.getJSONObject(k);
                if (!date.equals(d.optString("date"))) continue;
                long t = d.optJSONObject("times").optLong(p);
                return t > 0 && t <= now;
            }
        } catch (Exception ignored) { /* no snapshot */ }
        return false;
    }
}

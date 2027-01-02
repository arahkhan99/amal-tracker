package com.zad.app.widget;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The Goals widget's model: a line-by-line port of goalsWidgetModel in src/goals-widget.js (the reference; its header is
 * the snapshot format, tests/goals-widget.test.js specifies it). snapshot.goals is worked out by the app for today and
 * the next two days; this only picks the day for `now` (so the widget turns at midnight) and the first rows to show.
 * Read-only: nothing here writes anything.
 */
final class GoalsModel {
    static final int SHOWN = 6; // src/goals-widget.js GOALS_SHOWN

    static final class Item {
        String id = "", name = "", amt = "", state = "open", line = "";
        double frac = 0;
        boolean done() { return "met".equals(state) || "ex".equals(state); }
    }

    /** Null message: the rows. Otherwise the message alone (hidden, no goals, none due today). */
    String message;
    String title, head = "", count = "";
    final List<Item> items = new ArrayList<>();
    int done, of, more;
    double frac;
    final Map<String, String> labels = new HashMap<>(DEFAULT_LABELS);

    static final Map<String, String> DEFAULT_LABELS = new HashMap<>();
    static {
        DEFAULT_LABELS.put("title", "Goals");
        DEFAULT_LABELS.put("doneOf", "{a} of {b} done");
        DEFAULT_LABELS.put("more", "+{n} more");
        DEFAULT_LABELS.put("none", "Nothing due today");
        DEFAULT_LABELS.put("empty", "No goals yet");
        DEFAULT_LABELS.put("hidden", "Open Zad to see your goals");
        DEFAULT_LABELS.put("stale", "Open Zad to update");
        DEFAULT_LABELS.put("done", "done");
        DEFAULT_LABELS.put("notYet", "not yet");
    }

    String label(String k) {
        String v = labels.get(k);
        return v == null || v.isEmpty() ? DEFAULT_LABELS.getOrDefault(k, k) : v;
    }

    /** Local "YYYY-MM-DD" of an epoch-ms time. */
    static String keyOf(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        return String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    /** The next local midnight after `ms` (the widget's one boundary). */
    static long nextMidnight(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        c.add(Calendar.DAY_OF_MONTH, 1);
        return c.getTimeInMillis();
    }

    /** The labels of snapshot.goals (for the stale message), or the defaults. */
    static GoalsModel labelsOnly(String snapshotJson) {
        GoalsModel m = new GoalsModel();
        try {
            JSONObject gs = new JSONObject(snapshotJson).optJSONObject("goals");
            if (gs != null) m.readLabels(gs);
        } catch (Exception ignored) { /* the defaults */ }
        return m;
    }

    private void readLabels(JSONObject gs) {
        JSONObject l = gs.optJSONObject("labels");
        if (l == null) return;
        for (java.util.Iterator<String> it = l.keys(); it.hasNext(); ) {
            String k = it.next();
            String v = l.optString(k, "");
            if (!v.isEmpty()) labels.put(k, v);
        }
    }

    private static String fill(String s, String k, Object v) { return s.replace("{" + k + "}", String.valueOf(v)); }

    /** Null when there is no goals part (Zad not opened since this version, goals off) or it doesn't cover today. */
    static GoalsModel build(String snapshotJson, long nowMs, int shown) throws Exception {
        if (snapshotJson == null) return null;
        JSONObject gs = new JSONObject(snapshotJson).optJSONObject("goals");
        if (gs == null || gs.optInt("v", 0) != 1) return null;
        GoalsModel m = new GoalsModel();
        m.readLabels(gs);
        m.title = m.label("title");
        if (gs.optBoolean("hidden", false)) { m.message = m.label("hidden"); return m; }
        if (!gs.optBoolean("any", false)) { m.message = m.label("empty"); return m; }
        JSONArray days = gs.optJSONArray("days");
        String today = keyOf(nowMs);
        JSONObject day = null;
        for (int i = 0; days != null && i < days.length(); i++) {
            JSONObject d = days.optJSONObject(i);
            if (d != null && today.equals(d.optString("date", ""))) { day = d; break; }
        }
        if (day == null) return null;
        m.of = day.optInt("of", 0);
        m.done = day.optInt("done", 0);
        if (m.of <= 0) { m.message = m.label("none"); m.done = 0; m.of = 0; return m; }
        JSONArray list = day.optJSONArray("items");
        for (int i = 0; list != null && i < list.length() && m.items.size() < shown; i++) {
            JSONObject x = list.optJSONObject(i);
            if (x == null) continue;
            Item it = new Item();
            it.id = x.optString("id", "");
            it.name = x.optString("name", "");
            it.amt = x.optString("amt", "");
            it.state = x.optString("state", "open");
            it.line = x.optString("line", "");
            it.frac = Math.max(0, Math.min(1, x.optDouble("frac", 0)));
            m.items.add(it);
        }
        m.more = Math.max(0, m.of - m.items.size());
        m.head = fill(fill(m.label("doneOf"), "a", m.done), "b", m.of);
        m.frac = (double) m.done / m.of;
        m.count = m.done + "/" + m.of;
        return m;
    }

    /** The first goal not done yet (the small widget's line), or null. */
    Item firstOpen() {
        for (Item it : items) if (!it.done()) return it;
        return null;
    }
}

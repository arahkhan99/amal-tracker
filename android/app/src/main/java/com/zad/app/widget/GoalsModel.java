package com.zad.app.widget;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The Goals widget's model: a line-by-line port of goalsWidgetModel and glTapEntry in src/goals-widget.js (the
 * reference; its header is the snapshot and queue format, tests/goals-widget.test.js and goals-widget-plus.test.js
 * specify it). snapshot.goals is worked out by the app for today and the next two days; this picks the day for `now`
 * (so the widget turns at midnight) and the first rows to show, with the unmerged goals queue (the +1 / ✓ on goals
 * entered by hand, GoalsActionReceiver) laid over them, so a tap shows at once.
 */
final class GoalsModel {
    static final int SHOWN = 6; // src/goals-widget.js GOALS_SHOWN
    static final int MAX = 8;   // src/goals-widget.js GOALS_MAX

    /** item.hand: a goal entered by hand (its button and the numbers to redraw its row). */
    static final class Hand {
        String op = "plus", at = "", lt = "", lbl = "+1", aria = "";
        int step = 1;
        double v = 0, n = 0, s = 0;
        boolean on = false;
    }

    static final class Item {
        String id = "", name = "", amt = "", state = "open", line = "";
        double frac = 0;
        Hand hand;
        /** The row's button ("plus" / "tick"), or null: none (not entered by hand, ticked, or the queue full). */
        String btn;
        boolean done() { return "met".equals(state) || "ex".equals(state); }
    }

    /** Null message: the rows. Otherwise the message alone (hidden, no goals, none due today). */
    String message;
    String title, head = "", count = "";
    final List<Item> items = new ArrayList<>();
    int done, of, more;
    double frac;
    boolean full;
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
        DEFAULT_LABELS.put("full", "Open Zad to add more");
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

    /** snapshot.goals.merged: the goals queue ids the snapshot already counts (WidgetStore.write drops them). */
    static Set<String> mergedIds(String snapshotJson) {
        Set<String> out = new HashSet<>();
        try {
            JSONObject gs = new JSONObject(snapshotJson).optJSONObject("goals");
            JSONArray a = gs == null ? null : gs.optJSONArray("merged");
            for (int i = 0; a != null && i < a.length(); i++) { String id = a.optString(i, ""); if (!id.isEmpty()) out.add(id); }
        } catch (Exception ignored) { /* none */ }
        return out;
    }

    private static String fill(String s, String k, Object v) { return s.replace("{" + k + "}", String.valueOf(v)); }

    /** As src/goals-widget.js num: whole numbers with "," (1,000), else one decimal. */
    static String num(double x) {
        if (x == Math.rint(x) && Math.abs(x) < 1e15) return String.format(Locale.US, "%,d", (long) x);
        double r = Math.round(x * 10) / 10.0;
        return r == Math.rint(r) ? String.format(Locale.US, "%,d", (long) r) : String.valueOf(r);
    }

    private static double r2(double x) { return Math.round(Math.max(0, Math.min(1, x)) * 100) / 100.0; }

    /** validGlEntry (src/goals-widget.js). */
    static boolean validEntry(JSONObject e) {
        if (e == null || !"goal".equals(e.optString("kind", ""))) return false;
        String id = e.optString("id", ""), goal = e.optString("goal", ""), day = e.optString("day", ""), op = e.optString("op", "");
        if (id.isEmpty() || id.length() > 100 || !(e.optDouble("at", 0) > 0)) return false;
        if (!goal.matches("[A-Za-z0-9_-]{1,40}") || !day.matches("\\d{4}-\\d{2}-\\d{2}")) return false;
        if ("tick".equals(op)) return true;
        if (!"plus".equals(op)) return false;
        Object d = e.opt("delta");
        if (!(d instanceof Number)) return false;
        double dv = ((Number) d).doubleValue();
        return dv == Math.rint(dv) && dv > 0 && dv <= 1000;
    }

    /** Null when there is no goals part (Zad not opened since this version, goals off) or it doesn't cover today. */
    static GoalsModel build(String snapshotJson, long nowMs, int shown) throws Exception {
        return build(snapshotJson, nowMs, shown, null);
    }

    /** As goalsWidgetModel(snap, nowMs, { shown, queue }). */
    static GoalsModel build(String snapshotJson, long nowMs, int shown, JSONArray queue) throws Exception {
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
        // the unmerged queue's taps on today, by goal (queuedOn)
        Set<String> merged = new HashSet<>();
        JSONArray ma = gs.optJSONArray("merged");
        for (int i = 0; ma != null && i < ma.length(); i++) merged.add(ma.optString(i, ""));
        Map<String, double[]> add = new HashMap<>(); // id → { plus steps, ticked (1) }
        for (int i = 0; queue != null && i < queue.length(); i++) {
            JSONObject e = queue.optJSONObject(i);
            if (!validEntry(e) || merged.contains(e.optString("id")) || !today.equals(e.optString("day"))) continue;
            double[] q = add.get(e.optString("goal"));
            if (q == null) { q = new double[2]; add.put(e.optString("goal"), q); }
            if ("plus".equals(e.optString("op"))) q[0] += e.optDouble("delta", 0); else q[1] = 1;
        }
        m.full = WidgetStore.glFull(queue);
        JSONArray list = day.optJSONArray("items");
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject x = list.optJSONObject(i);
            if (x == null) continue;
            Item it = new Item();
            it.id = x.optString("id", "");
            it.name = x.optString("name", "");
            it.amt = x.optString("amt", "");
            it.state = x.optString("state", "open");
            it.line = x.optString("line", "");
            it.frac = Math.max(0, Math.min(1, x.optDouble("frac", 0)));
            JSONObject h = x.optJSONObject("hand");
            if (h != null) {
                Hand hd = new Hand();
                hd.op = "tick".equals(h.optString("op")) ? "tick" : "plus";
                hd.step = Math.max(1, h.optInt("step", 1));
                hd.v = h.optDouble("v", 0); hd.n = h.optDouble("n", 0); hd.s = h.optDouble("s", 0);
                hd.on = h.optBoolean("on", false);
                hd.at = h.optString("at", ""); hd.lt = h.optString("lt", ""); hd.lbl = h.optString("lbl", "+1"); hd.aria = h.optString("aria", "");
                it.hand = hd;
                boolean wasDone = !"open".equals(it.state);
                if (overlay(it, add.get(it.id))) m.done += (!"open".equals(it.state) ? 1 : 0) - (wasDone ? 1 : 0);
            }
            if (m.items.size() < shown) {
                it.btn = !m.full && it.hand != null && ("plus".equals(it.hand.op) || !it.hand.on) ? it.hand.op : null;
                m.items.add(it);
            }
        }
        m.more = Math.max(0, m.of - m.items.size());
        m.head = m.full ? m.label("full") : fill(fill(m.label("doneOf"), "a", m.done), "b", m.of);
        m.frac = (double) m.done / m.of;
        m.count = m.done + "/" + m.of;
        return m;
    }

    /** overlaid (src/goals-widget.js): the queued taps laid over the row. Returns whether it changed. */
    private static boolean overlay(Item it, double[] q) {
        Hand h = it.hand;
        if (h == null || q == null) return false;
        double v;
        if ("plus".equals(h.op) && q[0] > 0) v = h.v + q[0];
        else if ("tick".equals(h.op) && q[1] > 0 && !h.on) { v = h.v + 1; h.on = true; }
        else return false;
        it.state = h.n > 0 && v >= h.n ? (h.s > 0 && v >= h.s ? "ex" : "met") : "open";
        it.amt = h.at.isEmpty() ? "" : h.at.replace("{v}", num(v));
        it.frac = r2(h.n > 0 ? v / h.n : 0);
        it.line = h.lt.replace("{v}", num(v));
        h.v = v;
        return true;
    }

    /**
     * glTapEntry (src/goals-widget.js): the entry a tap on goal `goalId`'s button queues, or null (no snapshot for today,
     * the goal not shown with a button now, the queue full).
     */
    static JSONObject tapEntry(String snapshotJson, JSONArray queue, long nowMs, String goalId) {
        try {
            GoalsModel m = build(snapshotJson, nowMs, MAX, queue);
            if (m == null || m.message != null || goalId == null) return null;
            for (Item it : m.items) {
                if (!goalId.equals(it.id) || it.btn == null) continue;
                JSONObject e = new JSONObject();
                e.put("id", UUID.randomUUID().toString());
                e.put("kind", "goal");
                e.put("goal", goalId);
                e.put("op", it.btn);
                e.put("delta", "plus".equals(it.btn) ? it.hand.step : 1);
                e.put("day", keyOf(nowMs));
                e.put("at", nowMs);
                e.put("src", "widget");
                return e;
            }
        } catch (Exception ignored) { /* nothing queued */ }
        return null;
    }

    /** The first goal not done yet (the small widget's line), or null. */
    Item firstOpen() {
        for (Item it : items) if (!it.done()) return it;
        return null;
    }
}

package com.zad.app.widget;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The tasbīḥ +1 outside the app: a line-by-line port of src/tasbih-widget.js (tbState, tasbihWidgetModel, tbTapEntry,
 * tbUndoEntry, tbSwitchEntry, tbRing) and of positionOf in src/tasbih.js. tests/tasbih-widget.test.js specifies them.
 * It reads snapshot.tasbih (the app writes it with the prayer snapshot) and lays the unmerged queue
 * (WidgetStore "tasbihQueue") over it, so a +1 shows at once without the app.
 * Queue entries: { id, kind: "tb", def, unit, delta: 1|-1, day, at, src } and { id, kind: "tbsel", def, step: null, at, src }.
 */
final class TasbihModel {
    static final class Step { String unit, name; int target; int rounds; }
    static final class Def { String id, name; boolean free; final List<Step> steps = new ArrayList<>(); }
    static final class Window { String key; long until; final Map<String, Integer> counts = new HashMap<>(); boolean stale; }

    /** snapshot.tasbih, parsed. */
    static final class Snap {
        final List<Def> defs = new ArrayList<>();
        final List<Window> days = new ArrayList<>();
        final Set<String> merged = new HashSet<>();
        final Map<String, String> labels = new HashMap<>(DEFAULT_LABELS);
        String cur, vibrate = "every", sessionKey;
        Integer step;
        boolean hidden, notify;
        long session;

        Def find(String id) {
            for (Def d : defs) if (d.id.equals(id)) return d;
            return null;
        }
        String label(String k) {
            String v = labels.get(k);
            return v == null || v.isEmpty() ? DEFAULT_LABELS.getOrDefault(k, k) : v;
        }
    }

    /** positionOf (src/tasbih.js). target 0 is a free count. */
    static final class Pos { int sets, step, n, total, target, round, rounds, inRound, stepsDone; boolean free; }

    static final class State { String key; Map<String, Integer> counts; Def def; Integer prefer; }

    /** A +1: the entry to queue and what it did ("tick" | "round" | "step" | "set"). */
    static final class Tap { JSONObject entry; String event; }

    static final Map<String, String> DEFAULT_LABELS = new HashMap<>();
    static {
        DEFAULT_LABELS.put("generic", "Tasbīḥ");
        DEFAULT_LABELS.put("of", "of {t}");
        DEFAULT_LABELS.put("ofRound", "of {t} · round {r} of {rs}");
        DEFAULT_LABELS.put("counted", "counted");
        DEFAULT_LABELS.put("stepOf", "{a} of {b}");
        DEFAULT_LABELS.put("roundOf", "Round {r} of {rs}");
        DEFAULT_LABELS.put("plus", "+1");
        DEFAULT_LABELS.put("undo", "Undo");
        DEFAULT_LABELS.put("stop", "Stop");
        DEFAULT_LABELS.put("next", "Next dhikr");
        DEFAULT_LABELS.put("countOne", "Count one");
        DEFAULT_LABELS.put("undoOne", "Undo one");
        DEFAULT_LABELS.put("open", "Open Zad to use the counter");
        DEFAULT_LABELS.put("full", "Open Zad to keep counting"); // the queue is full (WidgetStore.MAX_TB)
    }

    // ---------- the model's fields (tasbihWidgetModel) ----------
    String key, id, name, dhikr, kicker, countLabel, title, vibrate;
    int count, target, n, total, step, steps, round, rounds, sets;
    /** full: the queue is full, so taps are refused until the app merges it (the widget says label "full"). */
    boolean free, hidden, notify, full;
    int ringN, ringOn;
    int[] ringSeps;
    double progress;
    Snap snap;

    private TasbihModel() {}

    /** snapshot.tasbih from the stored snapshot JSON, or null (none, the Adhkār tool hidden, or unreadable). */
    static Snap parse(String snapshotJson) {
        if (snapshotJson == null) return null;
        try {
            JSONObject t = new JSONObject(snapshotJson).optJSONObject("tasbih");
            if (t == null || t.optInt("v", 0) != 1) return null;
            Snap s = new Snap();
            JSONArray defs = t.optJSONArray("defs");
            for (int i = 0; defs != null && i < defs.length(); i++) {
                JSONObject o = defs.optJSONObject(i);
                if (o == null) continue;
                Def d = new Def();
                d.id = o.optString("id", "");
                d.name = o.optString("name", "");
                d.free = o.optBoolean("free", false);
                JSONArray st = o.optJSONArray("steps");
                for (int j = 0; st != null && j < st.length(); j++) {
                    JSONObject so = st.optJSONObject(j);
                    if (so == null) continue;
                    Step x = new Step();
                    x.unit = so.optString("unit", "");
                    x.name = so.isNull("name") ? null : so.optString("name", null);
                    x.target = so.isNull("target") ? 0 : Math.max(0, so.optInt("target", 0));
                    x.rounds = Math.max(1, so.optInt("rounds", 1));
                    d.steps.add(x);
                }
                if (d.id.isEmpty() || d.steps.isEmpty()) continue;
                // A step without a positive target: the whole tasbīḥ counts freely on its first step (as the app sends it
                // and iOS reads it), not dropped
                if (!d.free) for (Step x : d.steps) if (x.target <= 0) d.free = true;
                s.defs.add(d);
            }
            if (s.defs.isEmpty()) return null;
            JSONArray days = t.optJSONArray("days");
            for (int i = 0; days != null && i < days.length(); i++) {
                JSONObject o = days.optJSONObject(i);
                if (o == null) continue;
                Window w = new Window();
                w.key = o.optString("key", "");
                w.until = o.optLong("until", 0);
                JSONObject c = o.optJSONObject("counts");
                if (c != null) for (Iterator<String> it = c.keys(); it.hasNext(); ) {
                    String u = it.next();
                    int v = c.optInt(u, 0);
                    if (v > 0) w.counts.put(u, v);
                }
                if (w.key.matches("\\d{4}-\\d{2}-\\d{2}")) s.days.add(w);
            }
            JSONArray merged = t.optJSONArray("merged");
            for (int i = 0; merged != null && i < merged.length(); i++) { String m = merged.optString(i, null); if (m != null) s.merged.add(m); }
            JSONObject l = t.optJSONObject("labels");
            if (l != null) for (Iterator<String> it = l.keys(); it.hasNext(); ) { String k = it.next(); s.labels.put(k, l.optString(k)); }
            s.cur = t.optString("cur", "");
            s.step = t.isNull("step") || !t.has("step") ? null : t.optInt("step");
            s.hidden = t.optBoolean("hidden", false);
            s.vibrate = t.optString("vibrate", "every");
            s.notify = t.optBoolean("notify", false);
            s.session = t.optLong("session", 0);
            s.sessionKey = t.isNull("sessionKey") ? null : t.optString("sessionKey", null);
            return s;
        } catch (Exception e) {
            return null;
        }
    }

    /** The merged ids of a snapshot JSON (WidgetStore drops them from the queue as it stores the snapshot). */
    static Set<String> mergedIds(String snapshotJson) {
        Set<String> out = new HashSet<>();
        try {
            JSONObject t = new JSONObject(snapshotJson).optJSONObject("tasbih");
            JSONArray m = t == null ? null : t.optJSONArray("merged");
            for (int i = 0; m != null && i < m.length(); i++) { String id = m.optString(i, null); if (id != null) out.add(id); }
        } catch (Exception ignored) { /* none */ }
        return out;
    }

    // ---------- the logic ----------

    static boolean validEntry(JSONObject e) {
        if (e == null) return false;
        String id = e.optString("id", ""), def = e.optString("def", "");
        if (id.isEmpty() || id.length() > 100 || def.isEmpty() || def.length() > 40 || e.optLong("at", 0) <= 0) return false;
        String kind = e.optString("kind", "");
        if ("tbsel".equals(kind)) {
            // step: null (none) or a whole number 0..9, as validTbEntry (src/tasbih-widget.js)
            Object step = e.opt("step");
            if (step == null || step == JSONObject.NULL) return true;
            if (!(step instanceof Number)) return false;
            double v = ((Number) step).doubleValue();
            return v == Math.floor(v) && v >= 0 && v < 10;
        }
        if (!"tb".equals(kind)) return false;
        int delta = e.optInt("delta", 0);
        String unit = e.optString("unit", "");
        return !unit.isEmpty() && unit.length() <= 40 && (delta == 1 || delta == -1) && e.optString("day", "").matches("\\d{4}-\\d{2}-\\d{2}");
    }

    /** tbWindow: the first tasbīḥ day not over yet, else (stale, no counts) tbFallback. */
    static Window window(Snap s, long now) {
        for (Window w : s.days) if (now < w.until) return w;
        Window w = new Window();
        w.stale = true;
        Window last = s.days.isEmpty() ? null : s.days.get(s.days.size() - 1);
        if (last == null || last.until <= 0) {
            w.key = WidgetModel.dayKey(now);
            w.until = Long.MAX_VALUE;
            return w;
        }
        // tbFallback: past the snapshot's last day, still before Fajr is the day before, with Fajr at the time of day of
        // the last known one (the last window's end), so a count at 3 am never lands on the new calendar day
        Calendar f = Calendar.getInstance();
        f.setTimeInMillis(last.until);
        Calendar fajr = Calendar.getInstance();
        fajr.setTimeInMillis(now);
        fajr.set(Calendar.HOUR_OF_DAY, f.get(Calendar.HOUR_OF_DAY));
        fajr.set(Calendar.MINUTE, f.get(Calendar.MINUTE));
        fajr.set(Calendar.SECOND, f.get(Calendar.SECOND));
        fajr.set(Calendar.MILLISECOND, f.get(Calendar.MILLISECOND));
        long today = fajr.getTimeInMillis();
        if (now < today) {
            Calendar y = Calendar.getInstance();
            y.setTimeInMillis(now);
            y.add(Calendar.DAY_OF_MONTH, -1);
            w.key = WidgetModel.dayKey(y.getTimeInMillis());
            w.until = today;
        } else {
            w.key = WidgetModel.dayKey(now);
            fajr.add(Calendar.DAY_OF_MONTH, 1);
            w.until = fajr.getTimeInMillis();
        }
        return w;
    }

    static Pos positionOf(Def def, Map<String, Integer> counts, Integer prefer) {
        int k = def.steps.size();
        int[] c = new int[k];
        for (int i = 0; i < k; i++) { Integer v = counts.get(def.steps.get(i).unit); c[i] = v == null ? 0 : Math.max(0, v); }
        Pos p = new Pos();
        if (def.free) {
            p.n = c[0]; p.rounds = 1; p.inRound = c[0]; p.free = true;
            return p;
        }
        long[] T = new long[k];
        long sets = Long.MAX_VALUE;
        for (int i = 0; i < k; i++) { Step s = def.steps.get(i); T[i] = (long) s.target * s.rounds; sets = Math.min(sets, c[i] / T[i]); }
        int step = -1;
        if (prefer != null && prefer >= 0 && prefer < k && c[prefer] < (sets + 1) * T[prefer]) step = prefer;
        else for (int i = 0; i < k; i++) if (c[i] < (sets + 1) * T[i]) { step = i; break; }
        if (step < 0) step = 0;
        Step s = def.steps.get(step);
        int n = (int) (c[step] - sets * T[step]);
        int done = 0;
        for (int i = 0; i < k; i++) if (!(c[i] < (sets + 1) * T[i])) done++;
        p.sets = (int) sets; p.step = step; p.n = n; p.total = (int) T[step]; p.target = s.target;
        p.round = n / s.target; p.rounds = s.rounds; p.inRound = n % s.target; p.stepsDone = done;
        return p;
    }

    private static boolean preferDone(Def def, Map<String, Integer> counts, Integer prefer, String unit) {
        return prefer != null && def != null && prefer >= 0 && prefer < def.steps.size()
            && def.steps.get(prefer).unit.equals(unit) && positionOf(def, counts, prefer).step != prefer;
    }

    /** tbState: the snapshot with the unmerged queue laid over it. */
    static State state(Snap s, JSONArray queue, long now) {
        Window w = window(s, now);
        State st = new State();
        st.key = w.key;
        st.counts = new HashMap<>(w.counts);
        String cur = s.find(s.cur) != null ? s.cur : s.defs.get(0).id;
        Integer prefer = s.step;
        List<JSONObject> list = new ArrayList<>();
        for (int i = 0; queue != null && i < queue.length(); i++) {
            JSONObject e = queue.optJSONObject(i);
            if (validEntry(e) && !s.merged.contains(e.optString("id"))) list.add(e);
        }
        Collections.sort(list, (a, b) -> {
            int c = Long.compare(a.optLong("at"), b.optLong("at"));
            return c != 0 ? c : a.optString("id").compareTo(b.optString("id"));
        });
        for (JSONObject e : list) {
            String def = e.optString("def");
            if ("tbsel".equals(e.optString("kind"))) {
                if (s.find(def) != null) { cur = def; prefer = e.isNull("step") || !e.has("step") ? null : e.optInt("step"); }
                continue;
            }
            if (!w.key.equals(e.optString("day"))) continue;
            String unit = e.optString("unit");
            int delta = e.optInt("delta"), had = st.counts.containsKey(unit) ? st.counts.get(unit) : 0;
            if (delta < 0 && had == 0) continue;
            st.counts.put(unit, Math.max(0, had + delta));
            if (def.equals(cur) && delta > 0 && preferDone(s.find(cur), st.counts, prefer, unit)) prefer = null;
        }
        st.def = s.find(cur);
        st.prefer = prefer;
        return st;
    }

    private static String fill(String t, Object... kv) {
        String out = t;
        for (int i = 0; i + 1 < kv.length; i += 2) out = out.replace("{" + kv[i] + "}", String.valueOf(kv[i + 1]));
        return out;
    }

    static String num(int n) { return String.format(Locale.US, "%,d", n); }

    /** tasbihWidgetModel: what the widget and the notification show, or null (no usable snapshot: "Open Zad"). */
    static TasbihModel build(Snap s, JSONArray queue, long now, long stoppedAt) {
        if (s == null || s.defs.isEmpty()) return null;
        State st = state(s, queue, now);
        Def def = st.def;
        Pos p = positionOf(def, st.counts, st.prefer);
        Step step = def.steps.get(p.step);
        TasbihModel m = new TasbihModel();
        m.snap = s;
        m.key = st.key;
        m.id = def.id;
        m.hidden = s.hidden;
        m.name = s.hidden ? s.label("generic") : def.name;
        m.dhikr = s.hidden ? s.label("generic") : (step.name != null ? step.name : def.name);
        if (def.steps.size() > 1) {
            String of = fill(s.label("stepOf"), "a", p.step + 1, "b", def.steps.size());
            m.kicker = s.hidden ? of : def.name + " · " + of;
        } else if (!def.free && p.rounds > 1) m.kicker = fill(s.label("roundOf"), "r", p.round + 1, "rs", p.rounds);
        m.free = def.free;
        m.count = def.free ? p.n : p.inRound;
        m.target = def.free ? 0 : p.target;
        m.countLabel = def.free ? s.label("counted")
            : p.rounds > 1 ? fill(s.label("ofRound"), "t", num(p.target), "r", p.round + 1, "rs", p.rounds)
            : fill(s.label("of"), "t", num(p.target));
        m.title = def.free ? m.dhikr + " · " + num(m.count) : m.dhikr + " · " + num(m.count) + " / " + num(p.target);
        m.n = p.n; m.total = p.total; m.step = p.step; m.steps = def.steps.size(); m.round = p.round; m.rounds = p.rounds; m.sets = p.sets;
        // tbRing
        if (def.free) { m.ringN = 33; m.ringOn = p.n > 0 ? ((p.n - 1) % 33) + 1 : 0; m.ringSeps = new int[0]; }
        else if (p.target > 100) { m.ringN = 100; m.ringOn = (int) Math.floor(p.inRound * 100.0 / p.target); m.ringSeps = new int[0]; }
        else { m.ringN = p.target; m.ringOn = p.inRound; m.ringSeps = p.target == 100 ? new int[] { 32, 65 } : new int[0]; }
        m.progress = def.free ? 0 : (double) p.inRound / p.target;
        m.notify = s.notify && s.session > 0 && stoppedAt < s.session && st.key.equals(s.sessionKey);
        m.vibrate = "round".equals(s.vibrate) || "off".equals(s.vibrate) ? s.vibrate : "every";
        m.full = WidgetStore.tbFull(queue);
        return m;
    }

    private static JSONObject entry(String kind, String def, long now, String src) {
        JSONObject e = new JSONObject();
        try {
            e.put("id", UUID.randomUUID().toString());
            e.put("kind", kind);
            e.put("def", def);
            e.put("at", now);
            e.put("src", src);
        } catch (Exception ignored) { /* put on a fresh object can't fail */ }
        return e;
    }

    /** tbTapEntry. */
    static Tap tapEntry(Snap s, JSONArray queue, long now, String src) {
        if (s == null || s.defs.isEmpty()) return null;
        State st = state(s, queue, now);
        Def def = st.def;
        Pos before = positionOf(def, st.counts, st.prefer);
        String unit = def.steps.get(before.step).unit;
        JSONObject e = entry("tb", def.id, now, src);
        try { e.put("unit", unit); e.put("delta", 1); e.put("day", st.key); } catch (Exception ignored) { /* can't fail */ }
        Map<String, Integer> counts = new HashMap<>(st.counts);
        counts.put(unit, (counts.containsKey(unit) ? counts.get(unit) : 0) + 1);
        Pos after = positionOf(def, counts, preferDone(def, counts, st.prefer, unit) ? null : st.prefer);
        Tap t = new Tap();
        t.entry = e;
        t.event = "tick";
        if (!def.free) {
            if (after.sets > before.sets) t.event = "set";
            else if (before.n + 1 >= before.total) t.event = "step";
            else if ((before.inRound + 1) % before.target == 0) t.event = "round";
        }
        return t;
    }

    /** tbUndoEntry: null when there is nothing to undo. */
    static JSONObject undoEntry(Snap s, JSONArray queue, long now, String src) {
        if (s == null || s.defs.isEmpty()) return null;
        State st = state(s, queue, now);
        Def def = st.def;
        Pos p = positionOf(def, st.counts, st.prefer);
        int k = def.steps.size();
        for (int back = 0; back <= k; back++) {
            int i = (p.step - back + k * 2) % k;
            String u = def.steps.get(i).unit;
            int have = st.counts.containsKey(u) ? st.counts.get(u) : 0;
            if (back == 0 ? p.n > 0 : have > 0) {
                JSONObject e = entry("tb", def.id, now, src);
                try { e.put("unit", u); e.put("delta", -1); e.put("day", st.key); } catch (Exception ignored) { /* can't fail */ }
                return e;
            }
        }
        return null;
    }

    /** tbSwitchEntry: the next tasbīḥ in list order. */
    static JSONObject switchEntry(Snap s, JSONArray queue, long now, String src) {
        if (s == null || s.defs.isEmpty()) return null;
        State st = state(s, queue, now);
        int i = s.defs.indexOf(st.def);
        JSONObject e = entry("tbsel", s.defs.get((i + 1) % s.defs.size()).id, now, src);
        try { e.put("step", JSONObject.NULL); } catch (Exception ignored) { /* can't fail */ }
        return e;
    }
}

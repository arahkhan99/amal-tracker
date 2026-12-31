package com.zad.app.widget;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Shared storage for the widgets, the Quick Settings tile and the ongoing "Now" notification
 * (SharedPreferences "zad_widgets"):
 * - "snapshot": the JSON the app writes (src/widgets.js buildSnapshot).
 * - "pendingLogs": the one-tap queue, a JSON array of
 *   { id, date: "YYYY-MM-DD", prayer: "Fajr|Dhuhr|Asr|Maghrib|Isha", status: "congregation"|"ontime"|"remember"|"undo",
 *     at: epoch ms, src: "widget"|"notif"|"tile"|"ongoing" },
 *   or a sunnah chip ticked or cleared: { id, date, prayer, status: "sunnah", chip: "asr-b4" | "witr", on: bool, at, src }.
 *   The app merges it on open and resume (src/pending.js) and clears what it handled (ZadWidgets.clearPending).
 *   The same format is used on iPhone.
 * - "tasbihQueue": the tasbīḥ +1 / Undo / ⇄ from the tasbīḥ widget and the counting notification (src/tasbih-widget.js):
 *   { id, kind: "tb", def, unit, delta: 1|-1, day, at, src } or { id, kind: "tbsel", def, step: null, at, src }. A queue
 *   of its own (a long count can't push prayer logs out); getPending returns it as `tasbih`, clearPending clears ids
 *   from both. Storing a snapshot drops the ids its tasbih.merged lists (the app has counted them), in the same step.
 * - "tasbihStopped": when the counting notification was last stopped (Stop, swiped away, or a set finished outside
 *   the app); it shows again once the app counts after that (TasbihModel notify).
 * (Up to Dec 2026 a "lastTap" entry drove a "ʿAsr logged ✓ · Undo" step; nothing reads it any more.)
 */
public final class WidgetStore {
    public static final String PREFS = "zad_widgets";
    public static final String KEY = "snapshot";
    public static final String KEY_PENDING = "pendingLogs";
    public static final String KEY_TB = "tasbihQueue";
    static final String KEY_TB_STOPPED = "tasbihStopped";
    /** A long count with the app never opened keeps its newest entries (several sets of 1,000 fit). */
    static final int MAX_TB = 3000;
    /** A runaway queue (the app never opened for months) keeps its newest entries. */
    static final int MAX_PENDING = 500;
    private static final Object LOCK = new Object();

    private WidgetStore() {}

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static void write(Context c, String json) {
        java.util.Set<String> merged = TasbihModel.mergedIds(json);
        if (merged.isEmpty()) { prefs(c).edit().putString(KEY, json).apply(); return; }
        // The tasbīḥ entries this snapshot already counts leave the queue in the same write, so the widget never
        // lays them over a snapshot that has them (counted twice) nor shows a snapshot without them (counted none)
        synchronized (LOCK) {
            prefs(c).edit().putString(KEY, json).putString(KEY_TB, without(tasbihQueue(c), merged).toString()).commit();
        }
    }

    public static String read(Context c) {
        return prefs(c).getString(KEY, null);
    }

    /**
     * Reset all data (ZadWidgetsPlugin.clear, src/reset.js): remove the snapshot, the one-tap queue and the reminder
     * map, so the widgets, the tile and the Now notification show the not-set-up state until the app writes again.
     */
    public static void clearAll(Context c) {
        synchronized (LOCK) {
            prefs(c).edit().remove(KEY).remove(KEY_PENDING).remove(KEY_TB).remove(KEY_TB_STOPPED).remove(ReminderCanceller.KEY).commit();
        }
    }

    /* ---------- the one-tap queue ---------- */

    public static JSONArray pending(Context c) {
        try {
            return new JSONArray(prefs(c).getString(KEY_PENDING, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    /** Append an entry; returns it. */
    public static JSONObject append(Context c, String date, String prayer, String status, String src, long at) {
        return append(c, date, prayer, status, src, at, null, false);
    }

    /** Append an entry; chip (a sunnah chip id, or "witr") with on for status "sunnah". Returns it. */
    public static JSONObject append(Context c, String date, String prayer, String status, String src, long at, String chip, boolean on) {
        JSONObject e = new JSONObject();
        try {
            e.put("id", UUID.randomUUID().toString());
            e.put("date", date);
            e.put("prayer", prayer);
            e.put("status", status);
            e.put("at", at);
            e.put("src", src);
            if (chip != null) { e.put("chip", chip); e.put("on", on); }
        } catch (Exception ignored) { /* put on a fresh object can't fail */ }
        synchronized (LOCK) {
            JSONArray all = pending(c);
            all.put(e);
            JSONArray keep = all;
            if (all.length() > MAX_PENDING) {
                keep = new JSONArray();
                for (int i = all.length() - MAX_PENDING; i < all.length(); i++) keep.put(all.opt(i));
            }
            prefs(c).edit().putString(KEY_PENDING, keep.toString()).commit();
        }
        return e;
    }

    /**
     * Append an entry with a fixed id (a reminder's button: src/notify.js actionEntry's id) unless one with that id is
     * already queued. Returns whether it is queued now (true also when it already was).
     */
    public static boolean appendOnce(Context c, String id, String date, String prayer, String status, String src, long at) {
        synchronized (LOCK) {
            JSONArray all = pending(c);
            for (int i = 0; i < all.length(); i++) {
                JSONObject e = all.optJSONObject(i);
                if (e != null && id.equals(e.optString("id", ""))) return true;
            }
            JSONObject e = new JSONObject();
            try {
                e.put("id", id);
                e.put("date", date);
                e.put("prayer", prayer);
                e.put("status", status);
                e.put("at", at);
                e.put("src", src);
            } catch (Exception ignored) { /* put on a fresh object can't fail */ }
            all.put(e);
            JSONArray keep = all;
            if (all.length() > MAX_PENDING) {
                keep = new JSONArray();
                for (int i = all.length() - MAX_PENDING; i < all.length(); i++) keep.put(all.opt(i));
            }
            prefs(c).edit().putString(KEY_PENDING, keep.toString()).commit();
            return true;
        }
    }

    /** Remove the entries with these ids, and anything malformed (no id), from both queues. */
    public static void clearPending(Context c, Set<String> ids) {
        synchronized (LOCK) {
            prefs(c).edit().putString(KEY_PENDING, without(pending(c), ids).toString())
                .putString(KEY_TB, without(tasbihQueue(c), ids).toString()).commit();
        }
    }

    private static JSONArray without(JSONArray all, Set<String> ids) {
        JSONArray keep = new JSONArray();
        for (int i = 0; i < all.length(); i++) {
            JSONObject e = all.optJSONObject(i);
            if (e == null) continue;
            String id = e.optString("id", "");
            if (id.isEmpty() || ids.contains(id)) continue;
            keep.put(e);
        }
        return keep;
    }

    /* ---------- the tasbīḥ queue ---------- */

    public static JSONArray tasbihQueue(Context c) {
        try {
            return new JSONArray(prefs(c).getString(KEY_TB, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    /** Works out the entry to queue from the queue as it is (under the lock), or null for none. */
    interface TbDecide { JSONObject decide(JSONArray queue); }

    /** Locked read-modify-write of the tasbīḥ queue; returns the entry appended, or null. */
    static JSONObject appendTb(Context c, TbDecide d) {
        synchronized (LOCK) {
            JSONArray all = tasbihQueue(c);
            JSONObject e = d.decide(all);
            if (e == null) return null;
            all.put(e);
            JSONArray keep = all;
            if (all.length() > MAX_TB) {
                keep = new JSONArray();
                for (int i = all.length() - MAX_TB; i < all.length(); i++) keep.put(all.opt(i));
            }
            prefs(c).edit().putString(KEY_TB, keep.toString()).commit();
            return e;
        }
    }

    static long tbStopped(Context c) { return prefs(c).getLong(KEY_TB_STOPPED, 0); }
    static void setTbStopped(Context c, long at) { prefs(c).edit().putLong(KEY_TB_STOPPED, at).apply(); }
}

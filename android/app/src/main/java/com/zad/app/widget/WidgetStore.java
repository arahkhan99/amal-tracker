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
 * (Up to Dec 2026 a "lastTap" entry drove a "ʿAsr logged ✓ · Undo" step; nothing reads it any more.)
 */
public final class WidgetStore {
    public static final String PREFS = "zad_widgets";
    public static final String KEY = "snapshot";
    public static final String KEY_PENDING = "pendingLogs";
    /** A runaway queue (the app never opened for months) keeps its newest entries. */
    static final int MAX_PENDING = 500;
    private static final Object LOCK = new Object();

    private WidgetStore() {}

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static void write(Context c, String json) {
        prefs(c).edit().putString(KEY, json).apply();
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
            prefs(c).edit().remove(KEY).remove(KEY_PENDING).remove(ReminderCanceller.KEY).commit();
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

    /** Remove the entries with these ids, and anything malformed (no id). */
    public static void clearPending(Context c, Set<String> ids) {
        synchronized (LOCK) {
            JSONArray all = pending(c), keep = new JSONArray();
            for (int i = 0; i < all.length(); i++) {
                JSONObject e = all.optJSONObject(i);
                if (e == null) continue;
                String id = e.optString("id", "");
                if (id.isEmpty() || ids.contains(id)) continue;
                keep.put(e);
            }
            prefs(c).edit().putString(KEY_PENDING, keep.toString()).commit();
        }
    }
}

package com.zad.app.widget;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import com.zad.app.MainActivity;
import com.zad.app.R;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * App-icon shortcuts (long-press Zad's icon): "Log ʿAsr", "Qibla", "Continue reading", "Make-ups".
 * The app sends the list (src/shortcuts.js shortcutItems → ZadWidgets.setShortcuts) whenever it changes; it is kept in
 * the widgets' SharedPreferences ("shortcuts", a JSON array of { id, short, long, url, icon }) and published as dynamic
 * shortcuts. The first one names the prayer whose time is in and isn't logged yet, so it changes at prayer boundaries
 * while the app is closed: WidgetUpdater.updateAll (the widgets' boundary tick, and every snapshot write) calls
 * update(), which works it out again from the same snapshot with WidgetModel (the port of src/widgets.js widgetModel:
 * mode "now", action "log"; src/shortcuts.js logShortcut is the reference) and the unmerged one-tap queue.
 * Each shortcut opens a zad:// link in MainActivity (src/widget-bridge.js handles it).
 * Android limits how often a background app may call setDynamicShortcuts (review D), so each shortcut that changed
 * since the last publish ("shortcutsSig", one line per shortcut) is pushed on its own (pushDynamicShortcut, not
 * rate-limited on Android 11+), and any no longer in the list is removed.
 */
public final class ZadShortcuts {
    private static final String TAG = "ZadShortcuts";
    static final String KEY = "shortcuts";
    static final String KEY_SIG = "shortcutsSig";

    private ZadShortcuts() {}

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(WidgetStore.PREFS, Context.MODE_PRIVATE);
    }

    /** Store the list the app sent ("[]" removes them all), then publish. */
    public static void set(Context c, String json) {
        prefs(c).edit().putString(KEY, json == null ? "[]" : json).apply();
        update(c);
    }

    /** Whether there are shortcuts to keep up to date (the boundary tick keeps running for them). */
    public static boolean active(Context c) {
        String json = prefs(c).getString(KEY, null);
        return json != null && json.length() > 2;
    }

    /** Publish the stored list with the first ("log") shortcut worked out for now. */
    public static void update(Context c) {
        try {
            String json = prefs(c).getString(KEY, null);
            if (json == null) return; // the app hasn't sent any yet: leave whatever is there
            JSONArray items = new JSONArray(json);
            long now = System.currentTimeMillis();
            WidgetModel model = null;
            try { model = WidgetModel.build(c, now, true); } catch (Exception e) { /* no usable snapshot: "Log a prayer" */ }
            List<ShortcutInfoCompat> list = new ArrayList<>();
            List<String> lines = new ArrayList<>(); // each shortcut's line of the signature (its rank first)
            StringBuilder sig = new StringBuilder();
            int max = Math.max(1, ShortcutManagerCompat.getMaxShortcutCountPerActivity(c));
            for (int i = 0; i < items.length() && list.size() < max; i++) {
                JSONObject o = items.optJSONObject(i);
                if (o == null) continue;
                String id = o.optString("id", ""), shortLabel = o.optString("short", ""), longLabel = o.optString("long", "");
                String url = o.optString("url", ""), icon = o.optString("icon", id);
                if ("log".equals(id)) {
                    if (model != null && "now".equals(model.mode) && "log".equals(model.action)) {
                        shortLabel = longLabel = model.label("logTile", model.focusName, null);
                        url = "zad://log?p=" + Uri.encode(model.focusP) + "&d=" + Uri.encode(model.focusDate);
                    } else if (model != null) {
                        shortLabel = label(model, "logAnyShort", "Log prayer");
                        longLabel = label(model, "logAny", "Log a prayer");
                        url = "zad://today";
                    } // no snapshot for today: keep what the app sent
                }
                if (id.isEmpty() || shortLabel.isEmpty() || !url.startsWith("zad://")) continue;
                if (longLabel.isEmpty()) longLabel = shortLabel;
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url), c, MainActivity.class);
                list.add(new ShortcutInfoCompat.Builder(c, id)
                    .setShortLabel(shortLabel)
                    .setLongLabel(longLabel)
                    .setIcon(IconCompat.createWithResource(c, iconRes(icon)))
                    .setIntent(intent)
                    .setRank(list.size())
                    .build());
                String line = (list.size() - 1) + "|" + id + "|" + shortLabel + "|" + longLabel + "|" + url + "|" + icon;
                lines.add(line);
                sig.append(line).append('\n');
            }
            String s = sig.toString();
            String prev = prefs(c).getString(KEY_SIG, null);
            if (s.equals(prev)) return;
            if (list.isEmpty()) {
                removeAll(c);
            } else {
                // Android 7.1-10: pushDynamicShortcut adds through the rate-limited call and drops it silently when
                // limited, so wait for the next boundary (the signature isn't saved, so it is tried again)
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R && ShortcutManagerCompat.isRateLimitingActive(c)) {
                    Log.w(TAG, "shortcuts not updated (rate limited)");
                    return;
                }
                Set<String> before = new HashSet<>(prev == null ? Collections.<String>emptyList() : Arrays.asList(prev.split("\n")));
                Set<String> ids = new HashSet<>();
                for (int i = 0; i < list.size(); i++) {
                    ids.add(list.get(i).getId());
                    if (!before.contains(lines.get(i))) ShortcutManagerCompat.pushDynamicShortcut(c, list.get(i));
                }
                List<String> gone = new ArrayList<>();
                for (ShortcutInfoCompat x : ShortcutManagerCompat.getDynamicShortcuts(c)) if (!ids.contains(x.getId())) gone.add(x.getId());
                if (!gone.isEmpty()) ShortcutManagerCompat.removeDynamicShortcuts(c, gone);
            }
            prefs(c).edit().putString(KEY_SIG, s).apply();
        } catch (Exception e) {
            Log.w(TAG, "shortcuts update failed", e);
        }
    }

    /** A snapshot label, or the fallback when the snapshot predates it. */
    private static String label(WidgetModel m, String key, String fallback) {
        String v = m.labels.get(key);
        return v == null || v.isEmpty() ? fallback : v;
    }

    private static boolean removeAll(Context c) {
        ShortcutManagerCompat.removeAllDynamicShortcuts(c);
        return true;
    }

    private static int iconRes(String icon) {
        switch (icon) {
            case "qibla": return R.drawable.zs_qibla;
            case "read": return R.drawable.zs_read;
            case "makeups": return R.drawable.zs_makeups;
            default: return R.drawable.zs_log;
        }
    }
}

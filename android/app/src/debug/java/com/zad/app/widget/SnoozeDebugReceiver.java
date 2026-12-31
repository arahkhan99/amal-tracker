package com.zad.app.widget;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import com.capacitorjs.plugins.localnotifications.LocalNotification;
import com.capacitorjs.plugins.localnotifications.NotificationAction;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import com.getcapacitor.JSObject;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Debug builds only: post a test prayer reminder with the Snooze button a few seconds from now, as the app would.
 *   adb shell am broadcast -n com.zad.app/.widget.SnoozeDebugReceiver -a com.zad.app.debug.SNOOZE_TEST \
 *     [--es p Asr] [--ei in 5] [--ei endMin 60] [--el ms 30000] [--ez sister false] [--ez pre false] [--ei min 10]
 *     [--ez jumuah false]
 * adb shell am broadcast -n com.zad.app/.widget.SnoozeDebugReceiver -a com.zad.app.debug.SNOOZE_CANCEL [--es p Isha]
 *   (cancels today's reminders for that prayer through the reminder map, as a one-tap log does)
 * ms: a shorter snooze for testing (ReminderSnooze.KEY_DEBUG_MS, read only in debuggable builds); 0 clears it.
 * min: the snooze length the reminder is made with (5, 10, 15, 20 or 30: its button type and extra.snooze.ms, as
 *   src/notify.js pluginNotification). pre: the before-it-ends reminder (On time · Snooze). jumuah: a Friday Zuhr shown
 *   as Jumuʿah (p is then Dhuhr): Jumuʿah · Prayed Zuhr · Snooze on either reminder (src/notify.js ACTION_TYPES.j / js).
 */
public class SnoozeDebugReceiver extends BroadcastReceiver {
    private static final String[] PRAYERS = { "Fajr", "Dhuhr", "Asr", "Maghrib", "Isha" };
    private static final String[] NAMES = { "Fajr", "Zuhr", "ʿAsr", "Maghrib", "ʿIshāʾ" };

    @Override
    public void onReceive(Context context, Intent intent) {
        Context c = context.getApplicationContext();
        if ("com.zad.app.debug.SNOOZE_CANCEL".equals(intent.getAction())) {
            // What a one-tap log (widget, tile, Siri) does to that prayer's reminders: ReminderCanceller by the reminder map
            String p = intent.getStringExtra("p");
            ReminderCanceller.cancel(c, WidgetModel.dayKey(System.currentTimeMillis()), p == null ? "Isha" : p);
            return;
        }
        if (!"com.zad.app.debug.SNOOZE_TEST".equals(intent.getAction())) return;
        try {
            boolean jumuah = intent.getBooleanExtra("jumuah", false);
            String p = jumuah ? "Dhuhr" : intent.getStringExtra("p");
            int pi = Math.max(0, Arrays.asList(PRAYERS).indexOf(p == null ? "Asr" : p));
            p = PRAYERS[pi];
            String name = jumuah ? "Jumuʿah" : NAMES[pi];
            long now = System.currentTimeMillis();
            long at = now + intent.getIntExtra("in", 5) * 1000L;
            long end = now + intent.getIntExtra("endMin", 60) * 60_000L;
            boolean sister = intent.getBooleanExtra("sister", false), pre = intent.getBooleanExtra("pre", false);
            int min = intent.getIntExtra("min", 10);
            if (!Arrays.asList(5, 10, 15, 20, 30).contains(min)) min = 10;
            String sfx = min == 10 ? "" : Integer.toString(min); // src/notify.js snoozeTypes
            if (intent.hasExtra("ms")) {
                c.getSharedPreferences(WidgetStore.PREFS, Context.MODE_PRIVATE).edit().putLong(ReminderSnooze.KEY_DEBUG_MS, intent.getLongExtra("ms", 0)).apply();
            }
            String date = WidgetModel.dayKey(now);
            int sid = snoozeId(date, pi);
            int id = (pre ? 2000 : 1000) + pi;
            NotificationStorage storage = new NotificationStorage(c);
            ensureTypes(storage, min, sfx);

            JSONObject src = new JSONObject();
            src.put("id", id);
            src.put("title", pre ? name + " window ends in 15 min" : "Isha".equals(p) ? name + " has begun" : name + " time");
            src.put("body", pre ? name + " isn't logged yet. Pray before it becomes a make-up." : "It's time for " + name + ". Tap to log it once you've prayed.");
            src.put("schedule", new JSONObject().put("at", ReminderSnooze.isoUtc(at)).put("allowWhileIdle", true));
            src.put("isExactNotification", true);
            src.put("iconColor", "#0F3D2E");
            src.put("actionTypeId", (jumuah ? "zad-jumuah-s" : pre ? "zad-pre-s" : sister ? "zad-prayer-f-s" : "zad-prayer-m-s") + sfx);
            JSONObject snooze = new JSONObject().put("id", sid).put("end", end).put("ms", min * 60_000L).put("margin", 300_000L)
                .put("alt", jumuah ? "zad-jumuah" : pre ? "zad-pre" : sister ? "zad-prayer-f" : "zad-prayer-m");
            if (pre) snooze.put("title", name + " window ends in {m} min");
            src.put("extra", new JSONObject().put("p", p).put("date", date).put("snooze", snooze));

            // The reminder map, as the app's reschedule writes it (ReminderSnooze.stillOpen reads it)
            android.content.SharedPreferences prefs = c.getSharedPreferences(WidgetStore.PREFS, Context.MODE_PRIVATE);
            String raw = prefs.getString(ReminderCanceller.KEY, null);
            JSONObject map = raw == null ? new JSONObject() : new JSONObject(raw);
            // Added to what is there, so a prayer-time and a before-it-ends test reminder can both be in it
            JSONArray ids = map.optJSONArray(date + "|" + p);
            if (ids == null) ids = new JSONArray();
            for (int want : new int[] { id, sid }) {
                boolean has = false;
                for (int k = 0; k < ids.length(); k++) if (ids.optInt(k) == want) has = true;
                if (!has) ids.put(want);
            }
            map.put(date + "|" + p, ids);
            ReminderCanceller.write(c, map.toString());

            LocalNotification n = LocalNotification.Companion.buildNotificationFromJSObject(new JSObject(src.toString()));
            storage.appendNotifications(Collections.singletonList(n));
            ReminderSnooze.armOne(c, storage, n);
        } catch (Exception e) {
            android.util.Log.e("ZadSnooze", "test failed", e);
        }
    }

    /** src/notify.js snoozeId */
    private static int snoozeId(String date, int pi) {
        String[] d = date.split("-");
        java.util.Calendar cal = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"));
        cal.clear();
        cal.set(Integer.parseInt(d[0]), Integer.parseInt(d[1]) - 1, Integer.parseInt(d[2]));
        long day = Math.floorDiv(cal.getTimeInMillis(), 86_400_000L);
        return (int) (6000 + (day % 50) * 10 + pi);
    }

    /**
     * The app registers these on start (src/notify.js actionTypes); a fresh install or an older one may not have yet,
     * or may have the older titles ("In congregation"), so they are written each time, as actionTypes has them.
     */
    private static void ensureTypes(NotificationStorage storage, int min, String sfx) {
        NotificationAction cong = new NotificationAction("congregation", "Jamāʿah", false);
        NotificationAction on = new NotificationAction("ontime", "On time", false);
        NotificationAction jum = new NotificationAction("congregation", "Jumuʿah", false);
        NotificationAction zuhr = new NotificationAction("ontime", "Prayed Zuhr", false);
        NotificationAction snz = new NotificationAction("snooze", "Snooze " + min + " min", false);
        Map<String, NotificationAction[]> types = new HashMap<>();
        types.put("zad-prayer-m", new NotificationAction[] { cong, on });
        types.put("zad-prayer-f", new NotificationAction[] { on });
        types.put("zad-pre", new NotificationAction[] { on });
        types.put("zad-jumuah", new NotificationAction[] { jum, zuhr });
        types.put("zad-prayer-m-s" + sfx, new NotificationAction[] { cong, on, snz });
        types.put("zad-prayer-f-s" + sfx, new NotificationAction[] { on, snz });
        types.put("zad-pre-s" + sfx, new NotificationAction[] { on, snz });
        types.put("zad-jumuah-s" + sfx, new NotificationAction[] { jum, zuhr, snz });
        storage.writeActionGroup(types);
    }
}

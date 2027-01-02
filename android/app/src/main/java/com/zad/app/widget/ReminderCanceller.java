package com.zad.app.widget;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import com.capacitorjs.plugins.localnotifications.LocalNotification;
import com.capacitorjs.plugins.localnotifications.LocalNotificationManager;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * A prayer logged by one tap (a widget, the Quick Settings tile, the ongoing "Now" notification or a reminder's own
 * In congregation / On time button) cancels its reminders straight away: the "ʿAsr has begun" and "ʿAsr ends in 20
 * minutes" ones and its snoozed copy, whether still scheduled or already showing. Without this they would still
 * arrive until the app next opened and rescheduled.
 *
 * The app writes which reminder ids belong to which prayer after every reschedule (src/notify.js reminderMap,
 * ZadWidgets.setReminders): SharedPreferences "zad_widgets" key "reminders",
 * { "YYYY-MM-DD|Fajr": [1004, 2004], ... }.
 *
 * The reminders are @capacitor/local-notifications alarms. Cancelling one here does what that plugin's cancel()
 * does: the same PendingIntent (TimedNotificationPublisher, request code = the id; an Intent matches by its
 * component, not its extras), and the plugin's stored copy (SharedPreferences "NOTIFICATION_STORE"), so a restart
 * of the phone doesn't bring it back. Checked against @capacitor/local-notifications 8.3.1
 * (LocalNotificationManager.cancelTimerForNotification, NotificationStorage); recheck after upgrading it.
 * Undo doesn't restore them: the app's next reschedule does.
 */
public final class ReminderCanceller {
    static final String KEY = "reminders";
    private static final String PUBLISHER = "com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher";
    private static final String PLUGIN_STORE = "NOTIFICATION_STORE";

    private ReminderCanceller() {}

    static void cancel(Context c, String date, String prayer) {
        cancelMapped(c, date, prayer);
        removeShowing(c, date, prayer);
    }

    /** The reminders the map lists for the prayer: their alarms, the plugin's records and any of them showing. */
    private static void cancelMapped(Context c, String date, String prayer) {
        try {
            String raw = c.getSharedPreferences(WidgetStore.PREFS, Context.MODE_PRIVATE).getString(KEY, null);
            if (raw == null) return;
            JSONArray ids = new JSONObject(raw).optJSONArray(date + "|" + prayer);
            if (ids == null) return;
            AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            int flags = PendingIntent.FLAG_NO_CREATE;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
            android.content.SharedPreferences.Editor store = c.getSharedPreferences(PLUGIN_STORE, Context.MODE_PRIVATE).edit();
            for (int i = 0; i < ids.length(); i++) {
                int id = ids.optInt(i, Integer.MIN_VALUE);
                if (id == Integer.MIN_VALUE) continue;
                Intent intent = new Intent().setClassName(c, PUBLISHER);
                PendingIntent pi = PendingIntent.getBroadcast(c, id, intent, flags);
                if (pi != null) {
                    if (am != null) am.cancel(pi);
                    pi.cancel();
                }
                if (nm != null) nm.cancel(id); // already showing: take it away
                store.remove(Integer.toString(id));
            }
            store.apply();
            // And the prayer leaves the map: a Snooze tapped on a copy still somewhere (one the plugin built itself)
            // then only puts it away (ReminderSnooze.stillOpen). The app's next reschedule writes the map afresh.
            JSONObject map = new JSONObject(raw);
            map.remove(date + "|" + prayer);
            write(c, map.toString());
        } catch (Exception e) {
            // Never let a reminder problem stop the log itself; the app's reschedule catches up on open
        }
    }

    /**
     * The prayer's reminders already showing (native review A7, Jan 2027): the map only lists the reminders still to come at the
     * app's last reschedule, so one that had fired before it ("ʿAsr has begun", then the app opened) would stay with
     * working buttons after a log from a widget. The plugin keeps a fired reminder's record (its JSON, with extra.date
     * and extra.p: src/notify.js pluginNotification) until it is dismissed or cancelled, so each showing notification is
     * matched by its record; a match is taken away and its record forgotten as the plugin's dismiss does.
     */
    private static void removeShowing(Context c, String date, String prayer) {
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationStorage storage = new NotificationStorage(c);
            for (StatusBarNotification sbn : nm.getActiveNotifications()) {
                String key = Integer.toString(sbn.getId());
                LocalNotification n = storage.getSavedNotification(key);
                if (n == null || n.getSource() == null) continue;
                JSONObject extra = new JSONObject(n.getSource()).optJSONObject("extra");
                if (extra == null || !date.equals(extra.optString("date")) || !prayer.equals(extra.optString("p"))) continue;
                nm.cancel(sbn.getId());
                if (LocalNotificationManager.Companion.isSafeToForget(n)) storage.deleteNotification(key);
            }
        } catch (Exception e) {
            // as above: the app's reschedule and its own clean-up on open catch up
        }
    }

    public static void write(Context c, String json) {
        c.getSharedPreferences(WidgetStore.PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply();
    }
}

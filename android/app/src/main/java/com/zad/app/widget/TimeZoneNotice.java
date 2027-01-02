package com.zad.app.widget;

import android.content.Context;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.zad.app.R;
import java.util.Map;
import java.util.TimeZone;
import org.json.JSONObject;

/**
 * The phone's time zone changed (review A14): the prayer times in the snapshot, and the reminders the app scheduled,
 * are still the old place's until Zad opens and works them out again. The widgets, the tile and the Now notification
 * already say "Open Zad to update" (the snapshot's tz no longer matches: WidgetModel.tzMatches); this posts one quiet
 * notification with the same message ("Time zone changed" / "Open Zad to update prayer times.", the snapshot's labels
 * tzTitle / tzBody), tap to open Zad. One id, so a second change replaces it; on the low-importance "Quiet notes"
 * channel (ReminderSnooze.QUIET_CHANNEL: no sound, vibration or badge), so it never sounds like a prayer reminder.
 * Not posted when the new zone is the one the snapshot was built in (or the snapshot has none: an older app, or Zad
 * not set up yet); taken away once the snapshot matches the phone's zone again (clearIfCurrent: the app wrote a new
 * one, or the phone went back).
 */
final class TimeZoneNotice {
    static final int ID = 73030;
    private static final int COLOR = 0xFF0F3D2E;

    private TimeZoneNotice() {}

    /** The snapshot's tz (IANA id), or null when it has none. */
    private static String snapshotTz(String json) {
        try {
            Object tz = json == null ? null : new JSONObject(json).opt("tz");
            return tz instanceof String && !((String) tz).isEmpty() ? (String) tz : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** On TIMEZONE_CHANGED: post the notice when the phone's zone now differs from the snapshot's. */
    static void onChanged(Context c) {
        try {
            String json = WidgetStore.read(c);
            String tz = snapshotTz(json);
            if (tz == null) return;
            if (tz.equals(TimeZone.getDefault().getID())) { clear(c); return; }
            if (!NowNotification.allowed(c)) return;
            ReminderSnooze.ensureQuietChannel(c);
            Map<String, String> labels = WidgetModel.labelsOf(json);
            NotificationCompat.Builder b = new NotificationCompat.Builder(c, ReminderSnooze.QUIET_CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_zad)
                .setColor(COLOR)
                .setContentTitle(WidgetModel.label(labels, "tzTitle"))
                .setContentText(WidgetModel.label(labels, "tzBody"))
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setSilent(true)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .setLocalOnly(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC) // nothing private in it
                .setContentIntent(WidgetRenderer.link(c, "zad://open?v=home"));
            NotificationManagerCompat.from(c).notify(ID, b.build());
        } catch (SecurityException e) {
            // notification permission withdrawn meanwhile
        } catch (Exception e) {
            android.util.Log.w("ZadWidgets", "time zone notice failed", e);
        }
    }

    /** Take the notice away when the snapshot is the phone's zone's (again). */
    static void clearIfCurrent(Context c, String json) {
        String tz = snapshotTz(json);
        if (tz != null && tz.equals(TimeZone.getDefault().getID())) clear(c);
    }

    private static void clear(Context c) {
        try { NotificationManagerCompat.from(c).cancel(ID); } catch (Exception ignored) { /* nothing showing */ }
    }
}

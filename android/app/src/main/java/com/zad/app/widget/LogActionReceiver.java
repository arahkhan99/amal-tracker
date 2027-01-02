package com.zad.app.widget;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.Toast;
import com.capacitorjs.plugins.localnotifications.LocalNotificationManager;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import com.zad.app.ZadWidgetsPlugin;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * One-tap logging from the home-screen widgets and the ongoing "Now" notification (the Quick Settings tile calls
 * log() directly). It appends to the pending-log queue (WidgetStore) and redraws every surface at once, so they move
 * straight on to the next prayer; the app merges the queue on its next open or resume (src/pending.js) with the same
 * rules. A tap logs only what the widget would offer at that moment (the prayer whose time is in and still open: not
 * before it begins nor after its time ends); a stale button just redraws.
 * The widgets offer no Undo (a mistaken tap is put right in the app), but "undo" is still accepted and queued as
 * before (pending.js and the overlay still apply it).
 *
 * The prayer reminders' In congregation / On time buttons (the prayer-time one, the before-it-ends one and their
 * snoozed copies; src "notif") come here too since 31 Dec 2026, so they no longer open the app: ReminderSnooze builds
 * them as broadcasts (fromReminder). Such a tap puts the tapped reminder away, queues the log under the id the app
 * gives a button log (src/notify.js actionEntry, so the same tap can never apply twice), cancels the prayer's other
 * reminders, showing or still to come (ReminderCanceller), redraws the widgets and the Now notification, shows a short
 * "ʿAsr logged, on time." (not with Show times only) and, when Zad is running, has it merge at once
 * (ZadWidgetsPlugin.pendingChanged). Every one-tap log does that last step, so an open app never shows a stale day.
 */
public class LogActionReceiver extends BroadcastReceiver {
    static final String ACTION_LOG = "com.zad.app.widget.LOG";
    static final String EXTRA_DATE = "date", EXTRA_PRAYER = "prayer", EXTRA_STATUS = "status", EXTRA_SRC = "src", EXTRA_CHIP = "chip", EXTRA_ON = "on";
    /** A reminder's button: the reminder's id (to put it away and to name the queue entry). */
    static final String EXTRA_NID = "nid";
    /** How many days back a reminder's button may still log (src/notify.js ACTION_MAX_DAYS). */
    static final int NOTIF_MAX_DAYS = 2;
    static final List<String> STATUSES = Arrays.asList("congregation", "ontime", "remember", "undo");
    static final List<String> SOURCES = Arrays.asList("widget", "notif", "tile", "ongoing");

    /** A broadcast for one button. The data URI keeps each (source, day, prayer, status) its own PendingIntent. */
    static PendingIntent pending(Context c, String date, String prayer, String status, String src) {
        Intent i = new Intent(c, LogActionReceiver.class)
            .setAction(ACTION_LOG)
            .setData(Uri.parse("zadlog://" + src + "/" + date + "/" + prayer + "/" + status))
            .putExtra(EXTRA_DATE, date)
            .putExtra(EXTRA_PRAYER, prayer)
            .putExtra(EXTRA_STATUS, status)
            .putExtra(EXTRA_SRC, src);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * A broadcast for one of a reminder's log buttons ("congregation" / "ontime"), so the tap doesn't open the app.
     * The data URI keeps each (reminder, day, prayer, status) its own PendingIntent.
     */
    static PendingIntent fromReminder(Context c, int nid, String date, String prayer, String status) {
        Intent i = new Intent(c, LogActionReceiver.class)
            .setAction(ACTION_LOG)
            .setData(Uri.parse("zadlog://notif/" + date + "/" + prayer + "/" + status + "/" + nid))
            .putExtra(EXTRA_DATE, date)
            .putExtra(EXTRA_PRAYER, prayer)
            .putExtra(EXTRA_STATUS, status)
            .putExtra(EXTRA_SRC, "notif")
            .putExtra(EXTRA_NID, nid);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** A broadcast for one sunnah chip: ticks it (on) or clears it. */
    static PendingIntent chip(Context c, String date, String prayer, String chip, boolean on, String src) {
        Intent i = new Intent(c, LogActionReceiver.class)
            .setAction(ACTION_LOG)
            .setData(Uri.parse("zadlog://" + src + "/" + date + "/" + prayer + "/sunnah/" + Uri.encode(chip) + "/" + (on ? 1 : 0)))
            .putExtra(EXTRA_DATE, date)
            .putExtra(EXTRA_PRAYER, prayer)
            .putExtra(EXTRA_STATUS, "sunnah")
            .putExtra(EXTRA_CHIP, chip)
            .putExtra(EXTRA_ON, on)
            .putExtra(EXTRA_SRC, src);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_LOG.equals(intent.getAction())) return;
        if ("sunnah".equals(intent.getStringExtra(EXTRA_STATUS))) {
            Context c = context.getApplicationContext();
            queueChip(c, intent.getStringExtra(EXTRA_DATE), intent.getStringExtra(EXTRA_PRAYER), intent.getStringExtra(EXTRA_CHIP),
                intent.getBooleanExtra(EXTRA_ON, true), intent.getStringExtra(EXTRA_SRC));
            WidgetUpdater.updateAll(c);
            ZadWidgetsPlugin.pendingChanged();
            return;
        }
        if (intent.hasExtra(EXTRA_NID)) {
            reminderLog(context, intent.getIntExtra(EXTRA_NID, Integer.MIN_VALUE), intent.getStringExtra(EXTRA_DATE),
                intent.getStringExtra(EXTRA_PRAYER), intent.getStringExtra(EXTRA_STATUS));
            return;
        }
        log(context, intent.getStringExtra(EXTRA_DATE), intent.getStringExtra(EXTRA_PRAYER), intent.getStringExtra(EXTRA_STATUS), intent.getStringExtra(EXTRA_SRC));
    }

    /** Queue a log (or an undo) and redraw. Returns whether it was queued. */
    static boolean log(Context context, String date, String prayer, String status, String src) {
        Context c = context.getApplicationContext();
        boolean ok = queue(c, date, prayer, status, src);
        WidgetUpdater.updateAll(c);
        if (ok) ZadWidgetsPlugin.pendingChanged();
        return ok;
    }

    /**
     * A reminder's In congregation / On time, tapped (no app launch). The tapped reminder goes whatever happens (a
     * button that did nothing must not stay); the log is queued when it is one the app would take: a known prayer,
     * In congregation or On time, a day no more than two days back and not in the future. Its prayer has begun (a
     * reminder only fires once it has; the app checks again when it merges, pending.js logAllowed), so the widgets'
     * snapshot isn't asked: it may not have that day any more. Returns whether it was queued.
     */
    static boolean reminderLog(Context context, int nid, String date, String prayer, String status) {
        Context c = context.getApplicationContext();
        dismiss(c, nid);
        boolean ok = false;
        try {
            long now = System.currentTimeMillis();
            if (date != null && date.matches("\\d{4}-\\d{2}-\\d{2}") && prayer != null && Arrays.asList(WidgetModel.PRAYERS).contains(prayer)
                && ("congregation".equals(status) || "ontime".equals(status))
                && date.compareTo(WidgetModel.dayKey(now)) <= 0
                && date.compareTo(WidgetModel.dayKey(now - NOTIF_MAX_DAYS * 86_400_000L)) >= 0) {
                String id = "notif:" + (nid == Integer.MIN_VALUE ? 0 : nid) + ":" + date + ":" + prayer + ":" + status;
                ok = WidgetStore.appendOnce(c, id, date, prayer, status, "notif", now);
                // Logged: every other reminder of that prayer goes, showing or still to come (its snoozed copy too)
                ReminderCanceller.cancel(c, date, prayer);
            }
        } catch (Exception e) {
            android.util.Log.w("ZadLog", "reminder log failed", e);
        }
        WidgetUpdater.updateAll(c);
        if (ok) {
            confirm(c, date, prayer, status);
            ZadWidgetsPlugin.pendingChanged();
        }
        return ok;
    }

    /** Put the tapped reminder away, as the plugin does for its own buttons (dismiss; forget a fired record). */
    private static void dismiss(Context c, int nid) {
        if (nid == Integer.MIN_VALUE) return;
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(nid);
            NotificationStorage storage = new NotificationStorage(c);
            String key = Integer.toString(nid);
            if (LocalNotificationManager.Companion.isSafeToForget(storage.getSavedNotification(key))) storage.deleteNotification(key);
        } catch (Exception e) {
            android.util.Log.w("ZadLog", "dismiss failed", e);
        }
    }

    /**
     * "ʿAsr logged, on time." for a moment, in the snapshot's words (labels voiceLogged / voiceOnTime /
     * voiceCongregation; the name from its day). Not with Show times only, which keeps what's logged off the screen.
     */
    private static void confirm(Context c, String date, String prayer, String status) {
        try {
            String json = WidgetStore.read(c);
            if (json == null || WidgetModel.flag(json, "showTimesOnly")) return;
            Map<String, String> labels = WidgetModel.labelsOf(json);
            String name = prayer;
            JSONArray days = new JSONObject(json).optJSONArray("days");
            for (int k = 0; days != null && k < days.length(); k++) {
                JSONObject d = days.optJSONObject(k);
                if (d == null || !date.equals(d.optString("date"))) continue;
                JSONObject names = d.optJSONObject("names");
                if (names != null) name = names.optString(prayer, prayer);
            }
            String how = WidgetModel.label(labels, "congregation".equals(status) ? "voiceCongregation" : "voiceOnTime");
            String text = WidgetModel.label(labels, "voiceLogged");
            if (!text.contains("{p}")) return; // an older snapshot without the words: the reminder going is enough
            Toast.makeText(c, text.replace("{p}", name).replace("{t}", how), Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            // only a confirmation
        }
    }

    private static boolean queue(Context c, String date, String prayer, String status, String src) {
        if (date == null || !date.matches("\\d{4}-\\d{2}-\\d{2}")) return false;
        if (prayer == null || !Arrays.asList(WidgetModel.PRAYERS).contains(prayer)) return false;
        if (!STATUSES.contains(status)) return false;
        if (!SOURCES.contains(src)) src = "widget";
        long now = System.currentTimeMillis();
        if ("undo".equals(status)) {
            WidgetStore.append(c, date, prayer, "undo", src, now);
            return true;
        }
        // A widget, the tile or the Now notification can be stale (its redraw can come after a boundary): log only what
        // they would offer right now, worked out afresh (as iOS ZadActions.log): this prayer on this day is the one
        // whose time is in and open (mode "now"), with the log buttons for a log, remembrance for "remember".
        // Otherwise (not begun yet, its time over, already logged) the tap only redraws.
        WidgetModel m = WidgetModel.build(c, now, true);
        if (m == null || !"now".equals(m.mode) || !prayer.equals(m.focusP) || !date.equals(m.focusDate)
            || !("remember".equals(status) ? "remember" : "log").equals(m.action)) return false;
        WidgetStore.append(c, date, prayer, status, src, now);
        // Logged (or remembrance ticked on an excused day): its "has begun" / "ends soon" reminders are no longer wanted
        ReminderCanceller.cancel(c, date, prayer);
        return true;
    }

    /**
     * Queue a sunnah tick (on) or clear. Ticking waits for the prayer to begin (as the app); clearing is always
     * allowed. No reminders cancelled: the chip is its own undo, and the fard may still be open.
     */
    private static boolean queueChip(Context c, String date, String prayer, String chip, boolean on, String src) {
        if (date == null || !date.matches("\\d{4}-\\d{2}-\\d{2}")) return false;
        if (prayer == null || !Arrays.asList(WidgetModel.PRAYERS).contains(prayer)) return false;
        if (chip == null || !chip.matches("[a-z0-9-]{1,40}")) return false;
        if (!SOURCES.contains(src)) src = "widget";
        long now = System.currentTimeMillis();
        if (on && !WidgetModel.begun(WidgetStore.read(c), date, prayer, now)) return false;
        WidgetStore.append(c, date, prayer, "sunnah", src, now, chip, on);
        return true;
    }
}

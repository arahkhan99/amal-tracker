package com.zad.app.widget;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import com.capacitorjs.plugins.localnotifications.LocalNotification;
import com.capacitorjs.plugins.localnotifications.LocalNotificationManager;
import com.capacitorjs.plugins.localnotifications.LocalNotificationRestoreReceiver;
import com.capacitorjs.plugins.localnotifications.LocalNotificationSchedule;
import com.capacitorjs.plugins.localnotifications.NotificationAction;
import com.capacitorjs.plugins.localnotifications.NotificationDismissReceiver;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher;
import com.getcapacitor.JSObject;
import com.zad.app.MainActivity;
import com.zad.app.R;
import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * "Snooze 10 min" on the prayer reminders, without opening the app (src/notify.js SNOOZE has the rules). The length
 * (5, 10, 15, 20 or 30 min) is chosen in the app's Settings; each reminder carries the one it was made with
 * (extra.snooze.ms) and a button type titled with it ("zad-prayer-m-s15" says "Snooze 15 min"; every length's types are
 * registered at once), so a reminder made before a change of length still does what its button says, and so does its
 * snoozed copy, which keeps both. Since 31 Dec 2026 the log buttons (Jamāʿah / On time on the prayer-time
 * reminder, On time on the before-it-ends one, Jumuʿah / Prayed Zuhr on both on Jumuʿah, and on their snoozed copies;
 * their titles come from the registered type, their ids are always congregation / ontime) don't open the app either: they are
 * broadcasts to LogActionReceiver, which queues the log, takes away the prayer's other reminders and redraws.
 *
 * The reminders are @capacitor/local-notifications alarms, and that plugin makes every notification button open the
 * app. So after the app schedules them, armSnooze() rebuilds each reminder with buttons exactly as the plugin builds
 * it (same channel, look and tap, which still opens the app), except that Snooze is a broadcast to this receiver and
 * the log buttons one to LogActionReceiver. It replaces the plugin's alarm for that id with the
 * same PendingIntent shape (TimedNotificationPublisher, request code = id), so the plugin still publishes it, and its
 * cancel(), getPending() and the app's next reschedule treat it as their own. The stored copy stays the plugin's
 * (NotificationStorage), so a restart restores it. The plugin's own boot receiver is taken out of the merged manifest
 * (AndroidManifest.xml, tools:node="remove"): it rebuilt them with its buttons, which open the app. This receiver runs
 * its restore itself on BOOT_COMPLETED and re-arms the stored ones in the same step (restoreAfterBoot).
 * The make-up nudge (no buttons) is rebuilt here too, for its neutral lock-screen version (extra.pub, publicText).
 *
 * A Snooze tap puts the reminder away and posts the same one again (its buttons too: On time stays on a before-it-ends
 * one; once no further snooze fits, the type without Snooze, extra.snooze.alt) under its prayer's snooze id (6000+, one per
 * prayer and day, so another snooze replaces it): stored and armed the plugin's way, so a reschedule finds it in
 * getPending() and keeps it while the prayer is open (snoozesToKeep), and the reminder map cancels it on a one-tap
 * log (ReminderCanceller). Not if the app has seen the prayer logged since (its id left the reminder map).
 *
 * Mirrors @capacitor/local-notifications 8.3.1 LocalNotificationManager.buildNotification / createActionIntents /
 * buildIntent / triggerScheduledNotification / setExactIfPossible (tests/plugin-coupling.test.js checks them; the
 * plugin's classes and constants are used directly, so a rename fails the build). Recheck after upgrading it.
 */
public class ReminderSnooze extends BroadcastReceiver {
    static final String ACTION_SNOOZE = "com.zad.app.widget.SNOOZE";
    /** Some phones' fast boot (the plugin's boot receiver listened for it too). */
    static final String ACTION_QUICKBOOT = "android.intent.action.QUICKBOOT_POWERON";
    /** The prayer reminders' channel (src/notify.js sends channelId "zad_prayer"; ensurePrayerChannel). */
    public static final String PRAYER_CHANNEL = "zad_prayer";
    /** "Quiet notes": silent notes (the time-zone notice, the app's "keep your reminders coming"; ensureQuietChannel). */
    public static final String QUIET_CHANNEL = "zad_quiet";
    /** Without exact alarms: the window a rebuilt reminder may come in, from its time (the shortest Android 12+ allows). */
    static final long INEXACT_WINDOW_MS = 10 * 60_000L;
    /**
     * Without exact alarms, which inexact alarm a rebuilt reminder gets (review A9; a lead/owner decision, flip here):
     * false: setAndAllowWhileIdle, as the plugin: it fires even in deep Doze (a phone left still overnight) but its
     *        window grows with the lead time, to about an hour for one set hours ahead;
     * true:  setWindow(10 min): at most ~10 min late while the phone is in use, but it waits through deep Doze until
     *        the next maintenance window, which overnight can be hours (so a Fajr reminder could come after waking).
     * Kept false for Fajr's sake; set-up offers exact alarms (views/onboarding.js), which avoid both.
     */
    static final boolean INEXACT_USE_WINDOW = false;
    static final String EXTRA_SOURCE = "source";
    /** Debug builds only (src/debug SnoozeDebugReceiver): a shorter snooze for testing. Ignored unless debuggable. */
    static final String KEY_DEBUG_MS = "debugSnoozeMs";
    /** A snooze needs at least this long before its time, or it only puts the reminder away. */
    static final long MIN_LEAD_MS = 60_000L;
    private static final String SNOOZE_ACTION_ID = "snooze";
    private static final String CONGREGATION_ACTION_ID = "congregation", ONTIME_ACTION_ID = "ontime"; // src/notify.js actionTypes
    private static final String TAP_ACTION = "tap"; // LocalNotificationManager.DEFAULT_PRESS_ACTION (private there)
    private static final String ICON_COLOR = "#0F3D2E"; // capacitor.config LocalNotifications.iconColor

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        Context c = context.getApplicationContext();
        String action = intent.getAction();
        try {
            if (ACTION_SNOOZE.equals(action)) {
                snooze(c, intent.getStringExtra(EXTRA_SOURCE));
            } else if (Intent.ACTION_BOOT_COMPLETED.equals(action) || ACTION_QUICKBOOT.equals(action)) {
                restoreAfterBoot(c, intent);
            }
        } catch (Exception e) {
            // A snooze problem must never crash the app's process; the app's next reschedule catches up
            android.util.Log.w("ZadSnooze", "snooze failed", e);
        }
    }

    /**
     * After a restart: the plugin's restore (its LocalNotificationRestoreReceiver, no longer in the manifest, run here
     * as it is: every stored reminder still to come is scheduled again, the plugin's way), then at once, in this same
     * broadcast, our buttons and public versions on the ones that have them (rearmStored). Until Jan 2027 the plugin's
     * receiver did the first part itself and this one re-armed 20 s later, so a reminder due in between (or a slow
     * boot) came with buttons that opened the app. tests/plugin-coupling.test.js checks the plugin's receiver still
     * works when called like this (no goAsync, the unlock check, its schedule call).
     */
    static void restoreAfterBoot(Context c, Intent intent) {
        ensureChannels(c);
        try {
            new LocalNotificationRestoreReceiver().onReceive(c, intent);
        } catch (Exception e) {
            android.util.Log.w("ZadSnooze", "plugin restore failed", e);
        }
        rearmStored(c);
    }

    /** After the app scheduled its reminders: rebuild those with our buttons or a public version (ours) our way. */
    public static void arm(Context context, JSONArray ids) {
        Context c = context.getApplicationContext();
        NotificationStorage storage = new NotificationStorage(c);
        for (int i = 0; ids != null && i < ids.length(); i++) {
            int id = ids.optInt(i, Integer.MIN_VALUE);
            if (id == Integer.MIN_VALUE) continue;
            LocalNotification n = storage.getSavedNotification(Integer.toString(id));
            if (ours(storage, n)) armOne(c, storage, n);
        }
    }

    /** Every stored reminder still to come that is ours (after a restart). */
    static void rearmStored(Context c) {
        NotificationStorage storage = new NotificationStorage(c);
        for (LocalNotification n : storage.getSavedNotifications()) {
            if (ours(storage, n)) armOne(c, storage, n);
        }
    }

    /**
     * Whether this receiver builds the reminder: it has Snooze or a log button (the prayer reminders and their snoozed
     * copies), or a neutral lock-screen version (extra.pub: the make-up nudge, privacy review B3).
     */
    private static boolean ours(NotificationStorage storage, LocalNotification n) {
        return n != null && !n.getCancelled() && (hasOurButtons(storage, n.getActionTypeId()) || publicText(n) != null);
    }

    /** Whether a button type has a button handled here: Snooze, or a log one (congregation / ontime, whatever its title). */
    private static boolean hasOurButtons(NotificationStorage storage, String typeId) {
        if (typeId == null) return false;
        for (NotificationAction a : storage.getActionGroup(typeId)) if (SNOOZE_ACTION_ID.equals(a.getId()) || isLog(a.getId())) return true;
        return false;
    }

    private static boolean isLog(String actionId) {
        return CONGREGATION_ACTION_ID.equals(actionId) || ONTIME_ACTION_ID.equals(actionId);
    }

    /** The reminder's extra (src/notify.js pluginNotification), or null. */
    private static JSONObject extra(LocalNotification n) {
        try {
            return n.getSource() == null ? null : new JSONObject(n.getSource()).optJSONObject("extra");
        } catch (Exception e) {
            return null;
        }
    }

    /** The reminder's extra.date and extra.p (src/notify.js pluginNotification), or null. */
    private static String[] logTarget(LocalNotification n) {
        JSONObject extra = extra(n);
        if (extra == null) return null;
        String date = extra.optString("date", ""), p = extra.optString("p", "");
        return date.isEmpty() || p.isEmpty() ? null : new String[] { date, p };
    }

    /** extra.pub: { title, body }, the words a locked phone shows instead (the make-up nudge), or null. */
    private static String[] publicText(LocalNotification n) {
        JSONObject extra = extra(n);
        JSONObject pub = extra == null ? null : extra.optJSONObject("pub");
        if (pub == null || pub.isNull("title") || pub.optString("title", "").isEmpty()) return null;
        return new String[] { pub.optString("title"), pub.isNull("body") ? "" : pub.optString("body", "") };
    }

    /**
     * Snooze the reminder whose plugin JSON is `source` (its extra.snooze: { id, end, ms, margin, alt, title }; ms: the
     * length it was made with, 10 min if missing).
     * Also used by ZadWidgetsPlugin.snooze when the app was opened for it (a reminder the plugin built itself).
     */
    public static void snooze(Context context, String source) throws Exception {
        if (source == null) return;
        Context c = context.getApplicationContext();
        JSONObject src = new JSONObject(source);
        int id = src.optInt("id", Integer.MIN_VALUE);
        JSONObject extra = src.optJSONObject("extra");
        JSONObject snz = extra == null ? null : extra.optJSONObject("snooze");
        if (id == Integer.MIN_VALUE || snz == null) return;
        String date = extra.optString("date", ""), prayer = extra.optString("p", "");
        int sid = snz.optInt("id", Integer.MIN_VALUE);
        long end = snz.optLong("end", 0), ms = snz.optLong("ms", 600_000L), margin = snz.optLong("margin", 300_000L);
        if (isDebuggable(c)) {
            long d = c.getSharedPreferences(WidgetStore.PREFS, Context.MODE_PRIVATE).getLong(KEY_DEBUG_MS, 0);
            if (d > 0) ms = d;
        }

        // Put the tapped one away (the plugin does the same for its buttons: dismiss, forget a fired record)
        NotificationStorage storage = new NotificationStorage(c);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(id);
        String key = Integer.toString(id);
        if (LocalNotificationManager.Companion.isSafeToForget(storage.getSavedNotification(key))) storage.deleteNotification(key);

        if (sid < 6000 || sid > 6999 || end <= 0 || !stillOpen(c, date, prayer, sid)) return;
        long now = System.currentTimeMillis();
        long at = Math.min(now + ms, end - margin); // never past the window: at the latest `margin` before its end
        if (at - now < Math.min(MIN_LEAD_MS, ms)) return; // (min: a shorter debug snooze still works)

        JSONObject next = new JSONObject(source);
        next.put("id", sid);
        next.remove("cancelled");
        JSONObject schedule = next.optJSONObject("schedule");
        if (schedule == null) schedule = new JSONObject();
        schedule.put("at", isoUtc(at));
        schedule.put("allowWhileIdle", true);
        next.put("schedule", schedule);
        String title = snz.optString("title", "");
        if (!title.isEmpty()) next.put("title", title.replace("{m}", Long.toString(Math.round((end - at) / 60000.0))));
        if (at + ms > end - margin) {
            // No room for another snooze: the buttons without it (alt), or none
            String alt = snz.isNull("alt") ? "" : snz.optString("alt", "");
            if (alt.isEmpty()) next.remove("actionTypeId");
            else next.put("actionTypeId", alt);
        }
        LocalNotification n = LocalNotification.Companion.buildNotificationFromJSObject(new JSObject(next.toString()));
        storage.appendNotifications(Collections.singletonList(n));
        if (!armOne(c, storage, n)) storage.deleteNotification(Integer.toString(sid));
    }

    /**
     * Whether the prayer is still waiting for a log, as far as the phone knows: the app's last reschedule listed this
     * snooze id under it in the reminder map (src/notify.js reminderMap + snoozeSlots). No map yet: assume so.
     */
    static boolean stillOpen(Context c, String date, String prayer, int sid) {
        try {
            String raw = c.getSharedPreferences(WidgetStore.PREFS, Context.MODE_PRIVATE).getString(ReminderCanceller.KEY, null);
            if (raw == null) return true;
            JSONArray ids = new JSONObject(raw).optJSONArray(date + "|" + prayer);
            if (ids == null) return false;
            for (int i = 0; i < ids.length(); i++) if (ids.optInt(i) == sid) return true;
            return false;
        } catch (Exception e) {
            return true;
        }
    }

    /** Build `n` the plugin's way with our Snooze button, and arm it under the plugin's alarm identity. */
    static boolean armOne(Context c, NotificationStorage storage, LocalNotification n) {
        Integer idObj = n.getId();
        LocalNotificationSchedule schedule = n.getSchedule();
        if (idObj == null || schedule == null || schedule.getAt() == null || schedule.isRepeating()) return false;
        int id = idObj;
        long at = schedule.getAt().getTime();
        if (at <= System.currentTimeMillis() + 2000) return false; // due now: the plugin's own alarm is already firing it
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return false;
        Notification notification = build(c, storage, n);

        int mutable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0;
        // The plugin's alarm for this id (cancelTimerForNotification's PendingIntent; an Intent matches by component)
        PendingIntent old = PendingIntent.getBroadcast(c, id, new Intent(c, TimedNotificationPublisher.class), PendingIntent.FLAG_NO_CREATE | mutable);
        if (old != null) {
            am.cancel(old);
            old.cancel();
        }
        Intent publish = new Intent(c, TimedNotificationPublisher.class);
        publish.putExtra(LocalNotificationManager.NOTIFICATION_INTENT_KEY, id);
        publish.putExtra(TimedNotificationPublisher.NOTIFICATION_KEY, notification);
        PendingIntent pi = PendingIntent.getBroadcast(c, id, publish, PendingIntent.FLAG_CANCEL_CURRENT | mutable);
        boolean exact = n.isExactNotification() && (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms());
        if (exact) {
            try {
                if (schedule.allowWhileIdle()) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                else am.setExact(AlarmManager.RTC, at, pi);
                return true;
            } catch (SecurityException e) {
                // exact alarms withdrawn meanwhile: the inexact way below
            }
        }
        if (schedule.allowWhileIdle() && INEXACT_USE_WINDOW) {
            // the shortest window the system allows, from its time: at most about 10 min late, but it waits while the
            // phone is in deep Doze (still, screen off for long), until the next maintenance window
            am.setWindow(AlarmManager.RTC_WAKEUP, at, INEXACT_WINDOW_MS, pi);
        } else if (schedule.allowWhileIdle()) {
            // the plugin's way: fires in Doze too, within a window that grows with the lead time (INEXACT_USE_WINDOW)
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } else {
            am.set(AlarmManager.RTC, at, pi);
        }
        return true;
    }

    /**
     * LocalNotificationManager.buildNotification for Zad's reminders (title, body, icon colour, action type; no sound,
     * style or group), on the stored notification's channel as the plugin does. Added here: the time-out at the end of
     * the prayer's time and the public (lock-screen) version.
     */
    private static Notification build(Context c, NotificationStorage storage, LocalNotification n) {
        int id = n.getId();
        String channel = n.getChannelId() != null ? n.getChannelId() : LocalNotificationManager.DEFAULT_NOTIFICATION_CHANNEL_ID;
        if (PRAYER_CHANNEL.equals(channel) || QUIET_CHANNEL.equals(channel)) ensureChannels(c); // made at app start; a notification on a missing channel is dropped
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, channel)
            .setContentTitle(n.getTitle())
            .setContentText(n.getBody())
            .setAutoCancel(n.getAutoCancel())
            .setOngoing(n.getOngoing())
            .setPriority(Boolean.TRUE.equals(n.getForeground()) ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_DEFAULT)
            .setGroupSummary(n.getGroupSummary());
        b.setDefaults(Notification.DEFAULT_ALL); // no custom or configured sound: the plugin's default
        b.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        b.setOnlyAlertOnce(true);
        int smallIcon = n.resolveSmallIcon(c, R.drawable.ic_stat_zad);
        b.setSmallIcon(smallIcon);
        b.setLargeIcon(n.resolveLargeIcon(c));
        Integer color = null;
        try {
            String hex = n.resolveIconColor(ICON_COLOR);
            if (hex != null) color = Color.parseColor(hex);
        } catch (IllegalArgumentException ignored) {
        }
        if (color != null) b.setColor(color);

        // A prayer's reminder never outlives its time (extra.end, when its window ends): the system takes it away
        // then. Counted from when it is posted, its time `at` (an inexact alarm that comes late keeps it that much longer).
        JSONObject extra = extra(n);
        long end = extra == null ? 0 : extra.optLong("end", 0);
        LocalNotificationSchedule schedule = n.getSchedule();
        long at = schedule != null && schedule.getAt() != null ? schedule.getAt().getTime() : 0;
        if (end > 0 && at > 0 && end > at) b.setTimeoutAfter(end - at);

        int mutable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0;
        int flags = PendingIntent.FLAG_CANCEL_CURRENT | mutable;
        PendingIntent tap = PendingIntent.getActivity(c, id, openIntent(c, n, TAP_ACTION), flags);
        b.setContentIntent(tap);
        String typeId = n.getActionTypeId();
        String[] target = logTarget(n);
        boolean buttons = false;
        if (typeId != null) {
            for (NotificationAction a : storage.getActionGroup(typeId)) {
                String aid = a.getId();
                PendingIntent pi;
                boolean auth = true; // left as the plugin builds it
                if (isLog(aid) && target != null) {
                    // Ours: a broadcast, so the app stays closed (LogActionReceiver.reminderLog). A log needs no
                    // unlock, as on the Now notification: it only queues, and the app applies its rules when it merges.
                    pi = LogActionReceiver.fromReminder(c, id, target[0], target[1], aid);
                    auth = false;
                } else if (SNOOZE_ACTION_ID.equals(aid)) {
                    // Ours: a broadcast, so the app stays closed. The data URI keeps each reminder's its own.
                    Intent i = new Intent(c, ReminderSnooze.class)
                        .setAction(ACTION_SNOOZE)
                        .setData(Uri.parse("zadsnooze://" + id))
                        .putExtra(EXTRA_SOURCE, n.getSource());
                    pi = PendingIntent.getBroadcast(c, id, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                } else {
                    pi = PendingIntent.getActivity(c, id + (aid != null ? aid.hashCode() : 0), openIntent(c, n, aid), flags);
                }
                NotificationCompat.Action.Builder ab = new NotificationCompat.Action.Builder(com.capacitorjs.plugins.localnotifications.R.drawable.ic_transparent, a.getTitle(), pi);
                if (!auth) ab.setAuthenticationRequired(false);
                b.addAction(ab.build());
                buttons = true;
            }
        }
        // The public version, what a locked phone that hides sensitive content shows (privacy review B3, B4): the
        // neutral words of extra.pub (the make-up nudge), else for a reminder with buttons the same words without them
        // (Jamāʿah / On time would tell brother from sister). No buttons, the same tap.
        String[] pub = publicText(n);
        if (pub != null || buttons) {
            NotificationCompat.Builder p = new NotificationCompat.Builder(c, channel)
                .setContentTitle(pub != null ? pub[0] : n.getTitle())
                .setContentText(pub != null ? pub[1] : n.getBody())
                .setSmallIcon(smallIcon)
                .setContentIntent(tap);
            if (color != null) p.setColor(color);
            b.setPublicVersion(p.build());
        }
        Intent dismiss = new Intent(c, NotificationDismissReceiver.class);
        dismiss.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        dismiss.putExtra(LocalNotificationManager.NOTIFICATION_INTENT_KEY, id);
        dismiss.putExtra(LocalNotificationManager.ACTION_INTENT_KEY, "dismiss");
        b.setDeleteIntent(PendingIntent.getBroadcast(c, id, dismiss, mutable));
        return b.build();
    }

    /** LocalNotificationManager.buildIntent: what the plugin's handleOnNewIntent reads when the app opens. */
    private static Intent openIntent(Context c, LocalNotification n, String action) {
        Intent intent = new Intent(c, MainActivity.class);
        intent.setAction(Intent.ACTION_MAIN);
        intent.addCategory(Intent.CATEGORY_LAUNCHER);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(LocalNotificationManager.NOTIFICATION_INTENT_KEY, n.getId());
        intent.putExtra(LocalNotificationManager.ACTION_INTENT_KEY, action);
        intent.putExtra(LocalNotificationManager.NOTIFICATION_OBJ_INTENT_KEY, n.getSource());
        return intent;
    }

    /**
     * Zad's own notification channels, made once at app start (ZadWidgetsPlugin.load, before the web app schedules
     * anything on them) and after a restart; never changed after that: from then on their settings are the user's.
     */
    public static void ensureChannels(Context context) {
        ensurePrayerChannel(context);
        ensureQuietChannel(context);
    }

    /**
     * The prayer reminders' own channel, "Prayer reminders" (review C5: the plugin's channel reads "Default" in the
     * phone's settings). It starts with the user's settings of the plugin's "default" channel, where the reminders
     * were until Jan 2027, when that exists (importance, sound, vibration, lights, lock screen, badge, Do Not Disturb;
     * the system keeps what an app may not set).
     */
    static void ensurePrayerChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm == null || nm.getNotificationChannel(PRAYER_CHANNEL) != null) return;
            NotificationChannel def = nm.getNotificationChannel(LocalNotificationManager.DEFAULT_NOTIFICATION_CHANNEL_ID);
            NotificationChannel ch = new NotificationChannel(PRAYER_CHANNEL, context.getString(R.string.zw_prayer_channel),
                def != null ? def.getImportance() : NotificationManager.IMPORTANCE_DEFAULT);
            if (def != null) {
                ch.setSound(def.getSound(), def.getAudioAttributes());
                ch.enableVibration(def.shouldVibrate());
                ch.setVibrationPattern(def.getVibrationPattern());
                ch.enableLights(def.shouldShowLights());
                ch.setLightColor(def.getLightColor());
                ch.setLockscreenVisibility(def.getLockscreenVisibility());
                ch.setShowBadge(def.canShowBadge());
                ch.setBypassDnd(def.canBypassDnd());
            }
            nm.createNotificationChannel(ch);
        } catch (Exception e) {
            android.util.Log.w("ZadSnooze", "prayer channel failed", e);
        }
    }

    /** "Quiet notes": low importance, no sound, vibration or badge (the time-zone notice; src/notify.js channelId "zad_quiet"). */
    static void ensureQuietChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm == null || nm.getNotificationChannel(QUIET_CHANNEL) != null) return;
            NotificationChannel ch = new NotificationChannel(QUIET_CHANNEL, context.getString(R.string.zw_quiet_channel), NotificationManager.IMPORTANCE_LOW);
            ch.setSound(null, null);
            ch.enableVibration(false);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        } catch (Exception e) {
            android.util.Log.w("ZadSnooze", "quiet channel failed", e);
        }
    }

    static String isoUtc(long ms) {
        SimpleDateFormat f = new SimpleDateFormat(LocalNotificationSchedule.JS_DATE_FORMAT, Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(ms));
    }

    static boolean isDebuggable(Context c) {
        return (c.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }
}

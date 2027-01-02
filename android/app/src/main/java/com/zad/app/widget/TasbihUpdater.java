package com.zad.app.widget;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.os.Build;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.zad.app.R;
import java.util.ArrayList;
import java.util.List;

/**
 * Draws the tasbīḥ widget (W2) and the counting notification (W6) from snapshot.tasbih with the tasbīḥ queue laid
 * over it (TasbihModel, the port of src/tasbih-widget.js). Called by WidgetUpdater.updateAll (a new snapshot, the
 * boundary tick: the tasbīḥ day turns at Fajr) and by TasbihActionReceiver after each tap (only the tasbīḥ surfaces).
 *
 * The notification (off by default; the switch "Count from the notification" in the counter's settings): an ongoing,
 * silent notification (no sound, vibration or heads-up; see ensureChannel for why it isn't low-importance) "Subḥānallāh · 21 / 33" with "Tasbīḥ Fāṭimah · 1 of 3", a progress bar and
 * +1 / Undo / Stop. It shows while counting (TasbihModel.notify: switched on, the app counted today, not stopped since)
 * and goes when the set is finished, on Stop, or when swiped away (its delete intent is Stop). With "Hide the dhikr
 * name" it says only "Tasbīḥ · 21 / 33" (and "1 of 3"). It is public on the lock screen and its buttons need no
 * unlock (they only queue a count, like the Now notification's): counting with the phone locked is the point.
 */
public final class TasbihUpdater {
    /** The counting notification's channel (see ensureChannel); "zad_tasbih" was the first, IMPORTANCE_LOW one. */
    static final String CHANNEL = "zad_tasbih_count", OLD_CHANNEL = "zad_tasbih";
    static final int NOTIF_ID = 73011;
    private static final int COLOR = 0xFF0F3D2E;
    /** The ring bitmaps' size in pixels (drawn white, tinted by the layout: zw_tb_bead / zw_tb_bead_off). */
    private static final int RING_PX = 300;

    private TasbihUpdater() {}

    static int[] widgetIds(Context c) {
        try {
            int[] ids = AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, ZadTasbihWidgetProvider.class));
            return ids == null ? new int[0] : ids;
        } catch (Exception e) {
            return new int[0];
        }
    }

    /** Whether anything tasbīḥ needs the boundary tick (a widget placed, or the notification showing). */
    static boolean active(Context c) {
        if (widgetIds(c).length > 0) return true;
        try {
            TasbihModel m = TasbihModel.build(TasbihModel.parse(WidgetStore.read(c)), WidgetStore.tasbihQueue(c), System.currentTimeMillis(), WidgetStore.tbStopped(c));
            return m != null && m.notify;
        } catch (Exception e) {
            return false;
        }
    }

    public static void update(Context context) {
        Context c = context.getApplicationContext();
        long now = System.currentTimeMillis();
        TasbihModel m = null;
        try {
            m = TasbihModel.build(TasbihModel.parse(WidgetStore.read(c)), WidgetStore.tasbihQueue(c), now, WidgetStore.tbStopped(c));
        } catch (Exception e) {
            Log.w("ZadTasbih", "tasbih model failed", e);
        }
        int[] ids = widgetIds(c);
        if (ids.length > 0) {
            AppWidgetManager mgr = AppWidgetManager.getInstance(c);
            try {
                mgr.updateAppWidget(ids, m == null ? message(c) : render(c, m));
            } catch (Exception e) {
                Log.w("ZadTasbih", "tasbih widget failed", e);
                try { mgr.updateAppWidget(ids, message(c)); } catch (Exception ignored) { /* nothing more to try */ }
            }
        }
        try { notification(c, m); } catch (Exception e) { Log.w("ZadTasbih", "tasbih notification failed", e); }
    }

    /* ---------- the widget ---------- */

    static RemoteViews render(Context c, TasbihModel m) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.zw_tasbih_medium);
        Bitmap[] ring = ring(RING_PX, m.ringN, m.ringOn, m.ringSeps);
        v.setImageViewBitmap(R.id.zw_tb_ring_off, ring[0]);
        v.setImageViewBitmap(R.id.zw_tb_ring_on, ring[1]);
        v.setTextViewText(R.id.zw_tb_count, TasbihModel.num(m.count));
        v.setTextViewText(R.id.zw_tb_of, m.countLabel);
        v.setTextViewText(R.id.zw_tb_dhikr, m.dhikr);
        // The queue full (taps refused, never an older one dropped): the kicker line says "Open Zad to keep counting"
        String kicker = m.full ? m.snap.label("full") : m.kicker;
        if (kicker != null) {
            v.setViewVisibility(R.id.zw_tb_kicker, View.VISIBLE);
            v.setTextViewText(R.id.zw_tb_kicker, kicker);
        } else v.setViewVisibility(R.id.zw_tb_kicker, View.GONE);
        v.setTextViewText(R.id.zw_tb_undo_label, m.snap.label("undo"));
        v.setTextViewText(R.id.zw_tb_plus, m.snap.label("plus"));
        v.setContentDescription(R.id.zw_tb_plus, m.full ? m.snap.label("full") : m.snap.label("countOne") + ". " + m.title);
        v.setContentDescription(R.id.zw_tb_undo, m.snap.label("undoOne"));
        v.setContentDescription(R.id.zw_tb_next, m.snap.label("next"));
        v.setContentDescription(R.id.zw_tb_ring_box, m.title);
        v.setOnClickPendingIntent(R.id.zw_tb_root, WidgetRenderer.link(c, "zad://tasbih"));
        // Full: +1 opens the counter (Zad merges the queue on open) instead of a tap that would be refused
        v.setOnClickPendingIntent(R.id.zw_tb_plus, m.full ? WidgetRenderer.link(c, "zad://tasbih")
            : TasbihActionReceiver.pending(c, TasbihActionReceiver.PLUS, "widget"));
        v.setOnClickPendingIntent(R.id.zw_tb_undo, TasbihActionReceiver.pending(c, TasbihActionReceiver.UNDO, "widget"));
        v.setOnClickPendingIntent(R.id.zw_tb_next, TasbihActionReceiver.pending(c, TasbihActionReceiver.NEXT, "widget"));
        return v;
    }

    /** No snapshot.tasbih (Zad not opened since this version, or the Adhkār tool hidden): "Open Zad to use the counter". */
    static RemoteViews message(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.zw_widget_message);
        v.setTextViewText(R.id.zw_message, TasbihModel.DEFAULT_LABELS.get("open"));
        v.setOnClickPendingIntent(R.id.zw_root, WidgetRenderer.link(c, "zad://tasbih"));
        return v;
    }

    /**
     * The bead ring as two white bitmaps, [still to say, counted], the geometry of the counter's "dots" ring
     * (src/views/tools/tasbih.js ringSvg): n beads round a circle, the first centred at the top, a small dot after each
     * separator bead (33 and 66 on a 100 ring); counted beads filled, the rest outlined.
     */
    static Bitmap[] ring(int size, int n, int on, int[] seps) {
        Bitmap off = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888), done = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas cOff = new Canvas(off), cOn = new Canvas(done);
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        fill.setColor(Color.WHITE);
        fill.setStyle(Paint.Style.FILL);
        float c = size / 2f, sw = Math.max(1.1f, size / 190f);
        Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        stroke.setColor(Color.WHITE);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeWidth(sw * 1.3f);
        List<Float> units = new ArrayList<>();
        List<Integer> kinds = new ArrayList<>(); // bead index, or -1 for a separator
        for (int i = 0; i < n; i++) {
            units.add(1f); kinds.add(i);
            boolean sep = false;
            for (int s : seps) if (s == i) sep = true;
            if (sep && i < n - 1) { units.add(.7f); kinds.add(-1); }
        }
        float tot = 0;
        for (float u : units) tot += u;
        float k = 360f / tot, R = size * .43f, acc = 0;
        // a small target (a custom 7, or 1) keeps bead-sized beads, as the app's ringSvg does
        float br = n < 3 ? size * .045f : Math.min(size * .045f, (float) (R * Math.sin(Math.toRadians(k / 2)) * .74));
        for (int j = 0; j < units.size(); j++) {
            float u = units.get(j);
            double a = Math.toRadians(-90 - units.get(0) / 2 * k + (acc + u / 2) * k);
            acc += u;
            float x = (float) (c + R * Math.cos(a)), y = (float) (c + R * Math.sin(a));
            int kind = kinds.get(j);
            if (kind < 0) cOff.drawCircle(x, y, br * .62f, fill);
            else if (kind < on) cOn.drawCircle(x, y, br, fill);
            else cOff.drawCircle(x, y, Math.max(.5f, br - sw / 2), stroke);
        }
        return new Bitmap[] { off, done };
    }

    /* ---------- the counting notification ---------- */

    static boolean allowed(Context c) {
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        return NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    static void notification(Context c, TasbihModel m) {
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (m == null || !m.notify || !allowed(c)) { nm.cancel(NOTIF_ID); return; }
        ensureChannel(c);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_zad)
            .setColor(COLOR)
            .setContentTitle(m.title)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setLocalOnly(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT) // before Android 8 (no channels): the same as the channel
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(WidgetRenderer.link(c, "zad://tasbih"))
            .setDeleteIntent(TasbihActionReceiver.pending(c, TasbihActionReceiver.STOP, "ongoing"));
        if (!m.hidden) b.setSubText(m.snap.label("generic")); // "Zad · Tasbīḥ" (hidden: the title already says it)
        String text = m.full ? m.snap.label("full") : m.kicker; // full: taps are refused until Zad merges the queue
        if (text != null) b.setContentText(text);
        if (!m.free) b.setProgress(m.target, m.count, false);
        b.addAction(action(c, m.snap.label("plus"), TasbihActionReceiver.PLUS));
        b.addAction(action(c, m.snap.label("undo"), TasbihActionReceiver.UNDO));
        b.addAction(action(c, m.snap.label("stop"), TasbihActionReceiver.STOP));
        try { nm.notify(NOTIF_ID, b.build()); } catch (SecurityException e) { /* permission withdrawn meanwhile */ }
    }

    private static NotificationCompat.Action action(Context c, String title, String op) {
        PendingIntent pi = TasbihActionReceiver.pending(c, op, "ongoing");
        // Counting needs no unlock (it only queues; the app merges it on the next open)
        return new NotificationCompat.Action.Builder(0, title, pi).setAuthenticationRequired(false).build();
    }

    /**
     * The channel (1 Jan 2027): IMPORTANCE_DEFAULT with no sound and no vibration, instead of the first channel's
     * IMPORTANCE_LOW. A LOW channel puts the notification in the shade's "Silent" group, drawn collapsed, so +1 and
     * Undo were hidden until it was expanded. At DEFAULT it sits with the other notifications (an ongoing one near the
     * top, usually drawn expanded, buttons showing) and still makes no sound, no vibration and no heads-up (that is
     * HIGH's); the notification itself is setSilent and alerts only once. A channel's importance can't change once
     * made, so this is a new channel id and the old one is deleted.
     */
    private static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(OLD_CHANNEL) != null) nm.deleteNotificationChannel(OLD_CHANNEL);
        if (nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, c.getString(R.string.zw_tb_channel), NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription(c.getString(R.string.zw_tb_channel_desc));
        ch.setSound(null, null);
        ch.enableVibration(false);
        ch.enableLights(false);
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }
}

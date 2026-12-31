package com.zad.app.widget;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.app.PendingIntent;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;
import com.zad.app.ZadWidgetsPlugin;
import org.json.JSONObject;

/**
 * The tasbīḥ +1 / Undo / ⇄ from the tasbīḥ widget, and +1 / Undo / Stop from the counting notification
 * (src/tasbih-widget.js). Each tap appends an entry to the tasbīḥ queue (WidgetStore.appendTb: worked out under the
 * lock from the snapshot and the queue as they are, both read inside it, TasbihModel; refused when the queue is full,
 * the widget then saying "Open Zad to keep counting"), redraws the widget and the notification at once, and,
 * when Zad is running, has it merge straight away (ZadWidgetsPlugin.pendingChanged); otherwise the app merges on its
 * next open or resume (src/pending.js). Nothing here needs the phone unlocked.
 * A +1 that finishes the set stamps "stopped", so the counting notification goes (it comes back when the app counts
 * again); Stop, and swiping the notification away, do the same. A short vibration follows the counter's Vibrate
 * setting (snapshot.tasbih.vibrate: every tap / only at the end of a round / off) when the phone allows it.
 */
public class TasbihActionReceiver extends BroadcastReceiver {
    static final String ACTION = "com.zad.app.widget.TASBIH";
    static final String EXTRA_OP = "op", EXTRA_SRC = "src";
    static final String PLUS = "plus", UNDO = "undo", NEXT = "next", STOP = "stop";

    /** A broadcast for one button; the data URI keeps each (source, op) its own PendingIntent. */
    static PendingIntent pending(Context c, String op, String src) {
        Intent i = new Intent(c, TasbihActionReceiver.class)
            .setAction(ACTION)
            .setData(Uri.parse("zadtb://" + src + "/" + op))
            .putExtra(EXTRA_OP, op)
            .putExtra(EXTRA_SRC, src);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return;
        Context c = context.getApplicationContext();
        String op = intent.getStringExtra(EXTRA_OP), src = "ongoing".equals(intent.getStringExtra(EXTRA_SRC)) ? "ongoing" : "widget";
        boolean queued = false;
        try {
            queued = handle(c, op, src, System.currentTimeMillis());
        } catch (Exception e) {
            Log.w("ZadTasbih", "tasbih action failed", e);
        }
        TasbihUpdater.update(c);
        if (queued) ZadWidgetsPlugin.pendingChanged();
    }

    /** Queue what the button does. Returns whether an entry was queued. */
    static boolean handle(Context c, String op, String src, long now) {
        if (STOP.equals(op)) { WidgetStore.setTbStopped(c, now); return false; }
        final String[] event = { null };
        final String[] vibrate = { "every" };
        // The snapshot and the queue are read together under the queue's lock (appendTb): the app storing a new
        // snapshot drops the ids it has merged from the queue in the same locked step (WidgetStore.write), so a snapshot
        // read before the lock could meet a queue already trimmed and count the tap on the wrong step
        JSONObject e = WidgetStore.appendTb(c, (json, q) -> {
            final TasbihModel.Snap snap = TasbihModel.parse(json);
            if (snap == null) return null;
            if (PLUS.equals(op)) {
                TasbihModel m = TasbihModel.build(snap, q, now, 0);
                if (m != null) vibrate[0] = m.vibrate;
                TasbihModel.Tap t = TasbihModel.tapEntry(snap, q, now, src);
                if (t == null) return null;
                event[0] = t.event;
                return t.entry;
            }
            if (UNDO.equals(op)) return TasbihModel.undoEntry(snap, q, now, src);
            if (NEXT.equals(op)) return TasbihModel.switchEntry(snap, q, now, src);
            return null;
        });
        if (e == null) return false;
        if ("set".equals(event[0])) WidgetStore.setTbStopped(c, now); // the set is finished: the notification goes
        if (event[0] != null) buzz(c, vibrate[0], !"tick".equals(event[0]));
        return true;
    }

    /** A light tick, or two firm pulses at the end of a round, a step or the set (as the counter). Never fails. */
    private static void buzz(Context c, String setting, boolean end) {
        if ("off".equals(setting) || ("round".equals(setting) && !end)) return;
        try {
            Vibrator v = (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(end ? VibrationEffect.createWaveform(new long[] { 0, 60, 90, 60 }, -1) : VibrationEffect.createOneShot(18, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(end ? 150 : 18);
            }
        } catch (Exception ignored) { /* optional */ }
    }
}

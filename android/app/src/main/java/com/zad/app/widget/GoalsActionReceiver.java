package com.zad.app.widget;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;
import com.zad.app.ZadWidgetsPlugin;
import org.json.JSONObject;

/**
 * The Goals widget's +1 / ✓ on a goal entered by hand (src/goals-widget.js). A tap appends an entry to the goals queue
 * (WidgetStore.appendGl: worked out under the lock from the snapshot and the queue as they are, GoalsModel.tapEntry;
 * nothing when the goal has no button now or the queue is full), redraws the Goals widgets at once with it laid over,
 * and, when Zad is running, has it merge straight away (ZadWidgetsPlugin.pendingChanged); otherwise the app merges on
 * its next open or resume (src/pending.js). It never opens the app, and needs no unlocking.
 */
public class GoalsActionReceiver extends BroadcastReceiver {
    static final String ACTION = "com.zad.app.widget.GOAL";
    static final String EXTRA_GOAL = "goal";

    /** A broadcast for one goal's button; the data URI keeps each goal its own PendingIntent. */
    static PendingIntent pending(Context c, String goalId) {
        Intent i = new Intent(c, GoalsActionReceiver.class)
            .setAction(ACTION)
            .setData(Uri.parse("zadgoal://widget/" + Uri.encode(goalId)))
            .putExtra(EXTRA_GOAL, goalId);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return;
        Context c = context.getApplicationContext();
        String goal = intent.getStringExtra(EXTRA_GOAL);
        boolean queued = false;
        try {
            final long now = System.currentTimeMillis();
            JSONObject e = WidgetStore.appendGl(c, (json, q) -> GoalsModel.tapEntry(json, q, now, goal));
            queued = e != null;
        } catch (Exception ex) {
            Log.w("ZadGoals", "goal action failed", ex);
        }
        GoalsUpdater.update(c);
        if (queued) ZadWidgetsPlugin.pendingChanged();
    }
}

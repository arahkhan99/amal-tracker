package com.zad.app.widget;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.TimeZone;

/**
 * Boundary tick (from WidgetUpdater's alarm), clock / time-zone changes, the exact-alarm permission changing, a restart
 * or an app update: redraw the widgets, the tile and the Now notification (and re-arm the alarm). A time-zone change
 * also posts the quiet "Open Zad to update" notice (TimeZoneNotice) when the snapshot is another zone's.
 */
public class WidgetTickReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && Intent.ACTION_TIMEZONE_CHANGED.equals(intent.getAction())) {
            // Read the new zone now, as Android does for a running app (its own update may come after this broadcast)
            TimeZone.setDefault(null);
            TimeZoneNotice.onChanged(context.getApplicationContext());
        }
        WidgetUpdater.updateAll(context);
    }
}

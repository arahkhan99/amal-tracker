package com.zad.app.widget;

import android.content.ComponentName;
import android.content.Context;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import com.zad.app.R;

/**
 * Quick Settings tile (Android 7+): "Log ʿAsr · On time" while a prayer is open; one tap logs it On time through the
 * pending-log queue. On Jumuʿah (Zuhr shown as Jumuʿah: focusJumuah) it reads "Log Jumuʿah · Congregation" and logs
 * congregation, as the one tap in the app does (owner, 31 Dec 2026). Otherwise through the
 * pending-log queue (as the small widget), and then moves straight on: unavailable with the next prayer (no Undo; a
 * mistaken tap is put right in the app). When nothing is open it is unavailable ("Nothing to log now", "Zuhr begins 11:50").
 * On an excused day it is unavailable too (remembrance is on the widget and the Now notification), and reads exactly
 * as after a log: "Nothing to log now" with the next prayer's time. The tile shows on a locked phone, so it must never
 * tell that the day is excused (privacy audit 24 Dec 2026, C1).
 * With "Show times only" on it never shows what is logged: while a prayer's time is in it reads
 * "Log ʿAsr · On time" (whatever is logged, also after a tap and on an excused day), otherwise unavailable with the
 * next time. A tap then logs On time only if the prayer is really open; otherwise it does nothing.
 * It logs straight away, also on a locked phone (it only queues; nothing is shown that the lock screen hides).
 */
public class ZadTileService extends TileService {

    /** Ask the system to redraw the tile (it calls onStartListening when the panel is open). */
    static void requestUpdate(Context c) {
        try { TileService.requestListeningState(c, new ComponentName(c, ZadTileService.class)); }
        catch (Exception ignored) { /* tile not added, or not allowed right now */ }
    }

    @Override
    public void onStartListening() {
        super.onStartListening();
        refresh();
    }

    @Override
    public void onClick() {
        super.onClick();
        WidgetModel m = WidgetModel.build(this, System.currentTimeMillis(), true);
        if (m != null && "now".equals(m.mode) && "log".equals(m.action)) {
            LogActionReceiver.log(this, m.focusDate, m.focusP, m.focusJumuah ? "congregation" : "ontime", "tile");
        }
        refresh();
    }

    private boolean timesOnly() {
        return WidgetModel.flag(WidgetStore.read(this), "showTimesOnly");
    }

    private void refresh() {
        Tile t = getQsTile();
        if (t == null) return;
        boolean timesOnly = timesOnly();
        // Times only: the times-only model (mode "now" whenever a prayer's time is in, whatever is logged)
        WidgetModel m = WidgetModel.build(this, System.currentTimeMillis(), !timesOnly);
        String label, sub;
        int state;
        if (m != null && timesOnly && !"next".equals(m.mode)) {
            label = m.label("logTile", m.focusName, null);
            sub = m.label(m.focusJumuah ? "congregation" : "onTime");
            state = Tile.STATE_ACTIVE;
        } else if (m != null && "now".equals(m.mode) && "log".equals(m.action)) {
            label = m.label("logTile", m.focusName, null);
            sub = m.label(m.focusJumuah ? "congregation" : "onTime");
            state = Tile.STATE_ACTIVE;
        } else {
            label = m != null ? m.label("nothingOpen") : getString(R.string.zw_tile_label);
            // "Zuhr begins 11:50": in mode "next" the countdown label; on an excused day (mode "now", remembrance) the
            // same words for the next prayer, so it looks just like a logged prayer
            sub = m == null ? null : "next".equals(m.mode) ? m.countdownLabel
                : m.nextName != null ? m.label("begins", m.nextName, m.nextTimeLabel) : null;
            state = Tile.STATE_UNAVAILABLE;
        }
        t.setIcon(Icon.createWithResource(this, R.drawable.ic_stat_zad));
        t.setState(state);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            t.setLabel(label);
            t.setSubtitle(sub);
            t.setContentDescription(sub != null ? label + ", " + sub : label);
        } else {
            t.setLabel(sub != null && state == Tile.STATE_ACTIVE ? label + " · " + sub : label);
        }
        t.updateTile();
    }
}

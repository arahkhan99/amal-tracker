package com.zad.app;

import android.app.StatusBarManager;
import android.content.ComponentName;
import android.graphics.drawable.Icon;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.zad.app.widget.ReminderCanceller;
import com.zad.app.widget.WidgetStore;
import com.zad.app.widget.WidgetUpdater;
import com.zad.app.widget.ZadShortcuts;
import com.zad.app.widget.ZadTileService;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Bridge from the web app to the home-screen widgets, the Quick Settings tile and the ongoing "Now" notification
 * (src/widget-bridge.js, src/pending.js).
 * - setSnapshot({ json }) stores the snapshot (src/widgets.js buildSnapshot) and redraws everything.
 * - setReminders({ json }) stores which reminder ids belong to which prayer (src/notify.js reminderMap), so a
 *   one-tap log can cancel them at once (widget/ReminderCanceller).
 * - armSnooze({ ids }) / snooze({ json }): the reminders' buttons that don't open the app: Snooze ("Snooze 10 min",
 *   or the length chosen in Settings) and, since 31 Dec 2026, In congregation / On time (widget/ReminderSnooze,
 *   widget/LogActionReceiver). armSnooze takes every reminder with buttons, not only those with Snooze, and the
 *   make-up nudge (extra.pub: its neutral lock-screen version).
 * - Event "pendingChanged": a one-tap log was queued while the app runs (pendingChanged()), so it merges at once.
 * - getPending() → { logs: [...], tasbih: [...], goals: [...] }: the one-tap queue the widgets, tile and notification
 *   wrote, the tasbīh queue (the tasbīh widget and the counting notification: widget/TasbihActionReceiver) and the goals
 *   queue (the Goals widget's +1 / ✓: widget/GoalsActionReceiver).
 * - clearPending({ ids: [...] }): remove the entries the app has handled (and anything malformed) from the three queues,
 *   then redraw. setSnapshot drops the tasbīh and goals entries its snapshot's tasbih.merged / goals.merged list
 *   (WidgetStore.write).
 * - setShortcuts({ items: [{ id, short, long, url, icon }] }): the app-icon shortcuts (src/shortcuts.js), published as
 *   dynamic shortcuts by widget/ZadShortcuts, which keeps the first one ("Log ʿAsr") right at prayer boundaries.
 * - clear(): Reset all data (src/reset.js): remove the snapshot, the one-tap queue, the reminder map and the app-icon
 *   shortcuts, then redraw (the widgets show "Open Zad to update", the tile its default, the Now notification goes).
 * - requestAddTile() → { result, added } on Android 13+ (the system's "Add tile" prompt; result is the
 *   StatusBarManager code: 2 added, 1 already added, 0 not added, 1000+ an error), { unsupported: true } before.
 */
@CapacitorPlugin(name = "ZadWidgets")
public class ZadWidgetsPlugin extends Plugin {
    /** The running app's plugin, if any (the app's process may be running without it: a broadcast woke it). */
    private static volatile java.lang.ref.WeakReference<ZadWidgetsPlugin> live = null;

    @Override
    public void load() {
        live = new java.lang.ref.WeakReference<>(this);
        // The "Prayer reminders" and "Quiet notes" channels, before the web app schedules anything on them (created once)
        com.zad.app.widget.ReminderSnooze.ensureChannels(getContext());
    }

    /**
     * Event "pendingChanged": a one-tap log was queued (widget, tile, Now notification, a reminder's button) while
     * Zad's process runs, so the app merges it at once (src/widget-bridge.js) rather than on its next resume.
     * Nothing happens when the app isn't running; it merges when it opens.
     */
    public static void pendingChanged() {
        java.lang.ref.WeakReference<ZadWidgetsPlugin> ref = live;
        ZadWidgetsPlugin p = ref == null ? null : ref.get();
        if (p == null || p.getBridge() == null) return;
        try {
            p.notifyListeners("pendingChanged", new JSObject());
        } catch (Exception e) {
            // the app merges on its next resume anyway
        }
    }

    @PluginMethod
    public void setSnapshot(PluginCall call) {
        String json = call.getString("json");
        if (json == null || json.isEmpty()) {
            call.reject("json is required");
            return;
        }
        WidgetStore.write(getContext(), json);
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void setReminders(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is required");
            return;
        }
        ReminderCanceller.write(getContext(), json);
        call.resolve();
    }

    /** armSnooze({ ids }): after a reschedule, give these reminders buttons that don't open the app (widget/ReminderSnooze). */
    @PluginMethod
    public void armSnooze(PluginCall call) {
        try {
            com.zad.app.widget.ReminderSnooze.arm(getContext(), call.getArray("ids"));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not arm snooze", e);
        }
    }

    /** snooze({ json }): a Snooze tap that opened the app (a reminder the plugin built itself): snooze it natively. */
    @PluginMethod
    public void snooze(PluginCall call) {
        try {
            com.zad.app.widget.ReminderSnooze.snooze(getContext(), call.getString("json"));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not snooze", e);
        }
    }

    @PluginMethod
    public void setShortcuts(PluginCall call) {
        JSArray items = call.getArray("items");
        ZadShortcuts.set(getContext(), items == null ? "[]" : items.toString());
        // Keeps the boundary tick running for the first shortcut, even with no widget placed
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void reload(PluginCall call) {
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void getSnapshot(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("json", WidgetStore.read(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        JSONArray all = WidgetStore.pending(getContext());
        JSArray logs = new JSArray();
        for (int i = 0; i < all.length(); i++) {
            JSONObject e = all.optJSONObject(i);
            if (e != null) logs.put(e);
        }
        // The tasbīh +1 / Undo / ⇄ queue (src/tasbih-widget.js applyTasbihQueue)
        JSONArray tb = WidgetStore.tasbihQueue(getContext());
        JSArray tasbih = new JSArray();
        for (int i = 0; i < tb.length(); i++) {
            JSONObject e = tb.optJSONObject(i);
            if (e != null) tasbih.put(e);
        }
        // The Goals widget's +1 / ✓ queue (src/goals-widget.js applyGoalsQueue)
        JSONArray gl = WidgetStore.goalsQueue(getContext());
        JSArray goals = new JSArray();
        for (int i = 0; i < gl.length(); i++) {
            JSONObject e = gl.optJSONObject(i);
            if (e != null) goals.put(e);
        }
        JSObject ret = new JSObject();
        ret.put("logs", logs);
        ret.put("tasbih", tasbih);
        ret.put("goals", goals);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearPending(PluginCall call) {
        JSArray ids = call.getArray("ids");
        Set<String> set = new HashSet<>();
        if (ids != null) for (int i = 0; i < ids.length(); i++) {
            String id = ids.optString(i, null);
            if (id != null) set.add(id);
        }
        WidgetStore.clearPending(getContext(), set);
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        WidgetStore.clearAll(getContext());
        ZadShortcuts.set(getContext(), "[]");
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void requestAddTile(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33) {
            JSObject ret = new JSObject();
            ret.put("unsupported", true);
            call.resolve(ret);
            return;
        }
        StatusBarManager sbm = getContext().getSystemService(StatusBarManager.class);
        if (sbm == null) {
            JSObject ret = new JSObject();
            ret.put("unsupported", true);
            call.resolve(ret);
            return;
        }
        try {
            sbm.requestAddTileService(
                new ComponentName(getContext(), ZadTileService.class),
                getContext().getString(R.string.zw_tile_label),
                Icon.createWithResource(getContext(), R.drawable.ic_stat_zad),
                getContext().getMainExecutor(),
                result -> {
                    JSObject ret = new JSObject();
                    ret.put("result", result);
                    ret.put("added", result == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED
                        || result == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED);
                    call.resolve(ret);
                });
        } catch (Exception e) {
            call.reject("Could not ask to add the tile", e);
        }
    }
}

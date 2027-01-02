package com.zad.app;

import android.view.KeyEvent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Count with the volume buttons (1 Jan 2027): while the tasbīḥ counter is open (src/views/tools/tasbih.js
 * volumeKeys), each press of volume up or down is sent to the app as a "press" event ({ dir: "up" | "down" }) and
 * the volume doesn't change. Everywhere else the buttons set the volume as usual.
 * - enable({ on }): the counter opened / closed (or the setting "Count with volume buttons" switched).
 * MainActivity.dispatchKeyEvent asks handle() first. A press is taken only while enabled AND the app is listening
 * ("press" listener), so a reloaded page that never enabled it, or a crash, can't leave the buttons dead. A held
 * button counts once (repeats and the key-up are swallowed, not counted). With the screen off the keys never reach
 * the activity, so the phone's own volume handling is untouched then.
 */
@CapacitorPlugin(name = "ZadVolume")
public class ZadVolumePlugin extends Plugin {
    private static volatile ZadVolumePlugin live = null;
    private volatile boolean enabled = false;

    @Override
    public void load() {
        live = this;
        enabled = false;
    }

    @Override
    protected void handleOnDestroy() {
        enabled = false;
        if (live == this) live = null;
    }

    @PluginMethod
    public void enable(PluginCall call) {
        enabled = Boolean.TRUE.equals(call.getBoolean("on", false));
        call.resolve();
    }

    /** From MainActivity.dispatchKeyEvent: true when the key was a counted (or swallowed) volume press. */
    static boolean handle(KeyEvent e) {
        ZadVolumePlugin p = live;
        if (p == null || !p.enabled || e == null) return false;
        int code = e.getKeyCode();
        if (code != KeyEvent.KEYCODE_VOLUME_UP && code != KeyEvent.KEYCODE_VOLUME_DOWN) return false;
        if (!p.hasListeners("press")) return false;
        if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
            JSObject d = new JSObject();
            d.put("dir", code == KeyEvent.KEYCODE_VOLUME_UP ? "up" : "down");
            try {
                p.notifyListeners("press", d);
            } catch (Exception ex) {
                return false; // the bridge is gone: let the volume change
            }
        }
        return true;
    }
}

package com.zad.app;

import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The phone's text size for Settings → Appearance → Text size → "Match phone" (src/appearance.js).
 * - get() → { scale }: the system font scale (1 = standard; Android 14 goes up to 2).
 * - The WebView's own text zoom is set to 100 %: by default Android's WebView scales text alone by the font scale,
 *   which overflows fixed-height rows and buttons. Zad applies the scale itself, to the whole layout (--ui-scale),
 *   so it is applied once and boxes grow with their text.
 * A change of the system font size re-creates the activity (fontScale is not in the manifest's configChanges), so
 * the page reloads and reads it again; the app also reads it each time it comes back to the front.
 * Local plugin, registered in MainActivity.
 */
@CapacitorPlugin(name = "ZadText")
public class ZadTextPlugin extends Plugin {
    @Override
    public void load() {
        fixTextZoom();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        fixTextZoom();
    }

    private void fixTextZoom() {
        if (getActivity() == null) return;
        getActivity().runOnUiThread(() -> {
            WebView w = getBridge() != null ? getBridge().getWebView() : null;
            if (w != null && w.getSettings().getTextZoom() != 100) w.getSettings().setTextZoom(100);
        });
    }

    @PluginMethod
    public void get(PluginCall call) {
        float scale = getContext().getResources().getConfiguration().fontScale;
        JSObject r = new JSObject();
        r.put("scale", (double) scale);
        call.resolve(r);
    }
}

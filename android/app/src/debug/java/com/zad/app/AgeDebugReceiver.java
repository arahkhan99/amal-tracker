package com.zad.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;

/**
 * Debug builds only: make ZadAgePlugin answer with Play's FakeAgeSignalsManager (the emulator's app is not installed
 * from Play, so the real API answers APP_NOT_OWNED).
 *   adb shell am broadcast -n com.zad.app/.AgeDebugReceiver -a com.zad.app.debug.AGE \
 *     [--ez applies true] [--ei access 1] [--ei lower 0] [--ei upper 12] [--ei source 2] [--ei change 2] [--ei error -3]
 *   adb shell am broadcast -n com.zad.app/.AgeDebugReceiver -a com.zad.app.debug.AGE_CLEAR   (back to Play)
 * access: AgeSignalsStatus (1 SHARED, 2 NOT_SHARED, 3 VERIFICATION_REQUIRED); change: SignificantChangeStatus
 * (1 APPROVED, 2 PENDING, 3 DECLINED); source: AgeRangeSource (1-4 = TIER_A-D); error: an AgeSignalsErrorCode.
 * The app asks again when it next opens (src/age.js: at once while a screen is up, otherwise once a day; clear the
 * app's data or use Check again to ask sooner).
 */
public class AgeDebugReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Context c = context.getApplicationContext();
        android.content.SharedPreferences.Editor e = c.getSharedPreferences(ZadAgePlugin.DEBUG_PREFS, Context.MODE_PRIVATE).edit();
        if ("com.zad.app.debug.AGE_CLEAR".equals(intent.getAction())) {
            e.remove(ZadAgePlugin.KEY_FAKE).apply();
            return;
        }
        if (!"com.zad.app.debug.AGE".equals(intent.getAction())) return;
        try {
            JSONObject o = new JSONObject();
            o.put("applies", intent.getBooleanExtra("applies", true));
            for (String k : new String[] { "access", "lower", "upper", "source", "change", "error" }) {
                if (intent.hasExtra(k)) o.put(k, intent.getIntExtra(k, 0));
            }
            e.putString(ZadAgePlugin.KEY_FAKE, o.toString()).apply();
        } catch (Exception ex) {
            // ignore: a malformed broadcast
        }
    }
}

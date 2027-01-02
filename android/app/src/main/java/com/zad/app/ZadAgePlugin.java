package com.zad.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.agesignals.AgeSignalsAccessRequest;
import com.google.android.play.agesignals.AgeSignalsAccessResult;
import com.google.android.play.agesignals.AgeSignalsException;
import com.google.android.play.agesignals.AgeSignalsManager;
import com.google.android.play.agesignals.AgeSignalsManagerFactory;
import com.google.android.play.agesignals.AgeSignalsRequest;
import com.google.android.play.agesignals.AgeSignalsResult;
import com.google.android.play.agesignals.ApplicableAgeFeaturesRequest;
import com.google.android.play.agesignals.ApplicableAgeFeaturesResult;
import com.google.android.play.agesignals.model.AgeRangeSource;
import com.google.android.play.agesignals.model.AgeSignalsErrorCode;
import com.google.android.play.agesignals.model.AgeSignalsStatus;
import com.google.android.play.agesignals.model.ApplicableAgeFeature;
import com.google.android.play.agesignals.model.SignificantChangeStatus;
import com.google.android.play.agesignals.testing.FakeAgeSignalsManager;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

/**
 * The age range Google Play already holds for this user (Play Age Signals API, com.google.android.play:age-signals),
 * for src/age.js (US app-store age laws; Zad is for 13 and over and asks for no birthday or ID).
 * get() → { platform: "android", applies, access, lower, upper, source, change } or { platform, error, retry }:
 *  1. getApplicableAgeFeatures: applies = MANDATORY_SHARING is in the set (the user is in a region where Play shares
 *     the age range on a mandatory basis: Texas, California from Jan 2027 ...). Elsewhere nothing more is asked, so
 *     nobody outside those regions sees Play's "share your age range?" prompt, and the answer is { applies: false }.
 *  2. requestAgeSignalsAccess (required before checkAgeSignals since 0.0.4; Play shows no prompt where sharing is
 *     mandatory): access = SHARED, NOT_SHARED or VERIFICATION_REQUIRED.
 *  3. checkAgeSignals, only when SHARED: lower / upper (the age band, inclusive; upper null for the top band),
 *     source (TIER_A self-declared, TIER_B a parent in Family Link, TIER_C estimated, TIER_D ID-checked) and change
 *     (significant-change approval for a supervised account: APPROVED, PENDING, DECLINED, or null).
 * The install id and approval dates Play also returns are not read: nothing here leaves the phone, and src/age.js keeps
 * only the range bucket. Errors resolve (never reject) with the AgeSignalsErrorCode and whether Google says it may pass.
 * Debug builds only: a fake answer for testing (src/debug AgeDebugReceiver writes it; FakeAgeSignalsManager answers).
 * Local plugin, registered in MainActivity.
 */
@CapacitorPlugin(name = "ZadAge")
public class ZadAgePlugin extends Plugin {
    static final String DEBUG_PREFS = "zad_age_debug";
    static final String KEY_FAKE = "fake";

    @PluginMethod
    public void get(PluginCall call) {
        final AgeSignalsManager m;
        try {
            m = manager(getContext());
        } catch (Throwable t) {
            call.resolve(error(AgeSignalsErrorCode.INTERNAL_ERROR));
            return;
        }
        m.getApplicableAgeFeatures(ApplicableAgeFeaturesRequest.builder().build())
            .addOnSuccessListener(f -> {
                Set<Integer> features = f == null ? null : f.features();
                if (features == null || !features.contains(ApplicableAgeFeature.MANDATORY_SHARING)) {
                    JSObject r = base();
                    r.put("applies", false);
                    call.resolve(r);
                    return;
                }
                AgeSignalsAccessRequest.Builder b = AgeSignalsAccessRequest.builder();
                if (getActivity() != null) b.setActivity(getActivity());
                m.requestAgeSignalsAccess(b.build())
                    .addOnSuccessListener(a -> {
                        Integer st = a == null ? null : a.ageSignalsStatus();
                        if (!Integer.valueOf(AgeSignalsStatus.SHARED).equals(st)) {
                            JSObject r = base();
                            r.put("applies", true);
                            r.put("access", accessName(st));
                            call.resolve(r);
                            return;
                        }
                        m.checkAgeSignals(AgeSignalsRequest.builder().build())
                            .addOnSuccessListener(res -> call.resolve(answer(res)))
                            .addOnFailureListener(e -> call.resolve(error(e)));
                    })
                    .addOnFailureListener(e -> call.resolve(error(e)));
            })
            .addOnFailureListener(e -> call.resolve(error(e)));
    }

    private static JSObject base() {
        JSObject r = new JSObject();
        r.put("platform", "android");
        return r;
    }

    private static JSObject answer(AgeSignalsResult res) {
        JSObject r = base();
        r.put("applies", true);
        r.put("access", "SHARED");
        if (res == null) return r;
        r.put("lower", res.ageLower() == null ? JSONObject.NULL : res.ageLower());
        r.put("upper", res.ageUpper() == null ? JSONObject.NULL : res.ageUpper());
        r.put("source", sourceName(res.ageRangeSource()));
        r.put("change", changeName(res.significantChangeStatus()));
        return r;
    }

    static String accessName(Integer s) {
        if (s == null) return "UNSPECIFIED";
        switch (s) {
            case AgeSignalsStatus.SHARED: return "SHARED";
            case AgeSignalsStatus.NOT_SHARED: return "NOT_SHARED";
            case AgeSignalsStatus.VERIFICATION_REQUIRED: return "VERIFICATION_REQUIRED";
            default: return "UNSPECIFIED";
        }
    }

    static Object sourceName(Integer s) {
        if (s == null) return JSONObject.NULL;
        switch (s) {
            case AgeRangeSource.TIER_A: return "TIER_A";
            case AgeRangeSource.TIER_B: return "TIER_B";
            case AgeRangeSource.TIER_C: return "TIER_C";
            case AgeRangeSource.TIER_D: return "TIER_D";
            default: return JSONObject.NULL;
        }
    }

    static Object changeName(Integer s) {
        if (s == null) return JSONObject.NULL;
        switch (s) {
            case SignificantChangeStatus.APPROVED: return "APPROVED";
            case SignificantChangeStatus.PENDING: return "PENDING";
            case SignificantChangeStatus.DECLINED: return "DECLINED";
            default: return JSONObject.NULL;
        }
    }

    private static JSObject error(Exception e) {
        return error(e instanceof AgeSignalsException ? ((AgeSignalsException) e).getErrorCode() : AgeSignalsErrorCode.INTERNAL_ERROR);
    }

    private static JSObject error(int code) {
        JSObject r = base();
        r.put("error", code);
        r.put("retry", retryable(code));
        return r;
    }

    /** Google's error table: these may pass (no connection, Play busy or out of date); the others won't by retrying. */
    static boolean retryable(int code) {
        switch (code) {
            case AgeSignalsErrorCode.API_NOT_AVAILABLE:
            case AgeSignalsErrorCode.PLAY_STORE_NOT_FOUND:
            case AgeSignalsErrorCode.NETWORK_ERROR:
            case AgeSignalsErrorCode.PLAY_SERVICES_NOT_FOUND:
            case AgeSignalsErrorCode.CANNOT_BIND_TO_SERVICE:
            case AgeSignalsErrorCode.PLAY_STORE_VERSION_OUTDATED:
            case AgeSignalsErrorCode.PLAY_SERVICES_VERSION_OUTDATED:
            case AgeSignalsErrorCode.CLIENT_TRANSIENT_ERROR:
                return true;
            default: // APP_NOT_OWNED (not installed from Play, or no Google account), SDK_VERSION_OUTDATED, DEVICE_NOT_SUPPORTED, INTERNAL_ERROR
                return false;
        }
    }

    /** Play's manager; in a debuggable build with a fake answer set (AgeDebugReceiver), the testing fake instead. */
    private static AgeSignalsManager manager(Context c) {
        boolean debuggable = (c.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debuggable) {
            SharedPreferences p = c.getSharedPreferences(DEBUG_PREFS, Context.MODE_PRIVATE);
            String raw = p.getString(KEY_FAKE, null);
            if (raw != null && !raw.isEmpty()) {
                try {
                    return fake(new JSONObject(raw));
                } catch (Exception e) {
                    // a malformed fake: use Play
                }
            }
        }
        return AgeSignalsManagerFactory.create(c.getApplicationContext());
    }

    /**
     * FakeAgeSignalsManager from { applies, access, lower, upper, source, change, error }: applies (default true),
     * access (AgeSignalsStatus int, default SHARED), lower / upper / source / change (ints, optional), error (an
     * AgeSignalsErrorCode: checkAgeSignals fails with it).
     */
    static AgeSignalsManager fake(JSONObject o) {
        FakeAgeSignalsManager f = new FakeAgeSignalsManager();
        Set<Integer> features = o.optBoolean("applies", true) ? new HashSet<>(Collections.singleton(ApplicableAgeFeature.MANDATORY_SHARING)) : new HashSet<>();
        f.setNextApplicableAgeFeaturesResult(ApplicableAgeFeaturesResult.builder().setFeatures(features).build());
        f.setNextAgeSignalsAccessResult(AgeSignalsAccessResult.builder().setAgeSignalsStatus(o.optInt("access", AgeSignalsStatus.SHARED)).build());
        if (o.has("error")) {
            f.setNextAgeSignalsException(new AgeSignalsException(o.optInt("error", AgeSignalsErrorCode.INTERNAL_ERROR)));
        } else {
            f.setNextAgeSignalsResult(AgeSignalsResult.builder()
                .setAgeLower(o.has("lower") && !o.isNull("lower") ? o.optInt("lower") : null)
                .setAgeUpper(o.has("upper") && !o.isNull("upper") ? o.optInt("upper") : null)
                .setAgeRangeSource(o.has("source") ? o.optInt("source") : null)
                .setSignificantChangeStatus(o.has("change") ? o.optInt("change") : null)
                .build());
        }
        return f;
    }
}

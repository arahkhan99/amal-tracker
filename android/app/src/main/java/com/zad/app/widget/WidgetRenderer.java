package com.zad.app.widget;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import com.zad.app.MainActivity;
import com.zad.app.R;

/**
 * Builds the RemoteViews for each widget size from a WidgetModel, in the OG Calm look (light and dark follow the
 * phone through values-night, so no colour is set from code).
 * - Small: the current prayer, its countdown and one On time button.
 * - Medium: the same with the one-tap buttons (brothers: Congregation then On time; sisters: On time) and the
 *   day's five dots; when nothing is open, the day's five times.
 * - Medium tall: the medium widget with the day's five times above the buttons (a medium stretched taller).
 * - Large: the day's five prayers, the open one with its buttons.
 * Every Zad widget follows its own size, whichever one was placed (sizeFor / responsive): a small one stretched
 * wide becomes the medium, a medium stretched tall gains the times, a large one shrunk becomes the medium.
 * The buttons send a broadcast to LogActionReceiver (no app launch); everything else opens the app.
 * Sunnah chips (WidgetModel.chips: the open prayer's before its fard is logged, and Witr after ʿIshāʾ until Fajr):
 * "○ 4 before  ○ 2 after  ○ Witr", one tap ticks or clears (LogActionReceiver.chip). In the medium in the dots' place
 * (from MEDIUM_CHIPS_H), in the large under that prayer's row. Never on the small or a short medium; with chips the
 * taller kinds start higher (TALL_CHIPS_H, LARGE_CHIPS_H) so the buttons are never cut off.
 */
final class WidgetRenderer {
    /**
     * The _SHORT kinds leave out the "Now" line (and, small, the "left · until" line) so the buttons always fit;
     * SMALL_TALL adds the day's five times under the countdown; MEDIUM_TALL adds them above the buttons.
     */
    enum Size { SMALL_SHORT, SMALL, SMALL_TALL, MEDIUM_SHORT, MEDIUM, MEDIUM_TALL, LARGE }

    /**
     * Widths (dp): from MEDIUM_W the medium fits (name and countdown side by side, two buttons); below WIDE_W its
     * buttons drop their icons so "Congregation" isn't cut off.
     */
    static final float MEDIUM_W = 250f, WIDE_W = 300f;
    /**
     * Heights (dp): below SHORT_H the short kinds; from TALL_H the medium gains the times above its buttons; from
     * SMALL_TALL_H a narrow widget shows the times; from LARGE_H the five rows of the large fit.
     * Checked on the debug preview screen (src/debug WidgetPreviewActivity).
     */
    static final float SHORT_H = 150f, TALL_H = 215f, SMALL_TALL_H = 270f, LARGE_H = 300f;
    /**
     * With sunnah chips (dp): the medium shows them from MEDIUM_CHIPS_H; the times join them from TALL_CHIPS_H and
     * the large's rows from LARGE_CHIPS_H (below that, the medium tall with its chips).
     */
    static final float MEDIUM_CHIPS_H = 180f, TALL_CHIPS_H = 230f, LARGE_CHIPS_H = 330f;
    /** The large with last night's ʿIshāʾ open after midnight: its buttons (or Undo) and its chips under the header. */
    static final float LARGE_OFFLIST_CHIPS_H = 380f;

    /** The layout for a widget this size (dp). */
    static Size sizeFor(float w, float h) { return sizeFor(w, h, false); }

    /** chips: the model has sunnah chips to show (the taller kinds then need more room). */
    static Size sizeFor(float w, float h, boolean chips) { return sizeFor(w, h, chips ? LARGE_CHIPS_H : LARGE_H, chips); }

    private static Size sizeFor(float w, float h, float largeH, boolean chips) {
        if (w < MEDIUM_W) return h < SHORT_H ? Size.SMALL_SHORT : h >= SMALL_TALL_H ? Size.SMALL_TALL : Size.SMALL;
        if (h >= largeH) return Size.LARGE;
        if (h >= (chips ? TALL_CHIPS_H : TALL_H)) return Size.MEDIUM_TALL;
        return h < SHORT_H ? Size.MEDIUM_SHORT : Size.MEDIUM;
    }

    static RemoteViews forSize(Context c, WidgetModel m, String staleJson, float w, float h) {
        boolean chips = m != null && !m.chips.isEmpty();
        Size s = sizeFor(w, h, largeMinH(m), chips);
        return render(c, s, m, staleJson, w < WIDE_W, chips && (s != Size.MEDIUM || h >= MEDIUM_CHIPS_H));
    }

    /**
     * Android 12+: one RemoteViews holding every layout by the smallest size it needs; the launcher shows the
     * largest that fits the widget as it is now, and switches by itself while it is resized.
     */
    static RemoteViews responsive(Context c, WidgetModel m, String staleJson) {
        java.util.Map<android.util.SizeF, RemoteViews> map = new java.util.LinkedHashMap<>();
        boolean chips = m != null && !m.chips.isEmpty();
        map.put(new android.util.SizeF(40f, 40f), render(c, Size.SMALL_SHORT, m, staleJson));
        map.put(new android.util.SizeF(40f, SHORT_H), render(c, Size.SMALL, m, staleJson));
        map.put(new android.util.SizeF(40f, SMALL_TALL_H), render(c, Size.SMALL_TALL, m, staleJson));
        for (float w : new float[] { MEDIUM_W, WIDE_W }) {
            boolean narrow = w < WIDE_W;
            map.put(new android.util.SizeF(w, 40f), render(c, Size.MEDIUM_SHORT, m, staleJson, narrow, false));
            map.put(new android.util.SizeF(w, SHORT_H), render(c, Size.MEDIUM, m, staleJson, narrow, false));
            if (chips) map.put(new android.util.SizeF(w, MEDIUM_CHIPS_H), render(c, Size.MEDIUM, m, staleJson, narrow, true));
            map.put(new android.util.SizeF(w, chips ? TALL_CHIPS_H : TALL_H), render(c, Size.MEDIUM_TALL, m, staleJson, narrow, chips));
        }
        float largeH = largeMinH(m);
        map.put(new android.util.SizeF(MEDIUM_W, largeH), render(c, Size.LARGE, m, staleJson, true, chips));
        map.put(new android.util.SizeF(WIDE_W, largeH), render(c, Size.LARGE, m, staleJson, false, chips));
        return new RemoteViews(map);
    }

    private static final int[] DOT = { R.id.zw_dot0, R.id.zw_dot1, R.id.zw_dot2, R.id.zw_dot3, R.id.zw_dot4 };
    private static final int[] T_DOT = { R.id.zw_t0_dot, R.id.zw_t1_dot, R.id.zw_t2_dot, R.id.zw_t3_dot, R.id.zw_t4_dot };
    private static final int[] T_NAME = { R.id.zw_t0_name, R.id.zw_t1_name, R.id.zw_t2_name, R.id.zw_t3_name, R.id.zw_t4_name };
    private static final int[] V_DOT = { R.id.zw_v0_dot, R.id.zw_v1_dot, R.id.zw_v2_dot, R.id.zw_v3_dot, R.id.zw_v4_dot };
    private static final int[] V_NAME = { R.id.zw_v0_name, R.id.zw_v1_name, R.id.zw_v2_name, R.id.zw_v3_name, R.id.zw_v4_name };
    private static final int[] V_TIME = { R.id.zw_v0_time, R.id.zw_v1_time, R.id.zw_v2_time, R.id.zw_v3_time, R.id.zw_v4_time };
    private static final int[] T_TIME = { R.id.zw_t0_time, R.id.zw_t1_time, R.id.zw_t2_time, R.id.zw_t3_time, R.id.zw_t4_time };
    private static final int[] R_ROOT = { R.id.zw_r0, R.id.zw_r1, R.id.zw_r2, R.id.zw_r3, R.id.zw_r4 };
    private static final int[] R_ICON = { R.id.zw_r0_icon, R.id.zw_r1_icon, R.id.zw_r2_icon, R.id.zw_r3_icon, R.id.zw_r4_icon };
    private static final int[] R_NAME = { R.id.zw_r0_name, R.id.zw_r1_name, R.id.zw_r2_name, R.id.zw_r3_name, R.id.zw_r4_name };
    private static final int[] R_SUB = { R.id.zw_r0_sub, R.id.zw_r1_sub, R.id.zw_r2_sub, R.id.zw_r3_sub, R.id.zw_r4_sub };
    private static final int[] R_STATUS = { R.id.zw_r0_status, R.id.zw_r1_status, R.id.zw_r2_status, R.id.zw_r3_status, R.id.zw_r4_status };
    private static final int[] R_BTNS = { R.id.zw_r0_btns, R.id.zw_r1_btns, R.id.zw_r2_btns, R.id.zw_r3_btns, R.id.zw_r4_btns };
    private static final int[] R_CONG = { R.id.zw_r0_cong, R.id.zw_r1_cong, R.id.zw_r2_cong, R.id.zw_r3_cong, R.id.zw_r4_cong };
    private static final int[] R_ONTIME = { R.id.zw_r0_ontime, R.id.zw_r1_ontime, R.id.zw_r2_ontime, R.id.zw_r3_ontime, R.id.zw_r4_ontime };
    private static final int[] R_SOLO = { R.id.zw_r0_solo, R.id.zw_r1_solo, R.id.zw_r2_solo, R.id.zw_r3_solo, R.id.zw_r4_solo };
    private static final int[] R_REMEMBER = { R.id.zw_r0_remember, R.id.zw_r1_remember, R.id.zw_r2_remember, R.id.zw_r3_remember, R.id.zw_r4_remember };
    private static final int[] R_LOGGED = { R.id.zw_r0_logged, R.id.zw_r1_logged, R.id.zw_r2_logged, R.id.zw_r3_logged, R.id.zw_r4_logged };
    private static final int[] R_LOGGED_TEXT = { R.id.zw_r0_logged_text, R.id.zw_r1_logged_text, R.id.zw_r2_logged_text, R.id.zw_r3_logged_text, R.id.zw_r4_logged_text };
    private static final int[] R_CHIPS = { R.id.zw_r0_chips, R.id.zw_r1_chips, R.id.zw_r2_chips, R.id.zw_r3_chips, R.id.zw_r4_chips };
    private static final int[] SC = { R.id.zw_sc0, R.id.zw_sc1, R.id.zw_sc2, R.id.zw_sc3 };
    private static final int[] SC_RING = { R.id.zw_sc0_ring, R.id.zw_sc1_ring, R.id.zw_sc2_ring, R.id.zw_sc3_ring };
    private static final int[] SC_TEXT = { R.id.zw_sc0_text, R.id.zw_sc1_text, R.id.zw_sc2_text, R.id.zw_sc3_text };
    private static final int[] R_UNDO = { R.id.zw_r0_undo, R.id.zw_r1_undo, R.id.zw_r2_undo, R.id.zw_r3_undo, R.id.zw_r4_undo };

    private WidgetRenderer() {}

    static RemoteViews render(Context c, Size size, WidgetModel m, String staleJson) {
        return render(c, size, m, staleJson, false, false);
    }

    /**
     * narrow: a medium under WIDE_W (its buttons without icons). chips: room for the sunnah chips (ignored on the
     * small and the short medium).
     */
    static RemoteViews render(Context c, Size size, WidgetModel m, String staleJson, boolean narrow, boolean chips) {
        if (m == null) return message(c, staleJson);
        chips = chips && !m.chips.isEmpty();
        switch (size) {
            case SMALL_SHORT: return small(c, m, true, false);
            case SMALL: return small(c, m, false, false);
            case SMALL_TALL: return small(c, m, false, true);
            case MEDIUM_SHORT: return medium(c, m, false, true, narrow, false);
            case MEDIUM: return medium(c, m, false, false, narrow, chips);
            case MEDIUM_TALL: return medium(c, m, true, false, narrow, chips);
            default: return large(c, m, narrow, chips);
        }
    }

    /* ---------- deep links (handled by src/widget-bridge.js through @capacitor/app appUrlOpen) ---------- */

    static PendingIntent link(Context c, String url) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url), c, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, url.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static String logUrl(String p, String date) {
        return "zad://log?p=" + Uri.encode(p) + "&d=" + Uri.encode(date);
    }

    /** Tapping the widget (not a button): the focus prayer's log sheet, or the Today sheet. */
    private static String heroUrl(WidgetModel m) {
        return !"next".equals(m.mode) ? logUrl(m.focusP, m.focusDate) : "zad://today";
    }

    /** The label of a status, as the widgets write it. */
    static String statusLabel(WidgetModel m, String s) {
        switch (s) {
            case "congregation": return m.label("congregation");
            case "ontime": return m.label("onTime");
            case "madeup": return m.label("madeup");
            case "missed": return m.label("missed");
            case "excused": return m.label("excused");
            default: return "";
        }
    }

    /** What the tap logged, short: "✓ On time" / "Remembrance ✓". */
    static String tapShort(WidgetModel m) {
        if (m.tap == null) return "✓";
        return "remember".equals(m.tap.status) ? m.label("remembered") : "✓ " + statusLabel(m, m.tap.status);
    }

    /** What the tap logged, long: "ʿAsr logged ✓" / "Remembrance ✓". */
    static String tapLong(WidgetModel m) {
        if (m.tap != null && "remember".equals(m.tap.status)) return m.label("remembered");
        return m.label("logged", m.focusName, null);
    }

    /* ---------- shared pieces ---------- */

    private static void hero(RemoteViews v, Context c, WidgetModel m) {
        boolean next = "next".equals(m.mode);
        v.setTextViewText(R.id.zw_tag, m.label(next ? "next" : "now"));
        v.setViewVisibility(R.id.zw_tag_dot, next ? View.GONE : View.VISIBLE);
        v.setTextViewText(R.id.zw_name, m.focusName);
        // A count-down Chronometer ticks by itself (API 24+), so the widget only needs a redraw at boundaries
        // (WidgetUpdater). Its base is on the elapsed-realtime clock.
        v.setChronometer(R.id.zw_countdown, SystemClock.elapsedRealtime() + Math.max(0, m.countdownTo - m.builtAt), null, true);
        v.setChronometerCountDown(R.id.zw_countdown, true);
        v.setTextViewText(R.id.zw_countdown_label, m.countdownLabel);
        // The countdown ticks on its own, so a number here would go stale
        v.setContentDescription(R.id.zw_root, m.label(next ? "next" : "now") + " " + m.focusName + ", " + m.countdownLabel);
    }

    /** Direction A: the card tinted for the time of day (Today's band), redrawn at each prayer boundary. */
    private static void tint(RemoteViews v, WidgetModel m) {
        int bg;
        switch (m.band == null ? "" : m.band) {
            case "dawn": bg = R.drawable.zw_bg_dawn; break;
            case "afternoon": bg = R.drawable.zw_bg_afternoon; break;
            case "dusk": bg = R.drawable.zw_bg_dusk; break;
            case "night": bg = R.drawable.zw_bg_night; break;
            default: bg = R.drawable.zw_bg_day; break;
        }
        v.setInt(R.id.zw_root, "setBackgroundResource", bg);
    }

    /** The day, quiet, at the top: "Wed 25 Nov · 15 Jumada al-Akhirah 1448" (shorter as the widget narrows). */
    private static void date(RemoteViews v, WidgetModel m, String hijri, boolean withDay) {
        String h = hijri == null ? "" : hijri;
        String t = withDay && m.dateLabel != null ? (h.isEmpty() ? m.dateLabel : m.dateLabel + " · " + h) : h;
        v.setTextViewText(R.id.zw_date, t);
        v.setViewVisibility(R.id.zw_date, t.isEmpty() ? View.GONE : View.VISIBLE);
    }

    /** The bottom bar (zw_part_actions). Returns whether it shows anything. */
    private static boolean bottom(RemoteViews v, Context c, WidgetModel m, Size size) {
        v.setViewVisibility(R.id.zw_actions, View.GONE);
        v.setViewVisibility(R.id.zw_logged, View.GONE);
        v.setViewVisibility(R.id.zw_remember, View.GONE);
        if (m.showTimesOnly) return false;
        if ("now".equals(m.mode) && "log".equals(m.action)) {
            boolean solo = size == Size.SMALL || m.sister();
            v.setViewVisibility(R.id.zw_actions, View.VISIBLE);
            v.setViewVisibility(R.id.zw_btn_cong, solo ? View.GONE : View.VISIBLE);
            v.setViewVisibility(R.id.zw_btn_ontime, solo ? View.GONE : View.VISIBLE);
            v.setViewVisibility(R.id.zw_btn_solo, solo ? View.VISIBLE : View.GONE);
            String onTime = m.label("onTime"), cong = m.label("congregation");
            if (solo) {
                v.setTextViewText(R.id.zw_btn_solo_text, onTime);
                v.setOnClickPendingIntent(R.id.zw_btn_solo, LogActionReceiver.pending(c, m.focusDate, m.focusP, "ontime", "widget"));
                v.setContentDescription(R.id.zw_btn_solo, m.focusName + ": " + onTime);
            } else {
                v.setTextViewText(R.id.zw_btn_cong_text, cong);
                v.setTextViewText(R.id.zw_btn_ontime_text, onTime);
                v.setOnClickPendingIntent(R.id.zw_btn_cong, LogActionReceiver.pending(c, m.focusDate, m.focusP, "congregation", "widget"));
                v.setOnClickPendingIntent(R.id.zw_btn_ontime, LogActionReceiver.pending(c, m.focusDate, m.focusP, "ontime", "widget"));
                v.setContentDescription(R.id.zw_btn_cong, m.focusName + ": " + cong);
                v.setContentDescription(R.id.zw_btn_ontime, m.focusName + ": " + onTime);
            }
            return true;
        }
        if ("now".equals(m.mode) && "remember".equals(m.action)) {
            v.setViewVisibility(R.id.zw_remember, View.VISIBLE);
            v.setTextViewText(R.id.zw_remember_text, m.label(size == Size.SMALL ? "remembranceShort" : "remembrance"));
            v.setOnClickPendingIntent(R.id.zw_remember, LogActionReceiver.pending(c, m.focusDate, m.focusP, "remember", "widget"));
            v.setContentDescription(R.id.zw_remember, m.focusName + ": " + m.label("remembrance"));
            return true;
        }
        if ("logged".equals(m.mode) && m.tap != null) {
            v.setViewVisibility(R.id.zw_logged, View.VISIBLE);
            v.setTextViewText(R.id.zw_logged_text, size == Size.SMALL ? tapShort(m) : tapLong(m));
            v.setTextViewText(R.id.zw_undo_text, m.label("undo"));
            v.setOnClickPendingIntent(R.id.zw_undo, LogActionReceiver.pending(c, m.tap.date, m.tap.p, "undo", "widget"));
            v.setContentDescription(R.id.zw_undo, m.label("undo") + " " + m.focusName);
            return true;
        }
        return false;
    }

    private static int dotFor(String state) {
        switch (state) {
            case "congregation": return R.drawable.zw_dot_congregation;
            case "ontime": return R.drawable.zw_dot_ontime;
            case "madeup": return R.drawable.zw_dot_madeup;
            case "missed": return R.drawable.zw_dot_missed;
            case "excused": return R.drawable.zw_dot_excused;
            case "now": return R.drawable.zw_dot_open;
            default: return R.drawable.zw_dot_empty;
        }
    }

    private static int iconFor(String state) {
        switch (state) {
            case "congregation": return R.drawable.zw_st_congregation;
            case "ontime": return R.drawable.zw_st_ontime;
            case "madeup": return R.drawable.zw_st_madeup;
            case "missed": return R.drawable.zw_st_missed;
            case "excused": return R.drawable.zw_st_excused;
            case "now": return R.drawable.zw_st_now;
            case "due": return R.drawable.zw_st_due;
            default: return R.drawable.zw_st_upcoming;
        }
    }

    /** The five dots: hidden with Show times only and on an excused day. */
    private static void dots(RemoteViews v, WidgetModel m) {
        boolean show = !m.showTimesOnly && !m.excusedToday;
        v.setViewVisibility(R.id.zw_dots, show ? View.VISIBLE : View.GONE);
        if (!show) return;
        StringBuilder desc = new StringBuilder();
        for (int i = 0; i < 5 && i < m.prayers.size(); i++) {
            WidgetModel.Prayer x = m.prayers.get(i);
            v.setImageViewResource(DOT[i], dotFor(x.state));
            String s = statusLabel(m, x.state);
            if (!s.isEmpty()) desc.append(desc.length() > 0 ? ", " : "").append(x.name).append(" ").append(s);
        }
        v.setContentDescription(R.id.zw_dots, desc.toString());
    }

    /** The day's five times; the gold dot marks the prayer whose time is in. */
    private static void times(RemoteViews v, WidgetModel m) {
        for (int i = 0; i < 5 && i < m.prayers.size(); i++) {
            WidgetModel.Prayer x = m.prayers.get(i);
            v.setTextViewText(T_NAME[i], x.name);
            // No AM/PM in this row: the five fit side by side and the order of the day makes it clear
            v.setTextViewText(T_TIME[i], x.timeLabel.replace(" AM", "").replace(" PM", ""));
            boolean cur = x.focus && !"next".equals(m.mode);
            v.setViewVisibility(T_DOT[i], cur ? View.VISIBLE : View.GONE);
        }
    }

    /** At most this many chips in a row (three always fit, compact, at the narrowest medium and large). */
    static final int MAX_CHIPS = 3;

    /** The chips to draw: at most MAX_CHIPS, the nafl extras ("2 after Witr") left out first; Witr always stays. */
    static java.util.List<WidgetModel.Chip> fitChips(WidgetModel m) {
        java.util.List<WidgetModel.Chip> list = new java.util.ArrayList<>(m.chips);
        for (int k = list.size() - 1; k >= 0 && list.size() > MAX_CHIPS; k--) if (list.get(k).nafl && !list.get(k).witr) list.remove(k);
        for (int k = list.size() - 1; k >= 0 && list.size() > MAX_CHIPS; k--) if (!list.get(k).witr) list.remove(k);
        return list;
    }

    /**
     * The sunnah chips (zw_part_sunnah), as Today's hero shows them: one chip reads "Sunnah · 4 before"; the number
     * (or Witr) in bold. compact: smaller text for a narrow row.
     */
    private static RemoteViews chipRow(Context c, WidgetModel m, boolean compact) {
        RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.zw_part_sunnah);
        java.util.List<WidgetModel.Chip> list = fitChips(m);
        float d = c.getResources().getDisplayMetrics().density;
        boolean one = list.size() == 1 && !list.get(0).witr;
        for (int i = 0; i < SC.length; i++) {
            if (i >= list.size()) { r.setViewVisibility(SC[i], View.GONE); continue; }
            WidgetModel.Chip ch = list.get(i);
            r.setViewVisibility(SC[i], View.VISIBLE);
            if (compact) {
                r.setTextViewTextSize(SC_TEXT[i], android.util.TypedValue.COMPLEX_UNIT_SP, 12f);
                r.setViewPadding(SC[i], Math.round(4 * d), 0, Math.round(7 * d), 0);
            }
            r.setTextViewText(SC_TEXT[i], chipText(one ? m.label("sunnahWord") + " · " : "", ch));
            r.setImageViewResource(SC_RING[i], ch.done ? R.drawable.zw_sc_ring_done : R.drawable.zw_sc_ring);
            r.setInt(SC[i], "setBackgroundResource", ch.done ? R.drawable.zw_sc_bg_done : R.drawable.zw_sc_bg);
            r.setOnClickPendingIntent(SC[i], LogActionReceiver.chip(c, m.chipsDate, m.chipsP, ch.id, !ch.done, "widget"));
            r.setContentDescription(SC[i], ch.witr ? m.label(ch.done ? "witrOn" : "witrOff") : m.label(ch.done ? "chipOn" : "chipOff", m.chipsName, ch.label));
        }
        return r;
    }

    /** "4 before" with the number in bold (Witr all bold), after an optional plain prefix. */
    private static CharSequence chipText(String prefix, WidgetModel.Chip ch) {
        android.text.SpannableStringBuilder b = new android.text.SpannableStringBuilder(prefix).append(ch.label);
        int start = prefix.length(), end = start;
        while (end < b.length() && Character.isDigit(b.charAt(end))) end++;
        if (ch.witr || end == start) end = b.length();
        b.setSpan(new android.text.style.StyleSpan(android.graphics.Typeface.BOLD), start, end, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return b;
    }

    /** Put the chip row into a box (a FrameLayout of the layout), or hide the box. */
    private static void chipsInto(RemoteViews v, Context c, WidgetModel m, int box, boolean show, boolean compact) {
        v.removeAllViews(box);
        v.setViewVisibility(box, show ? View.VISIBLE : View.GONE);
        if (show) v.addView(box, chipRow(c, m, compact));
    }

    /** The height from which the large fits (with its chips). */
    static float largeMinH(WidgetModel m) {
        if (m == null || m.chips.isEmpty()) return LARGE_H;
        // chips under a row, or under the header with nothing else there (Witr after midnight, mode "next")
        return m.date.equals(m.chipsDate) || "next".equals(m.mode) ? LARGE_CHIPS_H : LARGE_OFFLIST_CHIPS_H;
    }

    /* ---------- sizes ---------- */

    /** A short widget: a tighter edge so the buttons still fit. */
    private static void pad(RemoteViews v, Context c, int dp) {
        int px = Math.round(dp * c.getResources().getDisplayMetrics().density);
        v.setViewPadding(R.id.zw_root, px, px, px, px);
    }

    private static RemoteViews small(Context c, WidgetModel m, boolean shortH, boolean tall) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.zw_widget_small);
        hero(v, c, m);
        tint(v, m);
        date(v, m, m.hijriShort, false);
        v.setViewVisibility(R.id.zw_tag_row, shortH ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.zw_countdown_label, shortH ? View.GONE : View.VISIBLE);
        if (shortH) pad(v, c, 10);
        v.setViewVisibility(R.id.zw_vtimes, tall ? View.VISIBLE : View.GONE);
        if (tall) for (int i = 0; i < 5 && i < m.prayers.size(); i++) {
            WidgetModel.Prayer x = m.prayers.get(i);
            v.setTextViewText(V_NAME[i], x.name);
            v.setTextViewText(V_TIME[i], x.timeLabel);
            v.setViewVisibility(V_DOT[i], x.focus && !"next".equals(m.mode) ? View.VISIBLE : View.GONE);
        }
        v.setViewVisibility(R.id.zw_bottom, bottom(v, c, m, Size.SMALL) ? View.VISIBLE : View.GONE);
        v.setOnClickPendingIntent(R.id.zw_root, link(c, heroUrl(m)));
        return v;
    }

    private static RemoteViews medium(Context c, WidgetModel m, boolean tall, boolean shortH, boolean narrow, boolean chips) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.zw_widget_medium);
        hero(v, c, m);
        tint(v, m);
        date(v, m, narrow ? m.hijriShort : m.hijriNoYear, true);
        v.setViewVisibility(R.id.zw_tag_row, shortH ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.zw_countdown_label, shortH ? View.GONE : View.VISIBLE);
        if (shortH) pad(v, c, 12);
        v.setViewVisibility(R.id.zw_btn_cong_icon, narrow ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.zw_btn_ontime_icon, narrow ? View.GONE : View.VISIBLE);
        dots(v, m);
        if (shortH || chips) v.setViewVisibility(R.id.zw_dots, View.GONE);
        // The chips take the dots' place
        chipsInto(v, c, m, R.id.zw_chips_box, chips, narrow);
        boolean any = bottom(v, c, m, Size.MEDIUM);
        v.setViewVisibility(R.id.zw_bottom, any ? View.VISIBLE : View.GONE);
        // Tall: the times sit above the buttons; otherwise they take the buttons' place when there are none
        boolean showTimes = tall || !any;
        v.setViewVisibility(R.id.zw_times_box, showTimes ? View.VISIBLE : View.GONE);
        int gap = Math.round(12 * c.getResources().getDisplayMetrics().density);
        v.setViewPadding(R.id.zw_times_box, 0, 0, 0, showTimes && any ? (chips ? gap * 2 / 3 : gap) : 0);
        if (showTimes) times(v, m);
        v.setOnClickPendingIntent(R.id.zw_root, link(c, heroUrl(m)));
        return v;
    }

    private static RemoteViews large(Context c, WidgetModel m, boolean narrow, boolean chips) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.zw_widget_large);
        hero(v, c, m);
        tint(v, m);
        date(v, m, narrow ? m.hijriShort : m.hijri, true);
        v.setOnClickPendingIntent(R.id.zw_header, link(c, heroUrl(m)));
        v.setOnClickPendingIntent(R.id.zw_root, link(c, "zad://open?v=home"));
        // The open prayer isn't one of today's rows (last night's ʿIshāʾ after midnight): its buttons go under the header
        boolean offList = !"next".equals(m.mode) && !m.focusToday() && !m.showTimesOnly;
        v.setViewVisibility(R.id.zw_bottom_box, offList && bottom(v, c, m, Size.LARGE) ? View.VISIBLE : View.GONE);
        for (int i = 0; i < 5 && i < m.prayers.size(); i++) row(v, c, m, i, m.prayers.get(i), narrow);
        // The chips under their prayer's row; last night's ʿIshāʾ (after midnight) under the header
        boolean chipsToday = chips && m.date.equals(m.chipsDate);
        int pad = Math.round(8 * c.getResources().getDisplayMetrics().density);
        for (int i = 0; i < 5 && i < m.prayers.size(); i++) {
            chipsInto(v, c, m, R_CHIPS[i], chipsToday && m.prayers.get(i).p.equals(m.chipsP), true);
            if (narrow) v.setViewPadding(R_CHIPS[i], 0, 0, 0, pad); // under the icon too, so three fit
        }
        chipsInto(v, c, m, R.id.zw_bottom_chips, chips && !chipsToday, true);
        return v;
    }

    /** narrow: a large under WIDE_W (after a tap, just "✓" beside Undo, so the prayer's name keeps its room). */
    private static void row(RemoteViews v, Context c, WidgetModel m, int i, WidgetModel.Prayer x, boolean narrow) {
        v.setViewVisibility(R_STATUS[i], View.GONE);
        v.setViewVisibility(R_BTNS[i], View.GONE);
        v.setViewVisibility(R_REMEMBER[i], View.GONE);
        v.setViewVisibility(R_LOGGED[i], View.GONE);
        v.setTextViewText(R_NAME[i], x.name);
        v.setOnClickPendingIntent(R_ROOT[i], link(c, logUrl(x.p, m.date)));
        boolean inWindow = x.focus && !"next".equals(m.mode);
        String sub = inWindow ? m.label("until") + " " + m.focusEndLabel : x.begun ? x.timeLabel : m.label("beginsShort", x.name, x.timeLabel);
        v.setTextViewText(R_SUB[i], sub);
        String desc = x.name + ", " + sub;

        // Show times only (and an excused day's unlogged prayers): no status
        boolean hideStatus = m.showTimesOnly || "excused".equals(x.state);
        String state = hideStatus ? (inWindow ? "now" : "upcoming") : x.state;
        v.setImageViewResource(R_ICON[i], iconFor(state));
        if (m.showTimesOnly) { v.setContentDescription(R_ROOT[i], desc); return; }

        if (inWindow && "now".equals(m.mode) && "log".equals(m.action)) {
            // the narrowest large (under WIDE_W): only "On time", so the prayer's name keeps its room (user, 7 Dec 2026)
            boolean solo = m.sister() || narrow;
            v.setViewVisibility(R_BTNS[i], View.VISIBLE);
            v.setViewVisibility(R_CONG[i], solo ? View.GONE : View.VISIBLE);
            v.setViewVisibility(R_ONTIME[i], solo ? View.GONE : View.VISIBLE);
            v.setViewVisibility(R_SOLO[i], solo ? View.VISIBLE : View.GONE);
            String onTime = m.label("onTime"), cong = m.label("congregation");
            if (solo) {
                v.setTextViewText(R_SOLO[i], onTime);
                v.setOnClickPendingIntent(R_SOLO[i], LogActionReceiver.pending(c, m.date, x.p, "ontime", "widget"));
                v.setContentDescription(R_SOLO[i], x.name + ": " + onTime);
            } else {
                v.setTextViewText(R_CONG[i], cong);
                v.setTextViewText(R_ONTIME[i], onTime);
                v.setOnClickPendingIntent(R_CONG[i], LogActionReceiver.pending(c, m.date, x.p, "congregation", "widget"));
                v.setOnClickPendingIntent(R_ONTIME[i], LogActionReceiver.pending(c, m.date, x.p, "ontime", "widget"));
                v.setContentDescription(R_CONG[i], x.name + ": " + cong);
                v.setContentDescription(R_ONTIME[i], x.name + ": " + onTime);
            }
        } else if (inWindow && "now".equals(m.mode) && "remember".equals(m.action)) {
            v.setViewVisibility(R_REMEMBER[i], View.VISIBLE);
            v.setTextViewText(R_REMEMBER[i], m.label("remembranceShort"));
            v.setOnClickPendingIntent(R_REMEMBER[i], LogActionReceiver.pending(c, m.date, x.p, "remember", "widget"));
            v.setContentDescription(R_REMEMBER[i], x.name + ": " + m.label("remembrance"));
        } else if (inWindow && "logged".equals(m.mode) && m.tap != null) {
            v.setViewVisibility(R_LOGGED[i], View.VISIBLE);
            v.setTextViewText(R_LOGGED_TEXT[i], narrow && !"remember".equals(m.tap.status) ? "✓" : tapShort(m));
            v.setTextViewText(R_UNDO[i], m.label("undo"));
            v.setOnClickPendingIntent(R_UNDO[i], LogActionReceiver.pending(c, m.tap.date, m.tap.p, "undo", "widget"));
            v.setContentDescription(R_UNDO[i], m.label("undo") + " " + x.name);
            desc += ", " + tapShort(m);
        } else if (!hideStatus) {
            String s = "due".equals(x.state) ? m.label("notLogged") : statusLabel(m, x.state);
            if (!s.isEmpty()) {
                v.setViewVisibility(R_STATUS[i], View.VISIBLE);
                v.setTextViewText(R_STATUS[i], s);
                desc += ", " + s;
            }
        }
        v.setContentDescription(R_ROOT[i], desc);
    }

    static RemoteViews message(Context c, String staleJson) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.zw_widget_message);
        v.setTextViewText(R.id.zw_message, WidgetModel.label(WidgetModel.labelsOf(staleJson), "stale"));
        v.setOnClickPendingIntent(R.id.zw_root, link(c, "zad://open?v=home"));
        return v;
    }
}

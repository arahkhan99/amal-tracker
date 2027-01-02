package com.zad.app.widget;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;
import com.zad.app.R;

/**
 * Draws the Goals widgets (src/goals-widget.js) from snapshot.goals, with the unmerged goals queue laid over it: the medium one (ZadGoalsWidgetProvider,
 * 4x2: up to six of today's goals, each with its ring or met / exceeded mark, name and amount) and the small one
 * (ZadGoalsSmallWidgetProvider, 2x2: the day's ring "2/5" and the first goal not yet done). GoalsModel picks today's day
 * from the snapshot, so the widget turns at midnight (a boundary of WidgetUpdater's tick, which calls update). Colours are
 * resources (zw_gl_*), so light and dark follow the phone. A tap opens Progress → Goals; a goal's row opens that goal.
 * A goal entered by hand has a +1 (or ✓) on its row in the medium one: GoalsActionReceiver queues it without opening the app.
 * With "Show times only" the app stores no goal for the widget and it says only "Open Zad to see your goals".
 */
public final class GoalsUpdater {
    private static final String TAG = "ZadGoals";
    static final String URL = "zad://goals";

    private GoalsUpdater() {}

    private static final int[] ROW = { R.id.zw_gl_row0, R.id.zw_gl_row1, R.id.zw_gl_row2, R.id.zw_gl_row3, R.id.zw_gl_row4, R.id.zw_gl_row5 };
    private static final int[] RING = { R.id.zw_gl_ring0, R.id.zw_gl_ring1, R.id.zw_gl_ring2, R.id.zw_gl_ring3, R.id.zw_gl_ring4, R.id.zw_gl_ring5 };
    private static final int[] MARK = { R.id.zw_gl_mark0, R.id.zw_gl_mark1, R.id.zw_gl_mark2, R.id.zw_gl_mark3, R.id.zw_gl_mark4, R.id.zw_gl_mark5 };
    private static final int[] NAME = { R.id.zw_gl_name0, R.id.zw_gl_name1, R.id.zw_gl_name2, R.id.zw_gl_name3, R.id.zw_gl_name4, R.id.zw_gl_name5 };
    private static final int[] AMT = { R.id.zw_gl_amt0, R.id.zw_gl_amt1, R.id.zw_gl_amt2, R.id.zw_gl_amt3, R.id.zw_gl_amt4, R.id.zw_gl_amt5 };
    private static final int[] BTN = { R.id.zw_gl_btn0, R.id.zw_gl_btn1, R.id.zw_gl_btn2, R.id.zw_gl_btn3, R.id.zw_gl_btn4, R.id.zw_gl_btn5 };

    private static int[] ids(Context c, Class<?> k) {
        try {
            int[] ids = AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, k));
            return ids == null ? new int[0] : ids;
        } catch (Exception e) {
            return new int[0];
        }
    }

    /** Whether a Goals widget is placed (then the boundary tick keeps running: the day turns at midnight). */
    static boolean active(Context c) {
        return ids(c, ZadGoalsWidgetProvider.class).length > 0 || ids(c, ZadGoalsSmallWidgetProvider.class).length > 0;
    }

    public static void update(Context context) {
        Context c = context.getApplicationContext();
        int[] medium = ids(c, ZadGoalsWidgetProvider.class), small = ids(c, ZadGoalsSmallWidgetProvider.class);
        if (medium.length == 0 && small.length == 0) return;
        String json = WidgetStore.read(c);
        long now = System.currentTimeMillis();
        AppWidgetManager mgr = AppWidgetManager.getInstance(c);
        push(c, mgr, medium, json, now, false);
        push(c, mgr, small, json, now, true);
    }

    private static void push(Context c, AppWidgetManager mgr, int[] ids, String json, long now, boolean small) {
        if (ids.length == 0) return;
        try {
            GoalsModel m = GoalsModel.build(json, now, small ? GoalsModel.MAX : GoalsModel.SHOWN, WidgetStore.goalsQueue(c));
            mgr.updateAppWidget(ids, m == null ? message(c, GoalsModel.labelsOnly(json).label("stale")) : small ? renderSmall(c, m) : renderMedium(c, m));
        } catch (Exception e) {
            Log.w(TAG, "goals widget failed", e);
            try { mgr.updateAppWidget(ids, message(c, GoalsModel.DEFAULT_LABELS.get("stale"))); } catch (Exception ignored) { /* nothing more to try */ }
        }
    }

    static RemoteViews renderMedium(Context c, GoalsModel m) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.zw_goals_medium);
        v.setTextViewText(R.id.zw_gl_title, m.title);
        v.setOnClickPendingIntent(R.id.zw_gl_root, WidgetRenderer.link(c, URL));
        if (m.message != null) {
            v.setViewVisibility(R.id.zw_gl_cols, View.GONE);
            v.setViewVisibility(R.id.zw_gl_head, View.GONE);
            v.setViewVisibility(R.id.zw_gl_msg, View.VISIBLE);
            v.setTextViewText(R.id.zw_gl_msg, m.message);
            v.setContentDescription(R.id.zw_gl_root, m.title + ". " + m.message);
            return v;
        }
        v.setViewVisibility(R.id.zw_gl_msg, View.GONE);
        v.setViewVisibility(R.id.zw_gl_cols, View.VISIBLE);
        v.setViewVisibility(R.id.zw_gl_head, View.VISIBLE);
        // three or fewer: one column, full width. A goal entered by hand (its +1 / ✓) also keeps one column, so no name
        // is cut beside a button: the first three show and the rest are "+N more" (iOS GoalsWidget.swift the same).
        int n = m.items.size();
        boolean oneCol = n <= 3 || hasHand(m);
        if (oneCol) n = Math.min(n, 3);
        int more = m.more + (m.items.size() - n);
        v.setTextViewText(R.id.zw_gl_head, more > 0 ? m.head + " · " + m.label("more").replace("{n}", String.valueOf(more)) : m.head);
        v.setContentDescription(R.id.zw_gl_root, m.title + ". " + m.head);
        v.setViewVisibility(R.id.zw_gl_col1, oneCol ? View.GONE : View.VISIBLE);
        for (int i = 0; i < ROW.length; i++) {
            if (i >= n) { v.setViewVisibility(ROW[i], View.INVISIBLE); continue; }
            GoalsModel.Item it = m.items.get(i);
            v.setViewVisibility(ROW[i], View.VISIBLE);
            v.setTextViewText(NAME[i], it.name);
            if (it.amt.isEmpty()) v.setViewVisibility(AMT[i], View.GONE);
            else { v.setViewVisibility(AMT[i], View.VISIBLE); v.setTextViewText(AMT[i], it.amt); }
            if (it.done()) {
                v.setViewVisibility(RING[i], View.GONE);
                v.setViewVisibility(MARK[i], View.VISIBLE);
                v.setImageViewResource(MARK[i], "ex".equals(it.state) ? R.drawable.zw_gl_ex : R.drawable.zw_gl_met);
            } else {
                v.setViewVisibility(MARK[i], View.GONE);
                v.setViewVisibility(RING[i], View.VISIBLE);
                v.setProgressBar(RING[i], 100, (int) Math.round(it.frac * 100), false);
            }
            v.setContentDescription(ROW[i], it.line.isEmpty() ? it.name : it.name + ": " + it.line);
            v.setOnClickPendingIntent(ROW[i], WidgetRenderer.link(c, URL + "?id=" + Uri.encode(it.id)));
            // +1 / ✓ on a goal entered by hand: queued without opening the app (the rest of the row still opens the goal)
            if (it.btn == null) v.setViewVisibility(BTN[i], View.GONE);
            else {
                v.setViewVisibility(BTN[i], View.VISIBLE);
                v.setTextViewText(BTN[i], it.hand.lbl);
                v.setContentDescription(BTN[i], it.hand.aria.isEmpty() ? it.hand.lbl : it.hand.aria);
                v.setOnClickPendingIntent(BTN[i], GoalsActionReceiver.pending(c, it.id));
            }
        }
        return v;
    }

    /** Whether any goal shown is entered by hand (it has, or can have, a +1 / ✓ on its row). */
    static boolean hasHand(GoalsModel m) {
        for (GoalsModel.Item it : m.items) if (it.hand != null) return true;
        return false;
    }

    static RemoteViews renderSmall(Context c, GoalsModel m) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.zw_goals_small);
        v.setTextViewText(R.id.zw_gs_title, m.title);
        v.setOnClickPendingIntent(R.id.zw_gs_root, WidgetRenderer.link(c, URL));
        if (m.message != null) {
            v.setViewVisibility(R.id.zw_gs_ring_box, View.GONE);
            v.setTextViewText(R.id.zw_gs_line, m.message);
            v.setContentDescription(R.id.zw_gs_root, m.title + ". " + m.message);
            return v;
        }
        v.setViewVisibility(R.id.zw_gs_ring_box, View.VISIBLE);
        v.setProgressBar(R.id.zw_gs_ring, 100, (int) Math.round(m.frac * 100), false);
        v.setTextViewText(R.id.zw_gs_count, m.count);
        GoalsModel.Item next = m.firstOpen();
        v.setTextViewText(R.id.zw_gs_line, next != null && m.done < m.of ? next.name : m.head);
        v.setContentDescription(R.id.zw_gs_root, m.title + ". " + m.head);
        return v;
    }

    /** No goals part for today yet: "Open Zad to update", in the same card. */
    static RemoteViews message(Context c, String text) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.zw_widget_message);
        v.setTextViewText(R.id.zw_message, text);
        v.setOnClickPendingIntent(R.id.zw_root, WidgetRenderer.link(c, URL));
        return v;
    }
}

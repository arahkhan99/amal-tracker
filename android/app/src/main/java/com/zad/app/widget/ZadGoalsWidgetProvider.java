package com.zad.app.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

/**
 * The Goals widget, medium (4x2; src/goals-widget.js; a +1 / ✓ on goals entered by hand: GoalsActionReceiver). Registered in AndroidManifest.xml with
 * res/xml/zw_goals_info.xml. Any update goes through WidgetUpdater, which draws it (GoalsUpdater) and keeps the boundary
 * tick running while it is placed (the day turns at midnight).
 */
public class ZadGoalsWidgetProvider extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) { WidgetUpdater.updateAll(context); }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, android.os.Bundle options) { GoalsUpdater.update(context); }

    @Override
    public void onEnabled(Context context) { WidgetUpdater.updateAll(context); }

    @Override
    public void onDisabled(Context context) { WidgetUpdater.updateAll(context); }
}

package com.zad.app.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

/**
 * The tasbīh widget (W2, 4x2; src/tasbih-widget.js). Registered in AndroidManifest.xml with res/xml/zw_tasbih_info.xml.
 * Any update goes through WidgetUpdater, which draws it (TasbihUpdater) and keeps the boundary tick (the tasbīh day
 * turns at Fajr) running while it is placed.
 */
public class ZadTasbihWidgetProvider extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) { WidgetUpdater.updateAll(context); }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, android.os.Bundle options) { TasbihUpdater.update(context); }

    @Override
    public void onEnabled(Context context) { WidgetUpdater.updateAll(context); }

    @Override
    public void onDisabled(Context context) { WidgetUpdater.updateAll(context); }
}

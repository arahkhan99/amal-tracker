package com.zad.app.widget;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.RemoteViews;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * Debug builds only (src/debug): draws the real widget RemoteViews at chosen sizes, to check the layouts when a
 * widget is stretched or shrunk, without placing widgets by hand. Not in release builds (the test builds and the
 * stores are release builds).
 *   adb shell run-as com.zad.app sh -c 'cat > files/snap.json' < snap.json
 *   adb shell am start -n com.zad.app/.widget.WidgetPreviewActivity --es sizes 110x110,250x110 --el now 1795641000000
 *       [--es kind auto|small|medium|large|goals]   (goals: the Goals widgets; files/goals.json its +1 / ✓ queue)
 */
public class WidgetPreviewActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        long now = getIntent().getLongExtra("now", System.currentTimeMillis());
        String sizes = getIntent().getStringExtra("sizes");
        if (sizes == null) sizes = "110x110,180x110,250x110,250x180,340x110,340x180,250x250,340x340";
        String kind = getIntent().getStringExtra("kind");
        if (kind == null) kind = "auto";
        String json = null;
        try {
            json = new String(Files.readAllBytes(new File(getFilesDir(), "snap.json").toPath()), StandardCharsets.UTF_8);
            WidgetStore.write(this, json);
        } catch (Exception ignored) { /* use whatever the app stored */ }
        // Optional files/pending.json (the one-tap queue, e.g. a log or sunnah ticks), to draw those states
        try {
            String q = new String(Files.readAllBytes(new File(getFilesDir(), "pending.json").toPath()), StandardCharsets.UTF_8).trim();
            getSharedPreferences(WidgetStore.PREFS, MODE_PRIVATE).edit().putString(WidgetStore.KEY_PENDING, q).commit();
        } catch (Exception ignored) { /* no file */ }
        // Optional files/goals.json (the Goals widget's +1 / ✓ queue), for --es kind goals (the Goals widgets)
        try {
            String q = new String(Files.readAllBytes(new File(getFilesDir(), "goals.json").toPath()), StandardCharsets.UTF_8).trim();
            getSharedPreferences(WidgetStore.PREFS, MODE_PRIVATE).edit().putString(WidgetStore.KEY_GL, q).commit();
        } catch (Exception ignored) { /* no file */ }
        // --es nows t1,t2,... draws every size once per moment (the label shows the time of day)
        String nowsArg = getIntent().getStringExtra("nows");
        String[] nows = nowsArg != null ? nowsArg.split(",") : new String[] { String.valueOf(now) };

        float d = getResources().getDisplayMetrics().density;
        int screen = (int) (getResources().getDisplayMetrics().widthPixels / d) - 16;
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding((int) (8 * d), (int) (8 * d), (int) (8 * d), (int) (8 * d));
        col.setBackgroundColor(Color.rgb(96, 110, 120));
        LinearLayout row = null;
        int used = 0;
        for (String t : nows) {
        WidgetModel m = WidgetModel.build(this, Long.parseLong(t.trim()), false);
        for (String s : sizes.split(",")) {
            String[] wh = s.trim().split("x");
            int w = Integer.parseInt(wh[0]), h = Integer.parseInt(wh[1]);
            if (row == null || used + w + 10 > screen) {
                row = new LinearLayout(this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                col.addView(row);
                used = 0;
            }
            LinearLayout cell = new LinearLayout(this);
            cell.setOrientation(LinearLayout.VERTICAL);
            TextView label = new TextView(this);
            label.setText(nows.length > 1 && m != null ? s + "  " + m.band : s);
            label.setTextColor(Color.WHITE);
            label.setTextSize(10);
            cell.addView(label);
            FrameLayout box = new FrameLayout(this);
            RemoteViews rv;
            if ("goals".equals(kind)) {
                // the Goals widgets: small (2x2) below 180dp wide, else medium; with files/goals.json laid over
                GoalsModel gm = null;
                try { gm = GoalsModel.build(json, Long.parseLong(t.trim()), w < 180 ? GoalsModel.MAX : GoalsModel.SHOWN, WidgetStore.goalsQueue(this)); } catch (Exception ignored) { /* stale */ }
                rv = gm == null ? GoalsUpdater.message(this, "Open Zad to update") : w < 180 ? GoalsUpdater.renderSmall(this, gm) : GoalsUpdater.renderMedium(this, gm);
            } else rv = "auto".equals(kind)
                ? WidgetRenderer.forSize(this, m, json, w, h)
                : WidgetRenderer.render(this, WidgetRenderer.Size.valueOf(kind.toUpperCase()), m, json);
            View v = rv.apply(this, box);
            box.addView(v, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            cell.addView(box, new LinearLayout.LayoutParams((int) (w * d), (int) (h * d)));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.setMargins(0, 0, (int) (10 * d), (int) (10 * d));
            row.addView(cell, lp);
            used += w + 10;
        }
        }
        ScrollView sv = new ScrollView(this);
        sv.addView(col);
        setContentView(sv);
        // Screenshots: no status or navigation bar over the first row
        sv.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }
}

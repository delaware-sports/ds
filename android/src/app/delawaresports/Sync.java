package app.delawaresports;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Iterator;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Reads the tournament dates, sets the reminders, and tells people when a date moves or a tournament is cancelled. */
class Sync {
    // The same public, read-only address and key the website uses.
    static final String DATES = "https://tkiivicvorsippaldmyp.supabase.co/rest/v1/ds_docs?select=path,data&path=like.cups/*";
    static final String KEY = "sb_publishable_Zq4AX_Cw-ujOhoZ0tCO5Cg_nw42Fq5u";
    static final long MIN = 60000L, HOUR = 60 * MIN, DAY = 24 * HOUR;
    static final long[] BEFORE = {7 * DAY, DAY, 2 * HOUR};
    static final String[] WHEN = {"is in a week", "is tomorrow", "starts in 2 hours"};

    static void inBackground(Context c, final Runnable after) {
        final Context app = c.getApplicationContext();
        new Thread(new Runnable() { public void run() {
            try { String s = fetch(); if (s != null) update(app, new JSONArray(s), System.currentTimeMillis()); } catch (Exception e) { }
            if (after != null) after.run();
        } }).start();
    }

    static String fetch() throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(DATES).openConnection();
        try {
            h.setConnectTimeout(15000); h.setReadTimeout(15000); h.setRequestProperty("apikey", KEY);
            if (h.getResponseCode() != 200) return null;
            InputStream in = h.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] b = new byte[8192]; int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            return out.toString("UTF-8");
        } finally { h.disconnect(); }
    }

    static SharedPreferences store(Context c) { return c.getSharedPreferences("dates", 0); }
    static JSONObject known(Context c) { try { return new JSONObject(store(c).getString("cups", "{}")); } catch (Exception e) { return new JSONObject(); } }

    /** rows: [{path:'cups/<id>', data:{name, year, start, place, gone}}] */
    static synchronized void update(Context c, JSONArray rows, long now) throws Exception {
        JSONObject old = known(c), all = new JSONObject();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject r = rows.getJSONObject(i), d = r.optJSONObject("data"); String path = r.optString("path");
            if (d == null || !path.startsWith("cups/")) continue;
            String id = path.substring(5); JSONObject x = new JSONObject();
            x.put("label", (d.optString("name", "Delaware Sports") + " " + d.optString("year")).trim()); x.put("start", d.optLong("start")); x.put("place", d.optString("place")); x.put("gone", d.optBoolean("gone"));
            all.put(id, x);
            JSONObject was = old.optJSONObject(id); if (was == null || was.optBoolean("gone") || was.optLong("start") <= now) continue;
            if (x.getBoolean("gone")) show(c, id, "Cancelled: " + x.getString("label"), "It was planned for " + date(was.optLong("start")) + ".");
            else if (x.getLong("start") > now && x.getLong("start") != was.optLong("start")) show(c, id, "New date: " + x.getString("label"), date(x.getLong("start")) + where(x));
        }
        cancel(c, old); store(c).edit().putString("cups", all.toString()).apply(); schedule(c, all, now);
    }

    static String date(long t) { return new SimpleDateFormat("EEEE, MMMM d, h:mm a", Locale.US).format(new Date(t)); }
    static String where(JSONObject x) { String p = x.optString("place"); return p.isEmpty() ? "" : ", " + p; }

    static PendingIntent alarm(Context c, String id, int k) {
        Intent i = new Intent(c, Remind.class).setAction("app.delawaresports.REMIND").setData(Uri.parse("ds://remind/" + id + "/" + k));
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static void cancel(Context c, JSONObject all) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        for (Iterator<String> it = all.keys(); it.hasNext();) { String id = it.next(); for (int k = 0; k < BEFORE.length; k++) am.cancel(alarm(c, id, k)); }
    }
    static void schedule(Context c, JSONObject all, long now) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        for (Iterator<String> it = all.keys(); it.hasNext();) {
            String id = it.next(); JSONObject x = all.optJSONObject(id); if (x == null || x.optBoolean("gone")) continue;
            for (int k = 0; k < BEFORE.length; k++) { long t = x.optLong("start") - BEFORE[k]; if (t > now) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, alarm(c, id, k)); }
        }
    }

    static void remind(Context c, String id, int k, long now) {
        JSONObject x = known(c).optJSONObject(id); if (x == null || x.optBoolean("gone") || k < 0 || k >= WHEN.length) return;
        long left = x.optLong("start") - now; if (left <= 0 || Math.abs(left - BEFORE[k]) > 3 * HOUR) return;      // moved since, or the phone was off
        show(c, id, x.optString("label") + " " + WHEN[k], date(x.optLong("start")) + where(x));
    }

    static void show(Context c, String id, String title, String text) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) { nm.createNotificationChannel(new NotificationChannel("dates", "Tournament reminders", NotificationManager.IMPORTANCE_HIGH)); b = new Notification.Builder(c, "dates"); }
        else b = new Notification.Builder(c).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(MainActivity.SITE + "#cup-" + id), c, MainActivity.class);
        b.setSmallIcon(R.drawable.ic_note).setColor(0xffdc2438).setContentTitle(title).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text)).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        nm.notify(id, 1, b.build());
    }
}

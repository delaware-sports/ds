package app.delawaresports;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.CalendarContract;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/** Shows the live site full screen, and gives it what a web view lacks: sharing pictures, calendar, keeping the screen on. */
public class MainActivity extends Activity {
    static final String SITE = "https://delaware-sports.github.io/ds/";
    static final String OFFLINE = "<html><head><meta name=viewport content='width=device-width'></head><body style='background:#17131a;color:#fff;font:18px sans-serif;display:grid;place-content:center;height:90vh;text-align:center;padding:20px'>"
        + "<h2>No connection</h2><p>Check your internet, then try again.</p><p><a href='" + SITE + "' style='display:inline-block;background:#ffb000;color:#17131a;padding:14px 28px;border-radius:8px;text-decoration:none;font-weight:bold'>Try again</a></p></body></html>";
    WebView web;

    static boolean ours(Uri u) {
        return u != null && "https".equals(u.getScheme()) && "delaware-sports.github.io".equals(u.getHost()) && u.getPath() != null && (u.getPath().equals("/ds") || u.getPath().startsWith("/ds/"));
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.setBackgroundColor(0xff17131a);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new Nav());
        web.addJavascriptInterface(new Bridge(), "DSApp");
        setContentView(web);
        if (saved == null || web.restoreState(saved) == null) web.loadUrl(start(getIntent()));
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0) requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 1);
        Daily.plan(this);
        Sync.inBackground(this, null);
    }

    static String start(Intent i) { Uri u = i == null ? null : i.getData(); return ours(u) ? u.toString() : SITE; }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); if (ours(i.getData())) web.loadUrl(i.getData().toString()); }
    @Override protected void onSaveInstanceState(Bundle b) { super.onSaveInstanceState(b); web.saveState(b); }
    @Override protected void onPause() { web.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }

    void open(Intent i) { try { startActivity(i); } catch (Exception e) { } }

    /** Our own pages stay in the app; WhatsApp, Google Calendar and other sites open outside it. */
    class Nav extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (ours(r.getUrl())) return false;
            String s = r.getUrl().getScheme();
            if ("https".equals(s) || "mailto".equals(s) || "tel".equals(s) || "geo".equals(s)) open(new Intent(Intent.ACTION_VIEW, r.getUrl()));
            return true;
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) v.loadDataWithBaseURL(null, OFFLINE, "text/html", "utf-8", null);
        }
    }

    static String safe(String name) { String s = String.valueOf(name).replaceAll("[^A-Za-z0-9._-]", "-").replaceAll("^\\.+", ""); return s.isEmpty() ? "picture.jpg" : s; }

    /** What the page may call, as window.DSApp. Only our own pages are ever shown here. */
    class Bridge {
        @JavascriptInterface public void sharePicture(String data, String name, String text) {
            try {
                File dir = Files.dir(MainActivity.this), f = new File(dir, safe(name));
                File[] old = dir.listFiles();
                if (old != null) for (File x : old) if (x.lastModified() < System.currentTimeMillis() - 86400000L) x.delete();
                OutputStream out = new FileOutputStream(f);
                try { out.write(Base64.decode(data, Base64.DEFAULT)); } finally { out.close(); }
                Uri u = Files.uri(f.getName());
                Intent i = new Intent(Intent.ACTION_SEND).setType("image/jpeg").putExtra(Intent.EXTRA_STREAM, u).putExtra(Intent.EXTRA_TEXT, text).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                i.setClipData(ClipData.newRawUri("", u));
                open(Intent.createChooser(i, "Share"));
            } catch (Exception e) { }
        }
        @JavascriptInterface public boolean savePicture(String data, String name) {
            if (Build.VERSION.SDK_INT < 29) return false;
            try {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, safe(name));
                v.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, "Pictures/Delaware Sports");
                Uri u = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                OutputStream out = getContentResolver().openOutputStream(u);
                try { out.write(Base64.decode(data, Base64.DEFAULT)); } finally { out.close(); }
                return true;
            } catch (Exception e) { return false; }
        }
        @JavascriptInterface public void calendar(String title, double start, double end, String place, String notes) {
            open(new Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI).putExtra(CalendarContract.Events.TITLE, title).putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, (long) start)
                .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, (long) end).putExtra(CalendarContract.Events.EVENT_LOCATION, place).putExtra(CalendarContract.Events.DESCRIPTION, notes));
        }
        @JavascriptInterface public void copy(final String text) {
            runOnUiThread(new Runnable() { public void run() { ((ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Delaware Sports", text)); } });
        }
        @JavascriptInterface public void awake(final boolean on) {
            runOnUiThread(new Runnable() { public void run() { if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); } });
        }
    }
}

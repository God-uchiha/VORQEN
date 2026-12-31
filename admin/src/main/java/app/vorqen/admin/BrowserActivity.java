package app.vorqen.admin;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Build;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/**
 * A plain browser for signing in to book sites and downloading from them. Pages get no bridge to the app,
 * so no website can reach the GitHub key. Downloaded books are left in "inbox" for Waiting.
 */
public class BrowserActivity extends Activity {
    private static final String[] ADS = {"doubleclick.net", "googlesyndication.com", "googleadservices.com", "google-analytics.com",
            "googletagmanager.com", "adservice.google.com", "adnxs.com", "taboola.com", "outbrain.com", "scorecardresearch.com", "criteo.com",
            "amazon-adsystem.com", "pubmatic.com", "rubiconproject.com", "popads.net", "propellerads.com", "quantserve.com", "hotjar.com"};
    private WebView web;
    private EditText address;
    private ProgressBar progress;
    private Button secret;
    private boolean hidden;
    private SharedPreferences kept; // sign-ins, saved in the app's private storage

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout page = new LinearLayout(this), bar = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setOnApplyWindowInsetsListener((v, i) -> {
            v.setPadding(i.getSystemWindowInsetLeft(), i.getSystemWindowInsetTop(), i.getSystemWindowInsetRight(), i.getSystemWindowInsetBottom());
            return i;
        });
        address = new EditText(this);
        address.setSingleLine(true);
        address.setHint("Website or search");
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setSelectAllOnFocus(true);
        address.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO && (event == null || event.getKeyCode() != KeyEvent.KEYCODE_ENTER)) return false;
            if (event == null || event.getAction() == KeyEvent.ACTION_DOWN) go(address.getText().toString().trim());
            return true;
        });
        bar.addView(button("←", v -> back()));
        bar.addView(address, new LinearLayout.LayoutParams(0, -2, 1));
        bar.addView(button("⟳", v -> web.reload()));
        secret = button("Private: off", v -> hide(!hidden));
        bar.addView(secret);
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        web = new WebView(this);
        page.addView(bar);
        page.addView(progress, new LinearLayout.LayoutParams(-1, 8));
        page.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(page);

        kept = getSharedPreferences("browser", MODE_PRIVATE);
        if (Build.VERSION.SDK_INT >= 26) web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_YES); // the phone's password manager
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                String host = String.valueOf(r.getUrl().getHost());
                for (String ad : ADS)
                    if (host.equals(ad) || host.endsWith("." + ad)) return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
                return null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String scheme = r.getUrl().getScheme();
                return !("https".equals(scheme) || "http".equals(scheme)); // no jumping into other apps
            }
            @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
                if (!address.hasFocus()) address.setText(url);
            }
            @Override public void onPageFinished(WebView v, String url) { remember(url); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int done) {
                progress.setProgress(done);
                progress.setVisibility(done < 100 ? View.VISIBLE : View.INVISIBLE);
            }
        });
        web.setDownloadListener((url, agent, disposition, type, length) -> download(url, agent, disposition, type));
        String last = kept.getString(" last", "https://standardebooks.org/ebooks");
        // Closed while private: what that session left behind is cleared first.
        if (kept.getBoolean(" private", false)) signOutThen(() -> { kept.edit().remove(" private").apply(); restore(); go(last); });
        else { restore(); go(last); }
    }

    private Button button(String text, View.OnClickListener click) {
        Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
        b.setText(text);
        b.setAllCaps(false);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setTextColor(Color.GRAY);
        b.setOnClickListener(click);
        return b;
    }

    private void go(String text) {
        if (text.isEmpty()) return;
        String url = text.matches("(?i)https?://\\S+") ? text.replaceFirst("(?i)^http:", "https:")
                : text.matches("\\S+\\.\\S+") ? "https://" + text
                : "https://search.brave.com/search?q=" + Uri.encode(text);
        address.clearFocus();
        web.loadUrl(url);
    }

    private void back() {
        if (web.canGoBack()) web.goBack();
        else finish();
    }
    @Override public void onBackPressed() { back(); }

    // ---- staying signed in: many sites drop their sign-in when an app closes, so it is kept here ----
    private void remember(String url) {
        Uri u = Uri.parse(url == null ? "" : url);
        if (hidden || !"https".equals(u.getScheme()) || u.getHost() == null) return;
        String site = "https://" + u.getHost(), cookies = CookieManager.getInstance().getCookie(site);
        SharedPreferences.Editor e = kept.edit().putString(" last", url);
        if (cookies == null) e.remove(site); // signed out on the website
        else e.putString(site, cookies);
        e.apply();
    }
    private void rememberAll() {
        for (String key : kept.getAll().keySet()) if (key.startsWith("https://")) {
            String last = kept.getString(" last", key);
            remember(key);
            kept.edit().putString(" last", last).apply();
        }
        if (web.getUrl() != null) remember(web.getUrl());
    }
    private void restore() {
        CookieManager jar = CookieManager.getInstance();
        for (java.util.Map.Entry<String, ?> site : kept.getAll().entrySet()) {
            if (!site.getKey().startsWith("https://")) continue;
            String now = "; " + jar.getCookie(site.getKey());
            for (String pair : String.valueOf(site.getValue()).split(";\\s*")) {
                int eq = pair.indexOf('=');
                // A newer value that is already there wins.
                if (eq > 0 && !now.contains("; " + pair.substring(0, eq + 1)))
                    jar.setCookie(site.getKey(), pair + "; Max-Age=31536000; Path=/; Secure");
            }
        }
        jar.flush();
    }

    /** Private mode starts signed out. Ending it forgets that session and brings back the saved sign-ins. */
    private void hide(boolean on) {
        if (on) rememberAll();
        hidden = on;
        secret.setText(on ? "Private: on" : "Private: off");
        if (Build.VERSION.SDK_INT >= 26) web.setImportantForAutofill(on ? View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS : View.IMPORTANT_FOR_AUTOFILL_YES);
        kept.edit().putBoolean(" private", on).apply();
        web.clearCache(true);
        web.clearHistory();
        web.clearFormData();
        signOutThen(() -> {
            if (!on) restore();
            web.reload();
        });
    }
    private void signOutThen(Runnable next) {
        CookieManager.getInstance().removeAllCookies(done -> next.run());
    }

    @Override protected void onPause() {
        super.onPause();
        if (!hidden) rememberAll();
        CookieManager.getInstance().flush();
    }
    @Override protected void onDestroy() {
        if (hidden) {
            web.clearCache(true);
            signOutThen(() -> { restore(); kept.edit().remove(" private").apply(); });
        }
        web.destroy();
        super.onDestroy();
    }

    private void download(String address, String agent, String disposition, String type) {
        String guess = URLUtil.guessFileName(address, disposition, type), lower = guess.toLowerCase(Locale.ROOT);
        String ext = lower.endsWith(".epub") || "application/epub+zip".equals(type) ? "epub" : lower.endsWith(".pdf") || "application/pdf".equals(type) ? "pdf" : null;
        if (ext == null || !address.startsWith("https://")) { say("Only EPUB and PDF books can be downloaded here"); return; }
        String stem = guess.replaceAll("\\.[A-Za-z0-9]{1,5}$", "").replaceAll("[\\\\/:*?\"<>|]", " ").trim();
        String name = (stem.length() > 120 ? stem.substring(0, 120) : stem) + "." + ext;
        File inbox = new File(getFilesDir(), "inbox");
        inbox.mkdirs();
        say("Downloading " + name);
        new Thread(() -> {
            File part = new File(inbox, System.currentTimeMillis() + ".part");
            try {
                URL url = new URL(address);
                for (int hop = 0; ; hop++) {
                    if (hop > 6 || !url.getProtocol().equals("https")) throw new IOException("The download address did not work");
                    HttpURLConnection c = (HttpURLConnection) url.openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(60000);
                    c.setRequestProperty("User-Agent", agent);
                    String cookie = CookieManager.getInstance().getCookie(url.toString()); // only this site's own
                    if (cookie != null) c.setRequestProperty("Cookie", cookie);
                    int status = c.getResponseCode();
                    if (status >= 300 && status < 400) { url = new URL(url, c.getHeaderField("Location")); c.disconnect(); continue; }
                    if (status != 200) throw new IOException("The website answered with error " + status);
                    try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                        byte[] buf = new byte[65536];
                        long size = 0;
                        for (int n; (n = in.read(buf)) > 0; ) {
                            if ((size += n) > 1_000_000_000L) throw new IOException("The book is over 1 GB");
                            out.write(buf, 0, n);
                        }
                    }
                    break;
                }
                // One folder per download, so the book keeps its own name.
                File folder = new File(inbox, part.getName().replace(".part", ""));
                if (!folder.mkdirs() || !part.renameTo(new File(folder, name))) throw new IOException("Could not save the book");
                say(name + " saved. Go back to find it in Waiting");
            } catch (Exception e) {
                part.delete();
                say("Download failed: " + e.getMessage());
            }
        }).start();
    }

    private void say(String text) { runOnUiThread(() -> Toast.makeText(getApplicationContext(), text, Toast.LENGTH_LONG).show()); }
}

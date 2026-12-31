package app.vorqen.admin;

import android.app.Activity;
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
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int done) {
                progress.setProgress(done);
                progress.setVisibility(done < 100 ? View.VISIBLE : View.INVISIBLE);
            }
        });
        web.setDownloadListener((url, agent, disposition, type, length) -> download(url, agent, disposition, type));
        go("https://standardebooks.org/ebooks");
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

    /** Private mode starts signed out, and forgets sign-ins, cache and history when it ends. */
    private void hide(boolean on) {
        hidden = on;
        secret.setText(on ? "Private: on" : "Private: off");
        forget();
        web.reload();
    }
    private void forget() {
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        web.clearCache(true);
        web.clearHistory();
        web.clearFormData();
    }

    @Override protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
    @Override protected void onDestroy() {
        if (hidden) forget();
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

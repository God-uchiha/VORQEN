package app.vorqen.admin;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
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
 * so no website can reach the GitHub key. Downloads are listed under ⋮; the chosen ones move to "inbox" for Waiting.
 */
public class BrowserActivity extends Activity {
    private static final String[] ADS = {"doubleclick.net", "googlesyndication.com", "googleadservices.com", "google-analytics.com",
            "googletagmanager.com", "adservice.google.com", "adnxs.com", "taboola.com", "outbrain.com", "scorecardresearch.com", "criteo.com",
            "amazon-adsystem.com", "pubmatic.com", "rubiconproject.com", "popads.net", "propellerads.com", "quantserve.com", "hotjar.com"};
    private static final int MOST_TABS = 8;
    private static final String HOME = "https://standardebooks.org/ebooks";
    private WebView web; // the tab being looked at
    private java.util.List<WebView> tabs = new java.util.ArrayList<>();
    private java.util.List<WebView> normal; // set aside while private
    private WebView normalTab;
    private FrameLayout holder;
    private LinearLayout strip;
    private EditText address;
    private ProgressBar progress;
    private Button secret;
    private boolean hidden;
    private SharedPreferences kept; // sign-ins, saved in the app's private storage

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout page = new LinearLayout(this), bar = new LinearLayout(this), tabRow = new LinearLayout(this), tools = new LinearLayout(this);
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
        bar.addView(address, new LinearLayout.LayoutParams(0, -2, 1));

        strip = new LinearLayout(this);
        HorizontalScrollView scroll = new HorizontalScrollView(this);
        scroll.addView(strip);
        tabRow.addView(scroll, new LinearLayout.LayoutParams(0, -2, 1));
        Button done = button("✓ Back to app", v -> finish());
        done.setTextColor(Color.rgb(224, 178, 96));
        tabRow.addView(done);
        tabRow.addView(button("＋", v -> open(HOME)));
        tabRow.addView(button("✕", v -> close()));

        secret = button("Private: off", v -> hide(!hidden));
        for (Button b : new Button[]{button("←", v -> back()), button("→", v -> { if (web.canGoForward()) web.goForward(); }),
                button("⟳", v -> web.reload()), button("🏠", v -> go(HOME)), secret})
            tools.addView(b, new LinearLayout.LayoutParams(0, -2, b == secret ? 2 : 1));
        tools.addView(button("⋮", this::menu), new LinearLayout.LayoutParams(0, -2, 1));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        holder = new FrameLayout(this);
        page.addView(tabRow);
        page.addView(bar);
        page.addView(progress, new LinearLayout.LayoutParams(-1, 8));
        page.addView(holder, new LinearLayout.LayoutParams(-1, 0, 1));
        page.addView(tools);
        setContentView(page);

        kept = getSharedPreferences("browser", MODE_PRIVATE);
        String last = kept.getString(" last", HOME), open = kept.getString(" tabs", "");
        int at = kept.getInt(" tab", 0);
        Runnable start = () -> {
            restore();
            String book = getIntent().getStringExtra("book");
            if (book != null) { // one tab for this one book: old tabs are left as they were
                open(book);
                say("If asked, verify you are human. Then tap the Compatible EPUB download.");
                return;
            }
            if (open.isEmpty()) open(last);
            else for (String url : open.split("\n")) open(url);
            if (at >= 0 && at < tabs.size()) show(tabs.get(at));
        };
        // Closed while private: what that session left behind is cleared first.
        if (kept.getBoolean(" private", false)) {
            open("about:blank");
            signOutThen(() -> {
                kept.edit().remove(" private").apply();
                drop(tabs);
                start.run();
            });
        } else start.run();
    }

    // ---- the ⋮ menu ----
    private static final String[][] SITES = {{"Standard Ebooks", HOME}, {"Project Gutenberg", "https://www.gutenberg.org/ebooks/"},
            {"Internet Archive books", "https://archive.org/details/texts"}};
    private void menu(View at) {
        PopupMenu m = new PopupMenu(this, at);
        for (String item : new String[]{"⬇ Downloads (" + downloaded().size() + ")", "📥 Go to Waiting", "📚 Free book sites", "⭐ Save this page", "🔖 Saved pages",
                web.getSettings().getUserAgentString().contains("Mobile") ? "🖥 Desktop site" : "📱 Mobile site", "🔗 Copy link", "🚪 Sign out of all sites"})
            m.getMenu().add(item);
        m.setOnMenuItemClickListener(picked -> {
            String what = picked.getTitle().toString();
            if (what.startsWith("⬇")) downloads();
            else if (what.startsWith("📥")) finish();
            else if (what.startsWith("📚")) choose("Free book sites", SITES);
            else if (what.startsWith("⭐")) keepPage();
            else if (what.startsWith("🔖")) saved();
            else if (what.startsWith("🖥") || what.startsWith("📱")) {
                String normalAgent = WebSettings.getDefaultUserAgent(this);
                web.getSettings().setUserAgentString(what.startsWith("🖥") ? normalAgent.replace("Mobile ", "").replaceAll("\\(Linux; Android[^)]*\\)", "(X11; Linux x86_64)") : normalAgent);
                web.reload();
            } else if (what.startsWith("🔗")) {
                ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("link", web.getUrl()));
                say("Link copied");
            } else new AlertDialog.Builder(this).setMessage("Sign out of every website in this browser?").setNegativeButton("Cancel", null)
                    .setPositiveButton("Sign out", (d, w) -> {
                        SharedPreferences.Editor e = kept.edit();
                        for (String key : kept.getAll().keySet()) if (key.startsWith("https://")) e.remove(key);
                        e.apply();
                        signOutThen(() -> web.reload());
                    }).show();
            return true;
        });
        m.show();
    }
    // Each download sits in its own folder, so the book keeps its own name. Newest first.
    private java.util.List<File> downloaded() {
        java.util.List<File> out = new java.util.ArrayList<>();
        File[] folders = new File(getFilesDir(), "downloads").listFiles(File::isDirectory);
        if (folders == null) return out;
        java.util.Arrays.sort(folders, (a, b) -> b.getName().compareTo(a.getName()));
        for (File folder : folders) {
            File[] files = folder.listFiles();
            if (files != null) for (File f : files) out.add(f);
        }
        return out;
    }
    /** Tick books, then send them to Waiting or delete them. */
    private void downloads() {
        java.util.List<File> books = downloaded();
        if (books.isEmpty()) { say("No downloads yet"); return; }
        String[] names = new String[books.size()];
        boolean[] ticked = new boolean[names.length];
        for (int i = 0; i < names.length; i++)
            names[i] = shownName(books.get(i)) + String.format(Locale.ROOT, "  (%.1f MB)", books.get(i).length() / 1e6);
        new AlertDialog.Builder(this).setTitle("Tick the books you want")
                .setMultiChoiceItems(names, ticked, (d, i, on) -> ticked[i] = on)
                .setPositiveButton("Add to Waiting", (d, w) -> {
                    int moved = 0;
                    File inbox = new File(getFilesDir(), "inbox");
                    inbox.mkdirs();
                    for (int i = 0; i < ticked.length; i++) {
                        File folder = books.get(i).getParentFile();
                        if (ticked[i] && folder.renameTo(new File(inbox, folder.getName()))) moved++;
                    }
                    if (moved == 0) say("Tick at least one book");
                    else finish(); // Waiting opens with them
                })
                .setNeutralButton("Delete", (d, w) -> {
                    for (int i = 0; i < ticked.length; i++)
                        if (ticked[i]) { File folder = books.get(i).getParentFile(); books.get(i).delete(); folder.delete(); }
                })
                .setNegativeButton("Close", null).show();
    }
    private void choose(String title, String[][] pages) {
        String[] names = new String[pages.length];
        for (int i = 0; i < pages.length; i++) names[i] = pages[i][0];
        new AlertDialog.Builder(this).setTitle(title).setItems(names, (d, i) -> go(pages[i][1])).show();
    }
    // Saved pages: one "title<tab>address" per line.
    private void keepPage() {
        if (hidden || web.getUrl() == null) { say(hidden ? "Pages are not saved in private" : "Nothing to save"); return; }
        String all = kept.getString(" saved", ""), title = String.valueOf(web.getTitle()).replaceAll("[\\t\\n]", " ");
        if (!(all + "\n").contains("\t" + web.getUrl() + "\n")) kept.edit().putString(" saved", (title + "\t" + web.getUrl() + "\n" + all).trim()).apply();
        say("Page saved");
    }
    private void saved() {
        String all = kept.getString(" saved", "");
        if (all.isEmpty()) { say("No saved pages yet"); return; }
        java.util.List<String[]> pages = new java.util.ArrayList<>();
        for (String line : all.split("\n")) if (line.contains("\t")) pages.add(line.split("\t", 2));
        choose("Saved pages", pages.toArray(new String[0][]));
    }

    // ---- tabs ----
    private WebView tab() {
        WebView w = new WebView(this);
        if (Build.VERSION.SDK_INT >= 26) // the phone's password manager, never in private
            w.setImportantForAutofill(hidden ? View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS : View.IMPORTANT_FOR_AUTOFILL_YES);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, false);
        w.setWebViewClient(new WebViewClient() {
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
                if (v == web && !address.hasFocus()) address.setText(url);
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { finish(); return true; }
            @Override public void onPageFinished(WebView v, String url) {
                remember(url);
                titles();
            }
        });
        w.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int done) {
                if (v != web) return;
                progress.setProgress(done);
                progress.setVisibility(done < 100 ? View.VISIBLE : View.INVISIBLE);
            }
            @Override public void onReceivedTitle(WebView v, String title) { titles(); }
        });
        w.setDownloadListener((url, agent, disposition, type, length) -> download(url, agent, disposition, type));
        // Holding a link opens it in a new tab.
        w.setOnLongClickListener(v -> {
            WebView.HitTestResult hit = w.getHitTestResult();
            if (hit.getType() != WebView.HitTestResult.SRC_ANCHOR_TYPE || hit.getExtra() == null) return false;
            open(hit.getExtra());
            return true;
        });
        return w;
    }
    private void open(String url) {
        if (tabs.size() >= MOST_TABS) { say("Close a tab first (" + MOST_TABS + " at most)"); return; }
        WebView w = tab();
        tabs.add(w);
        show(w);
        w.loadUrl(url);
    }
    private void show(WebView w) {
        web = w;
        holder.removeAllViews();
        holder.addView(w);
        address.clearFocus();
        address.setText(w.getUrl() == null ? "" : w.getUrl());
        progress.setVisibility(View.INVISIBLE);
        titles();
    }
    private void close() {
        int at = tabs.indexOf(web);
        tabs.remove(at);
        holder.removeAllViews();
        web.destroy();
        if (tabs.isEmpty()) open(HOME);
        else show(tabs.get(Math.max(0, at - 1)));
    }
    private void drop(java.util.List<WebView> list) {
        holder.removeAllViews();
        for (WebView w : list) w.destroy();
        list.clear();
    }
    private void titles() {
        strip.removeAllViews();
        for (WebView w : tabs) {
            String title = w.getTitle() == null || w.getTitle().isEmpty() ? "New tab" : w.getTitle();
            Button b = button((hidden ? "🕶 " : "") + (title.length() > 16 ? title.substring(0, 15) + "…" : title), v -> show(w));
            b.setAlpha(w == web ? 1f : 0.45f);
            strip.addView(b);
        }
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

    /** Private mode has its own tabs and starts signed out. Ending it closes them and brings back the saved sign-ins. */
    private void hide(boolean on) {
        if (on) {
            rememberAll();
            saveTabs();
            normal = tabs;
            normalTab = web;
            for (WebView w : normal) w.onPause(); // they must not run inside the private session
        }
        hidden = on;
        secret.setText(on ? "Private: on" : "Private: off");
        kept.edit().putBoolean(" private", on).apply();
        secret.setEnabled(false);
        holder.removeAllViews();
        if (!on) {
            web.clearCache(true);
            drop(tabs);
        }
        signOutThen(() -> {
            if (on) {
                tabs = new java.util.ArrayList<>();
                open(HOME);
            } else {
                restore();
                tabs = normal;
                normal = null;
                for (WebView w : tabs) w.onResume();
                show(normalTab);
            }
            secret.setEnabled(true);
        });
    }
    private void saveTabs() {
        if (hidden || getIntent().hasExtra("book")) return;
        StringBuilder urls = new StringBuilder();
        for (WebView w : tabs) if (w.getUrl() != null && w.getUrl().startsWith("https://")) urls.append(w.getUrl()).append('\n');
        kept.edit().putString(" tabs", urls.toString().trim()).putInt(" tab", tabs.indexOf(web)).apply();
    }
    private void signOutThen(Runnable next) {
        CookieManager.getInstance().removeAllCookies(done -> next.run());
    }

    @Override protected void onPause() {
        super.onPause();
        if (!hidden) {
            rememberAll();
            saveTabs();
        }
        CookieManager.getInstance().flush();
    }
    @Override protected void onDestroy() {
        if (hidden) {
            web.clearCache(true);
            signOutThen(() -> { restore(); kept.edit().remove(" private").apply(); });
        }
        drop(tabs);
        if (normal != null) drop(normal);
        super.onDestroy();
    }

    private void download(String address, String agent, String disposition, String type) {
        String guess = URLUtil.guessFileName(address, disposition, type), lower = guess.toLowerCase(Locale.ROOT);
        String ext = lower.endsWith(".epub") || "application/epub+zip".equals(type) ? "epub" : lower.endsWith(".pdf") || "application/pdf".equals(type) ? "pdf"
                : lower.endsWith(".zip") || "application/zip".equals(type) ? "zip" : null;
        if (ext == null || !address.startsWith("https://")) { say("Only EPUB, PDF and ZIP can be downloaded here"); return; }
        String stem = guess.replaceAll("\\.[A-Za-z0-9]{1,5}$", "").replaceAll("[\\\\/:*?\"<>|]", " ").trim();
        String name = clean(stem) + "." + ext;
        File store = new File(getFilesDir(), "downloads");
        store.mkdirs();
        String pageTitle = web.getTitle(); // read now: the tab may move on
        say("Downloading " + name);
        new Thread(() -> {
            File part = new File(store, System.currentTimeMillis() + ".part");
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
                            if ((size += n) > (ext.equals("zip") ? 5L << 30 : 1_000_000_000L)) throw new IOException("The file is too large");
                            out.write(buf, 0, n);
                        }
                    }
                    break;
                }
                // The book's own title beats the website's file name, which is often just letters and numbers.
                String better = ext.equals("epub") ? epubTitle(part) : null;
                if (better == null && looksRandom(stem) && pageTitle != null && !pageTitle.startsWith("http")) better = pageTitle;
                String named = better == null ? name : clean(better) + "." + ext;
                // One folder per download, so the book keeps its own name.
                File folder = new File(store, part.getName().replace(".part", ""));
                if (!folder.mkdirs() || !part.renameTo(new File(folder, named))) throw new IOException("Could not save the book");
                if (getIntent().hasExtra("book")) { // opened for this one book: hand it straight back
                    File inbox = new File(getFilesDir(), "inbox");
                    inbox.mkdirs();
                    if (folder.renameTo(new File(inbox, folder.getName()))) { say(named + " downloaded"); runOnUiThread(this::finish); return; }
                }
                say(named + " saved. Open ⋮ then Downloads to add it to Waiting");
            } catch (Exception e) {
                part.delete();
                say("Download failed: " + e.getMessage());
            }
        }).start();
    }

    private static String clean(String name) {
        String out = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
        if (out.startsWith(".")) out = out.substring(1);
        return out.isEmpty() ? "Book" : out.length() > 80 ? out.substring(0, 80).trim() : out;
    }
    /** One unbroken run of letters and digits, or a bare "download", says nothing about the book. */
    private static boolean looksRandom(String stem) {
        return stem.matches("(?i)(download|downloadfile|file|book|get|index)( ?\\(?\\d+\\)?)?") || stem.matches("[A-Za-z0-9]{8,}");
    }
    private String shownName(File f) {
        String title = f.getName().endsWith(".epub") ? epubTitle(f) : null;
        return title == null ? f.getName() : clean(title);
    }
    /** The title and author written inside an EPUB. */
    private static String epubTitle(File file) {
        try (java.util.zip.ZipFile zip = new java.util.zip.ZipFile(file)) {
            java.util.Enumeration<? extends java.util.zip.ZipEntry> all = zip.entries();
            while (all.hasMoreElements()) {
                java.util.zip.ZipEntry e = all.nextElement();
                if (!e.getName().toLowerCase(Locale.ROOT).endsWith(".opf")) continue;
                ByteArrayOutputStream o = new ByteArrayOutputStream();
                try (InputStream in = zip.getInputStream(e)) {
                    byte[] buf = new byte[8192];
                    for (int n; (n = in.read(buf)) > 0 && o.size() < 1_000_000; ) o.write(buf, 0, n);
                }
                String opf = o.toString("UTF-8"), title = tag(opf, "title"), author = tag(opf, "creator");
                return title == null ? null : author == null ? title : title + " - " + author;
            }
        } catch (IOException ignored) { /* the file name will do */ }
        return null;
    }
    private static String tag(String opf, String name) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("<dc:" + name + "\\b[^>]*>([^<]+)<").matcher(opf);
        String text = m.find() ? android.text.Html.fromHtml(m.group(1)).toString().trim() : "";
        return text.isEmpty() ? null : text;
    }

    private void say(String text) { runOnUiThread(() -> Toast.makeText(getApplicationContext(), text, Toast.LENGTH_LONG).show()); }
}

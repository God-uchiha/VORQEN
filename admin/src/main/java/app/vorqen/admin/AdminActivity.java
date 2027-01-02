package app.vorqen.admin;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.os.Build;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.*;
import android.widget.FrameLayout;
import android.view.WindowManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Owner tool. It can change the shelf only with the owner's GitHub token, which GitHub verifies. */
public class AdminActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String REPO = "/repos/God-uchiha/VORQEN";
    private WebView web;
    private File uploads;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        uploads = new File(getFilesDir(), "uploads"); // not the cache: waiting books must survive
        uploads.mkdirs();
        web = new WebView(this);
        FrameLayout root = new FrameLayout(this);
        root.addView(web);
        root.setOnApplyWindowInsetsListener((v, i) -> {
            v.setPadding(i.getSystemWindowInsetLeft(), i.getSystemWindowInsetTop(), i.getSystemWindowInsetRight(), i.getSystemWindowInsetBottom());
            return i;
        });
        setContentView(root);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "Admin");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return HOST.equals(r.getUrl().getHost()) ? serve(r.getUrl()) : null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !HOST.equals(r.getUrl().getHost());
            }
            // The phone may close the page to free memory: start it again instead of crashing.
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
        });
        web.loadUrl("https://" + HOST + "/admin/index.html");
        reportCrash();
    }

    /** If the app stopped last time, shows why, so the reason can be passed on. Nothing is sent anywhere. */
    private void reportCrash() {
        File note = new File(getFilesDir(), "crash.txt");
        Thread.UncaughtExceptionHandler before = Thread.getDefaultUncaughtExceptionHandler();
        if (!(before instanceof CrashNote)) Thread.setDefaultUncaughtExceptionHandler(new CrashNote(note, before));
        if (!note.isFile()) return;
        try (BufferedReader in = new BufferedReader(new InputStreamReader(new FileInputStream(note), StandardCharsets.UTF_8))) {
            StringBuilder text = new StringBuilder();
            for (String line; (line = in.readLine()) != null && text.length() < 900; ) text.append(line).append('\n');
            new android.app.AlertDialog.Builder(this).setTitle("The app stopped last time").setMessage(text)
                    .setPositiveButton("Close", null).show();
        } catch (IOException ignored) { /* nothing to show */ }
        note.delete();
    }

    private static final class CrashNote implements Thread.UncaughtExceptionHandler {
        private final File note;
        private final Thread.UncaughtExceptionHandler next;
        CrashNote(File note, Thread.UncaughtExceptionHandler next) { this.note = note; this.next = next; }
        @Override public void uncaughtException(Thread thread, Throwable error) {
            try (PrintWriter out = new PrintWriter(note, "UTF-8")) { error.printStackTrace(out); }
            catch (Exception ignored) { /* the crash itself matters more */ }
            if (next != null) next.uncaughtException(thread, error);
        }
    }

    /** While books are being added the work carries on behind other apps. */
    private void keepGoing(boolean on) {
        Intent service = new Intent(this, KeepService.class);
        // The page must not be treated as idle just because it is out of sight.
        web.setRendererPriorityPolicy(on ? WebView.RENDERER_PRIORITY_IMPORTANT : WebView.RENDERER_PRIORITY_BOUND, !on);
        KeepService.wanted = on;
        if (!on) {
            // Stopping a service before it has shown its notice crashes the app, so stopping waits a moment.
            web.postDelayed(() -> { if (!KeepService.wanted && KeepService.running) stopService(service); }, 5000);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0)
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 9);
        try { startForegroundService(service); }
        catch (RuntimeException ignored) { /* not allowed right now: the work still runs while the app is open */ }
    }

    @Override protected void onDestroy() {
        KeepService.wanted = false;
        if (KeepService.running) stopService(new Intent(this, KeepService.class));
        super.onDestroy();
    }

    private WebResourceResponse serve(Uri url) {
        try {
            String path = url.getPath().substring(1);
            if (path.startsWith("secover/"))
                return new WebResourceResponse("image/svg+xml", "utf-8", new FileInputStream(SourceCover.get(getCacheDir(), path.substring(8))));
            if (path.equals("pic")) return picture(url.getQueryParameter("u"));
            if (path.matches("catalog/gutenberg\\.csv")) return new WebResourceResponse("text/csv", "utf-8", new FileInputStream(new File(getFilesDir(), path.substring(8))));
            if (path.startsWith("files/")) return new WebResourceResponse("application/octet-stream", null, new FileInputStream(local(path.substring(6))));
            String mime = path.endsWith(".bcmap") ? "application/octet-stream" : path.endsWith(".js") || path.endsWith(".mjs") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "text/html";
            return new WebResourceResponse(mime, "utf-8", getAssets().open(path));
        } catch (Exception e) {
            return null;
        }
    }

    /** Standard Ebooks covers do not load straight into the page, so the app fetches them. Runs off the main thread. */
    private static WebResourceResponse picture(String address) throws IOException {
        URL u = new URL(address);
        if (!"https".equals(u.getProtocol()) || !"standardebooks.org".equals(u.getHost()) || !u.getPath().startsWith("/images/covers/"))
            throw new IOException("Not a cover");
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("User-Agent", "VORQEN-Admin");
        if (c.getResponseCode() != 200) { c.disconnect(); throw new IOException("No picture"); }
        return new WebResourceResponse(c.getContentType(), null, c.getInputStream());
    }

    private File local(String id) throws IOException {
        if (id == null || !id.matches("[a-f0-9]{64}")) throw new IOException("Unknown file");
        return new File(uploads, id);
    }

    private void js(String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }
    private void reply(int id, int status, String text) { js("onApi(" + id + "," + status + "," + JSONObject.quote(text) + ")"); }

    // ---- token, encrypted with a key that never leaves the phone ----
    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias("token")) return (SecretKey) store.getKey("token", null);
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder("token", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    private String token() throws Exception {
        String saved = getPreferences(MODE_PRIVATE).getString("token", null);
        if (saved == null) throw new IOException("Sign in first");
        String[] p = saved.split(":");
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
        return new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    private HttpURLConnection open(String url, String method) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(false); // the token must not follow a redirect
        c.setRequestMethod(method);
        c.setConnectTimeout(20000);
        c.setReadTimeout(120000);
        c.setRequestProperty("Authorization", "Bearer " + token());
        c.setRequestProperty("Accept", "application/vnd.github+json");
        c.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        c.setRequestProperty("User-Agent", "VORQEN-Admin");
        return c;
    }

    private void answer(int id, HttpURLConnection c) throws IOException {
        int status = c.getResponseCode();
        InputStream in = status < 400 ? c.getInputStream() : c.getErrorStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (in != null) try (InputStream i = in) {
            byte[] buf = new byte[32768];
            for (int n; (n = i.read(buf)) > 0; ) out.write(buf, 0, n);
        }
        reply(id, status, out.toString("UTF-8"));
    }

    private class Bridge {
        @JavascriptInterface public boolean signedIn() { return getPreferences(MODE_PRIVATE).contains("token"); }
        @JavascriptInterface public void signOut() { getPreferences(MODE_PRIVATE).edit().clear().apply(); }
        @JavascriptInterface public String signIn(String token) {
            try {
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.ENCRYPT_MODE, key());
                String value = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":"
                        + Base64.encodeToString(c.doFinal(token.trim().getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
                getPreferences(MODE_PRIVATE).edit().putString("token", value).apply();
                return "ok";
            } catch (Exception e) {
                return "Could not store the key on this phone";
            }
        }

        /** A request to this one repository. */
        @JavascriptInterface public void api(int id, String method, String path, String body) {
            new Thread(() -> {
                try {
                    if (!(path.isEmpty() || path.startsWith("/")) || path.contains("..")) throw new IOException("Not allowed");
                    HttpURLConnection c = open("https://api.github.com" + REPO + path, method);
                    if (!body.isEmpty()) {
                        c.setDoOutput(true);
                        c.setRequestProperty("Content-Type", "application/json");
                        try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
                    }
                    answer(id, c);
                } catch (Exception e) {
                    reply(id, 0, String.valueOf(e.getMessage()));
                }
            }).start();
        }

        @JavascriptInterface public void upload(int id, String fileId, String releaseId, String name) {
            new Thread(() -> {
                try {
                    if (!releaseId.matches("\\d+") || !name.matches("[a-f0-9]{64}\\.(epub|pdf|txt)")) throw new IOException("Not allowed");
                    File f = local(fileId);
                    HttpURLConnection c = open("https://uploads.github.com" + REPO + "/releases/" + releaseId + "/assets?name=" + name, "POST");
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/octet-stream");
                    c.setFixedLengthStreamingMode(f.length());
                    long sent = 0;
                    int shown = -1;
                    try (InputStream in = new FileInputStream(f); OutputStream o = c.getOutputStream()) {
                        byte[] buf = new byte[262144];
                        for (int n; (n = in.read(buf)) > 0; ) {
                            o.write(buf, 0, n);
                            sent += n;
                            int pct = (int) (sent * 100 / f.length());
                            if (pct != shown) js("onProgress(" + id + "," + (shown = pct) + ")");
                        }
                    }
                    answer(id, c);
                } catch (Exception e) {
                    reply(id, 0, String.valueOf(e.getMessage()));
                }
            }).start();
        }

        /** Keeps Gutenberg's own list of its books on the phone, renewed weekly. No key is sent. */
        @JavascriptInterface public void catalog(int id, String which) {
            new Thread(() -> {
                String name = "gutenberg";
                File kept = new File(getFilesDir(), name + ".csv"), part = new File(getFilesDir(), name + ".part");
                try {
                    if (kept.isFile() && System.currentTimeMillis() - kept.lastModified() < 7L * 86400000) { reply(id, 200, ""); return; }
                    HttpURLConnection c = (HttpURLConnection) new URL("https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv.gz").openConnection();
                    c.setConnectTimeout(30000);
                    c.setReadTimeout(120000);
                    c.setRequestProperty("User-Agent", "VORQEN-Admin");
                    c.setRequestProperty("Accept-Encoding", "identity");
                    if (c.getResponseCode() != 200) throw new IOException("The library answered with error " + c.getResponseCode());
                    long total = c.getContentLengthLong(), read = 0;
                    int shown = -1;
                    File packed = new File(getFilesDir(), name + ".download");
                    try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(packed)) {
                        byte[] buf = new byte[65536];
                        for (int n; (n = in.read(buf)) > 0; ) {
                            o.write(buf, 0, n);
                            read += n;
                            // Without a known size, show how many megabytes have arrived.
                            int pct = total > 0 ? (int) Math.min(100, read * 100 / total) : (int) (read >> 20);
                            if (pct != shown) js("onProgress(" + id + "," + (shown = pct) + ")");
                        }
                    }
                    try (InputStream in = new java.util.zip.GZIPInputStream(new FileInputStream(packed)); OutputStream o = new FileOutputStream(part)) {
                        byte[] buf = new byte[65536];
                        for (int n; (n = in.read(buf)) > 0; ) o.write(buf, 0, n);
                    }
                    packed.delete();
                    if (!part.renameTo(kept)) throw new IOException("Could not save the book list");
                    reply(id, 200, "");
                } catch (Exception e) {
                    part.delete();
                    // An older copy is better than none.
                    if (kept.isFile()) reply(id, 200, ""); else reply(id, 0, "Could not get the book list: " + e.getMessage());
                }
            }).start();
        }

        /** Reads one web page or book list as text. No key or cookie is sent. */
        @JavascriptInterface public void page(int id, String address) {
            new Thread(() -> {
                try {
                    URL url = new URL(address);
                    for (int hop = 0; hop < 6; hop++) {
                        if (!outside(url.getHost())) throw new IOException("Not an internet address");
                        if (!url.getProtocol().equals("https")) url = new URL("https", url.getHost(), url.getFile());
                        HttpURLConnection c = (HttpURLConnection) url.openConnection();
                        c.setInstanceFollowRedirects(false);
                        c.setConnectTimeout(15000);
                        c.setReadTimeout(30000);
                        c.setRequestProperty("User-Agent", "VORQEN-Admin");
                        int status = c.getResponseCode();
                        if (status >= 300 && status < 400) { url = new URL(url, c.getHeaderField("Location")); c.disconnect(); continue; }
                        if (status != 200) {
                            String retry = String.valueOf(c.getHeaderField("Retry-After"));
                            throw new IOException("The website answered with error " + status + (retry.matches("\\d{1,5}") ? " wait " + retry : ""));
                        }
                        String type = String.valueOf(c.getContentType()).toLowerCase(java.util.Locale.ROOT);
                        if (!type.matches("(text/|application/(atom\\+xml|xml|xhtml)).*")) throw new IOException("That is not a web page");
                        ByteArrayOutputStream o = new ByteArrayOutputStream();
                        try (InputStream in = c.getInputStream()) {
                            byte[] buf = new byte[65536];
                            for (int n; (n = in.read(buf)) > 0; ) {
                                o.write(buf, 0, n);
                                if (o.size() > 4_000_000) break;
                            }
                        }
                        java.util.regex.Matcher m = java.util.regex.Pattern.compile("charset=\"?([\\w-]+)").matcher(type);
                        String text = o.toString(m.find() ? m.group(1) : "UTF-8");
                        reply(id, 200, new JSONObject().put("url", url.toString()).put("text", text).toString());
                        return;
                    }
                    throw new IOException("Too many redirects");
                } catch (Exception e) {
                    reply(id, 0, String.valueOf(e.getMessage()));
                }
            }).start();
        }

        /** Only public websites: never the phone itself or the home network. */
        private boolean outside(String host) throws IOException {
            for (java.net.InetAddress a : java.net.InetAddress.getAllByName(host))
                if (a.isLoopbackAddress() || a.isSiteLocalAddress() || a.isLinkLocalAddress() || a.isAnyLocalAddress() || a.isMulticastAddress()) return false;
            return true;
        }

        /** Downloads a book file from a website. No key is sent. */
        @JavascriptInterface public void fetch(int id, String address, String ext) {
            new Thread(() -> {
                try {
                    if (!ext.matches("epub|pdf")) throw new IOException("Not allowed");
                    URL url = new URL(address);
                    HttpURLConnection c = null;
                    // Like a browser, what one step hands over is given back on the next, to the same site only.
                    String cookies = "", from = "", site = url.getHost();
                    boolean again = false;
                    for (int hop = 0; hop < 6; hop++) {
                        String host = url.getHost();
                        if (!outside(host)) throw new IOException("Not an internet address");
                        if (!url.getProtocol().equals("https")) url = new URL("https", host, url.getFile());
                        c = (HttpURLConnection) url.openConnection();
                        c.setInstanceFollowRedirects(false); // every step is checked
                        c.setConnectTimeout(20000);
                        c.setReadTimeout(60000);
                        c.setRequestProperty("User-Agent", "VORQEN-Admin");
                        if (host.equals(site) && !cookies.isEmpty()) c.setRequestProperty("Cookie", cookies);
                        if (host.equals(site) && !from.isEmpty()) c.setRequestProperty("Referer", from);
                        int status = c.getResponseCode();
                        if (status >= 300 && status < 400) { url = new URL(url, c.getHeaderField("Location")); c.disconnect(); continue; }
                        if (status != 200) {
                            String retry = String.valueOf(c.getHeaderField("Retry-After"));
                            throw new IOException("The website answered with error " + status + (retry.matches("\\d{1,5}") ? " wait " + retry : ""));
                        }
                        if (host.equals(site) && c.getHeaderFields().get("Set-Cookie") != null)
                            for (String one : c.getHeaderFields().get("Set-Cookie"))
                                cookies += (cookies.isEmpty() ? "" : "; ") + one.split(";", 2)[0];
                        // Some sites answer with a "your download has started" page (HTML or XHTML) that leads on to the file.
                        if (String.valueOf(c.getContentType()).contains("html")) {
                            String text = start(c.getInputStream());
                            Matcher next = Pattern.compile("(?i)http-equiv=[\"']refresh[\"'][^>]*?url=['\"]?([^\"'>]+)").matcher(text);
                            URL onward = next.find() ? new URL(url, next.group(1).replace("&amp;", "&")) : null;
                            // The same address is asked once more, now that the page has been seen.
                            if (onward != null && (!onward.toString().equals(url.toString()) || !again)) {
                                again = onward.toString().equals(url.toString());
                                from = url.toString(); url = onward; c.disconnect(); continue;
                            }
                            Matcher title = Pattern.compile("(?is)<title>(.*?)</title>").matcher(text);
                            String said = title.find() ? title.group(1).trim() : "no title";
                            throw new IOException("The website sent a web page instead of the book: " + said.substring(0, Math.min(80, said.length())));
                        }
                        long total = c.getContentLengthLong();
                        int[] shown = {-1};
                        JSONObject got = keep(c.getInputStream(), "The book", ext, done -> {
                            int pct = total > 0 ? (int) Math.min(100, done * 100 / total) : 0;
                            if (pct != shown[0]) js("onProgress(" + id + "," + (shown[0] = pct) + ")");
                        });
                        reply(id, 200, got.toString());
                        return;
                    }
                    throw new IOException("Too many redirects");
                } catch (Exception e) {
                    reply(id, 0, String.valueOf(e.getMessage()));
                }
            }).start();
        }

        /** One Standard Ebooks book from its public source on GitHub. No key is sent. */
        @JavascriptInterface public void source(int id, String repo) {
            new Thread(() -> {
                File zip = null, epub = null;
                try {
                    if (!repo.matches("[a-z0-9-]+(_[a-z0-9-]+)+")) throw new IOException("Not allowed");
                    HttpURLConnection c = (HttpURLConnection) new URL("https://codeload.github.com/standardebooks/" + repo + "/zip/HEAD").openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(120000);
                    c.setRequestProperty("User-Agent", "VORQEN-Admin");
                    int status = c.getResponseCode();
                    if (status != 200) {
                        String retry = String.valueOf(c.getHeaderField("Retry-After"));
                        throw new IOException("GitHub answered with error " + status + (retry.matches("\\d{1,5}") ? " wait " + retry : ""));
                    }
                    zip = File.createTempFile("source", ".zip", getCacheDir());
                    long size = 0;
                    try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(zip)) {
                        byte[] buf = new byte[65536];
                        for (int n; (n = in.read(buf)) > 0; ) {
                            if ((size += n) > 500_000_000L) throw new IOException("The book is too large");
                            out.write(buf, 0, n);
                        }
                    }
                    epub = File.createTempFile("source", ".epub", getCacheDir());
                    try (OutputStream out = new FileOutputStream(epub)) { SourceEpub.pack(zip, out); }
                    reply(id, 200, keep(new FileInputStream(epub), "The book", "epub", null).toString());
                } catch (Exception e) {
                    reply(id, 0, String.valueOf(e.getMessage()));
                } finally {
                    if (zip != null) zip.delete();
                    if (epub != null) epub.delete();
                }
            }).start();
        }

        /** Opens one book's page so the owner can pass any check and tap download. */
        @JavascriptInterface public void getBook(String page) {
            if (!page.startsWith("https://standardebooks.org/ebooks/")) return;
            runOnUiThread(() -> startActivity(new Intent(AdminActivity.this, BrowserActivity.class).putExtra("book", page)));
        }
        @JavascriptInterface public void browser() {
            runOnUiThread(() -> startActivity(new Intent(AdminActivity.this, BrowserActivity.class)));
        }
        /** Hands over the books the built-in browser downloaded. */
        @JavascriptInterface public void collect() { new Thread(AdminActivity.this::takeInbox).start(); }

        @JavascriptInterface public void pickZip() {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                            .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/zip", "application/x-zip-compressed"}), 1);
                } catch (ActivityNotFoundException e) {
                    js("onPickError('No file picker on this phone')");
                }
            });
        }

        @JavascriptInterface public void pick() {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                            .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/epub+zip", "application/pdf", "text/plain"}), 1);
                } catch (ActivityNotFoundException e) {
                    js("onPickError('No file picker on this phone')");
                }
            });
        }
        @JavascriptInterface public void pickImage() {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"), 2);
                } catch (ActivityNotFoundException e) {
                    js("onPickError('No file picker on this phone')");
                }
            });
        }
        /** Saves an edition the app made itself, ready to upload. */
        @JavascriptInterface public boolean put(String id, String data) {
            try (OutputStream o = new FileOutputStream(local(id))) {
                o.write(Base64.decode(data, Base64.DEFAULT));
                return true;
            } catch (Exception e) {
                return false;
            }
        }
        @JavascriptInterface public boolean has(String id) {
            try { return local(id).isFile(); } catch (IOException e) { return false; }
        }
        @JavascriptInterface public void awake(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                keepGoing(on);
            });
        }
        @JavascriptInterface public void discard(String id) {
            try { local(id).delete(); } catch (IOException ignored) {}
        }
    }

    private synchronized void takeInbox() {
        File[] folders = new File(getFilesDir(), "inbox").listFiles(File::isDirectory);
        if (folders == null) return;
        JSONArray got = new JSONArray();
        boolean zipped = false;
        for (File folder : folders) {
            File[] files = folder.listFiles();
            if (files != null) for (File f : files) {
                try {
                    if (f.getName().toLowerCase().endsWith(".zip")) { zipped = true; unzip(new FileInputStream(f), f.getName(), got); }
                    else got.put(keep(new FileInputStream(f), f.getName(), f.getName().endsWith(".pdf") ? "pdf" : "epub", null));
                }
                catch (Exception e) { js("onPickError(" + JSONObject.quote(String.valueOf(e.getMessage())) + ")"); }
                if (f.getName().toLowerCase().endsWith(".zip") && getSharedPreferences("zips", MODE_PRIVATE).contains(f.getName())) {
                    File back = new File(getFilesDir(), "downloads");
                    back.mkdirs();
                    folder.renameTo(new File(back, folder.getName()));
                } else f.delete();
            }
            folder.delete();
        }
        if (got.length() > 0 || zipped) js("onPicked(" + got + ")");
    }

    @Override protected void onResume() {
        super.onResume();
        js("window.collect&&collect()");
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (result != RESULT_OK || data == null) return;
        if (code == 2) {
            new Thread(() -> {
                try { js("onImage(" + JSONObject.quote(picture(data.getData())) + ")"); }
                catch (Exception e) { js("onPickError('Could not read that picture')"); }
            }).start();
            return;
        }
        new Thread(() -> {
            JSONArray picked = new JSONArray();
            int count = data.getClipData() != null ? data.getClipData().getItemCount() : 1;
            for (int i = 0; i < count; i++) {
                Uri uri = data.getClipData() != null ? data.getClipData().getItemAt(i).getUri() : data.getData();
                if (count > 1) js("window.onCopying&&onCopying(" + (i + 1) + "," + count + ")");
                try {
                    String name = displayName(uri);
                    if (name.toLowerCase().endsWith(".zip")) unzip(getContentResolver().openInputStream(uri), name, picked);
                    else picked.put(copy(uri));
                }
                catch (Exception e) { js("onPickError(" + JSONObject.quote(String.valueOf(e.getMessage())) + ")"); }
            }
            js("onPicked(" + picked + ")");
        }).start();
    }

    /** A chosen photo, turned upright, at most 700 px tall, as a JPEG data address. */
    private String picture(Uri uri) throws Exception {
        Bitmap full;
        if (Build.VERSION.SDK_INT >= 28) {
            full = ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(), uri), (decoder, info, source) -> {
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                int height = info.getSize().getHeight();
                if (height > 700) decoder.setTargetSize(Math.max(1, info.getSize().getWidth() * 700 / height), 700);
            });
        } else {
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            try (InputStream in = getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(in, null, o); }
            o.inSampleSize = Math.max(1, o.outHeight / 700);
            o.inJustDecodeBounds = false;
            try (InputStream in = getContentResolver().openInputStream(uri)) { full = BitmapFactory.decodeStream(in, null, o); }
        }
        if (full == null) throw new IOException("Not a picture");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        full.compress(Bitmap.CompressFormat.JPEG, 85, out);
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    /** Copies a chosen file into the cache, named by its SHA-256 so duplicates are obvious. */
    private String displayName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        }
        return "book";
    }

    /** Takes the next group of books out of a ZIP. Choosing the same ZIP again carries on where this stopped. */
    private void unzip(InputStream source, String name, JSONArray got) throws Exception {
        android.content.SharedPreferences seen = getSharedPreferences("zips", MODE_PRIVATE);
        java.util.Set<String> done = new java.util.HashSet<>(seen.getStringSet(name, new java.util.HashSet<>()));
        int before = done.size();
        ZipBooks.Result r = ZipBooks.read(source, done, 200, (file, ext, data) -> {
            got.put(keep(data, file, ext, null).put("bulk", true));
            js("window.onCopying&&onCopying(" + got.length() + "," + got.length() + ")");
        });
        if (r.more) seen.edit().putStringSet(name, done).apply();
        else seen.edit().remove(name).apply(); // finished: the next time starts over
        String said = r.more ? "Took " + r.taken + " books. Publish them, then choose the same ZIP again for more."
                : r.taken == 0 ? (before > 0 ? "No more books in " + name : "No EPUB or PDF books in " + name)
                : r.failed > 0 ? r.failed + " files in " + name + " could not be read" : null;
        if (said != null) js("window.onPickError&&onPickError(" + JSONObject.quote(said) + ")");
    }

    private JSONObject copy(Uri uri) throws Exception {
        String name = displayName(uri);
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase();
        if (!ext.matches("epub|pdf|txt")) throw new IOException(name + ": only EPUB, PDF, TXT and ZIP");
        try (InputStream in = getContentResolver().openInputStream(uri)) { return keep(in, name, ext, null); }
    }

    /** The first part of a web page, enough to see where it leads. */
    private static String start(InputStream source) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = source) {
            byte[] buf = new byte[8192];
            for (int n; out.size() < 200_000 && (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        }
        return out.toString("UTF-8");
    }

    private JSONObject keep(InputStream source, String name, String ext, java.util.function.LongConsumer progress) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        File temp = File.createTempFile("book", ".tmp", uploads);
        long size = 0;
        temp.deleteOnExit();
        try (InputStream in = source; OutputStream out = new FileOutputStream(temp)) {
            byte[] buf = new byte[65536];
            for (int n; (n = in.read(buf)) > 0; ) {
                size += n;
                if (size > 1_000_000_000L) { temp.delete(); throw new IOException(name + " is over 1 GB"); }
                digest.update(buf, 0, n);
                out.write(buf, 0, n);
                if (progress != null) progress.accept(size);
            }
        }
        byte[] head = new byte[5];
        try (InputStream in = new FileInputStream(temp)) { in.read(head); }
        String start = new String(head, StandardCharsets.ISO_8859_1);
        if (size == 0 || (ext.equals("epub") && !start.startsWith("PK")) || (ext.equals("pdf") && !start.startsWith("%PDF"))) {
            temp.delete();
            throw new IOException(name + " is not a valid " + ext.toUpperCase());
        }
        StringBuilder sha = new StringBuilder();
        for (byte b : digest.digest()) sha.append(String.format("%02x", b));
        if (!temp.renameTo(new File(uploads, sha.toString()))) throw new IOException("Could not read " + name);
        return new JSONObject().put("id", sha.toString()).put("name", name).put("ext", ext).put("size", size);
    }
}

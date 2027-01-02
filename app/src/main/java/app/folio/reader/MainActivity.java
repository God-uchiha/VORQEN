package app.folio.reader;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.*;
import android.provider.OpenableColumns;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.View;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.FrameLayout;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** Hosts the bundled interface and provides what a web page cannot do itself. */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int IMPORT = 1, SAVE_BACKUP = 2, OPEN_BACKUP = 3;

    private WebView web;
    private FrameLayout root;
    private Books books;
    private TextToSpeech tts;
    private boolean ttsReady;
    private String pendingBackup;
    private boolean darkBars, fullScreen;

    /** One place decides the system bars, so full screen and theme never overwrite each other. */
    private void applySystemBars() {
        int flags = darkBars ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        if (fullScreen) flags |= View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        getWindow().getDecorView().setSystemUiVisibility(flags);
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        books = Books.get(this);
        books.onChange = () -> js("window.onDownloadsChanged&&onDownloadsChanged()");
        web = new WebView(this);
        root = new FrameLayout(this);
        root.addView(web);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebChromeClient(new WebChromeClient()); // enables prompt() and confirm()
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return HOST.equals(r.getUrl().getHost()) ? serve(r.getUrl()) : null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !HOST.equals(r.getUrl().getHost()); // the bridge never meets another origin
            }
        });
        web.loadUrl("https://" + HOST + "/index.html");

        tts = new TextToSpeech(this, status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (!ttsReady) return;
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onError(String id) {}
                @Override public void onDone(String id) { if ("last".equals(id)) js("window.onSpeechDone&&onSpeechDone()"); }
            });
        });

    }

    @Override protected void onDestroy() {
        books.onChange = () -> {};
        if (tts != null) tts.shutdown();
        web.destroy();
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.appBack?appBack():false", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }

    private void js(String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }

    // ---- local content: bundled assets, downloaded books, rendered PDF pages ----
    private WebResourceResponse serve(Uri url) {
        try {
            String path = url.getPath().substring(1);
            if (path.startsWith("online/")) { // runs off the main thread, so it may use the network
                books.online(path.substring(7), url.getQueryParameter("u"), url.getQueryParameter("ext"));
                return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[]{'o', 'k'}));
            }
            if (path.startsWith("secover/"))
                return new WebResourceResponse("image/svg+xml", "utf-8", new FileInputStream(SourceCover.get(getCacheDir(), path.substring(8))));
            if (path.startsWith("files/")) {
                File f = books.file(path.substring(6));
                if (f == null) return missing();
                return new WebResourceResponse("application/octet-stream", null, new FileInputStream(f));
            }
            if (path.startsWith("pdf/")) {
                String[] p = path.split("/");
                String w = url.getQueryParameter("w");
                return new WebResourceResponse("image/png", null,
                        new ByteArrayInputStream(renderPage(p[1], Integer.parseInt(p[2]), w == null ? 1200 : Integer.parseInt(w))));
            }
            String mime = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "text/html";
            return new WebResourceResponse(mime, "utf-8", getAssets().open("www/" + path));
        } catch (Exception | OutOfMemoryError e) {
            return missing();
        }
    }

    private static WebResourceResponse missing() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(404, "Not found");
        return r;
    }

    private synchronized byte[] renderPage(String key, int index, int width) throws IOException {
        File f = books.file(key);
        if (f == null) throw new FileNotFoundException();
        try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
             PdfRenderer pdf = new PdfRenderer(fd);
             PdfRenderer.Page page = pdf.openPage(index)) {
            int w = Math.max(200, Math.min(width, 2000));
            int h = Math.max(1, Math.min(4000, w * page.getHeight() / page.getWidth()));
            Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            bmp.eraseColor(Color.WHITE);
            page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
            bmp.recycle();
            return out.toByteArray();
        }
    }

    /** Methods visible to the bundled page as window.Android. */
    private class Bridge {
        @JavascriptInterface public String download(String key, String url, String title, String ext, String md5) {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0)
                runOnUiThread(() -> requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 9));
            return books.download(key, url, title, ext, md5);
        }
        @JavascriptInterface public void pause(String key) { books.pause(key); }
        @JavascriptInterface public void resume(String key) { books.resume(key); }
        @JavascriptInterface public String history() { return books.history(); }
        @JavascriptInterface public void clearHistory() { books.clearHistory(); }
        @JavascriptInterface public void setWifiOnly(boolean on) { books.setWifiOnly(on); }
        @JavascriptInterface public String downloads() { return books.list(); }
        @JavascriptInterface public void remove(String key) { books.remove(key); }
        @JavascriptInterface public String storage() { return books.storage(); }

        @JavascriptInterface public int pdfPages(String key) {
            File f = books.file(key);
            if (f == null) return -1;
            synchronized (MainActivity.this) {
                try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
                     PdfRenderer pdf = new PdfRenderer(fd)) {
                    return pdf.getPageCount();
                } catch (Exception e) {
                    return -1;
                }
            }
        }

        @JavascriptInterface public void speak(String text) {
            runOnUiThread(() -> {
                if (!ttsReady) { js("onNativeError('Text to speech is not ready on this device')"); return; }
                tts.stop();
                int max = TextToSpeech.getMaxSpeechInputLength() - 1;
                for (int from = 0; from < text.length(); ) {
                    int to = Math.min(text.length(), from + max);
                    if (to < text.length()) {
                        int stop = text.lastIndexOf(". ", to - 1);
                        if (stop > from) to = stop + 1;
                    }
                    tts.speak(text.substring(from, to), TextToSpeech.QUEUE_ADD, null, to >= text.length() ? "last" : "part" + from);
                    from = to;
                }
            });
        }
        @JavascriptInterface public void stopSpeak() { runOnUiThread(() -> tts.stop()); }

        @JavascriptInterface public void copy(String text) {
            runOnUiThread(() -> ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE))
                    .setPrimaryClip(ClipData.newPlainText("VORQEN", text)));
        }
        @JavascriptInterface public void immersive(boolean on) {
            runOnUiThread(() -> {
                fullScreen = on;
                applySystemBars();
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                root.requestApplyInsets();
            });
        }
        @JavascriptInterface public void setDark(boolean dark) {
            runOnUiThread(() -> {
                root.setBackgroundColor(Color.parseColor(dark ? "#131110" : "#f6f1e8"));
                darkBars = dark;
                applySystemBars();
            });
        }

        @JavascriptInterface public void pickImport() {
            pick(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/epub+zip", "application/pdf", "text/plain"}), IMPORT);
        }
        @JavascriptInterface public void saveBackup(String json) {
            pendingBackup = json;
            pick(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                    .putExtra(Intent.EXTRA_TITLE, "vorqen-backup.json"), SAVE_BACKUP);
        }
        @JavascriptInterface public void openBackup() {
            pick(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), OPEN_BACKUP);
        }
    }

    private void pick(Intent intent, int code) {
        runOnUiThread(() -> {
            try { startActivityForResult(intent, code); }
            catch (ActivityNotFoundException e) { js("onNativeError('No file picker is available')"); }
        });
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        Uri uri = data.getData();
        new Thread(() -> {
            try {
                if (code == SAVE_BACKUP) {
                    if (pendingBackup == null) throw new IOException("Backup was interrupted, try again");
                    try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                        out.write(pendingBackup.getBytes(StandardCharsets.UTF_8));
                    }
                    pendingBackup = null;
                    js("onNativeError('Backup saved')");
                } else if (code == OPEN_BACKUP) {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    try (InputStream in = getContentResolver().openInputStream(uri)) { Books.copy(in, buf, 20_000_000); }
                    js("onBackupText(" + JSONObject.quote(buf.toString("UTF-8")) + ")");
                } else if (code == IMPORT) {
                    String name = "book";
                    try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                        if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
                    }
                    String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase();
                    String key = "local-" + UUID.randomUUID();
                    try (InputStream in = getContentResolver().openInputStream(uri)) { books.importFile(key, name, ext, in); }
                    js("onImported(" + JSONObject.quote(key) + "," + JSONObject.quote(name) + "," + JSONObject.quote(ext) + ")");
                }
            } catch (Exception e) {
                js("onNativeError(" + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
            }
        }).start();
    }
}

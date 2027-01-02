package app.folio.reader;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.ZipFile;

/** Book files and the download queue. One instance per process, shared with DownloadService. */
class Books {
    private static Books instance;
    static synchronized Books get(Context c) {
        if (instance == null) instance = new Books(c.getApplicationContext());
        return instance;
    }

    private final Context context;
    private final SharedPreferences index; // key -> job JSON
    private final SharedPreferences prefs;
    private final File dir;
    private final ExecutorService pool = Executors.newFixedThreadPool(2);
    private final Map<String, Integer> run = new ConcurrentHashMap<>(); // key -> live attempt number
    private final Map<String, long[]> live = new ConcurrentHashMap<>(); // key -> bytes, total, speed
    private int attempts;
    Runnable onChange = () -> {};

    private Books(Context c) {
        context = c;
        index = c.getSharedPreferences("downloads", Context.MODE_PRIVATE);
        prefs = c.getSharedPreferences("settings", Context.MODE_PRIVATE);
        dir = new File(c.getExternalFilesDir(null), "books");
        dir.mkdirs();
        // Books opened for reading online are temporary: they go when the app starts afresh.
        File[] old = onlineDir().listFiles();
        if (old != null) for (File f : old) f.delete();
        ConnectivityManager net = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        net.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { resumeWaiting(); }
        });
        // Pick up where the last process stopped.
        for (String key : index.getAll().keySet()) {
            JSONObject e = entry(key);
            if (e == null) continue;
            String s = e.optString("status");
            if (s.isEmpty()) { // saved by version 1.0
                File f = target(key, e.optString("ext"));
                set(e, "status", f.isFile() && looksRight(f, e.optString("ext")) ? "done" : "failed");
                save(key, e);
            } else if (s.equals("queued") || s.equals("running") || s.equals("waiting")) {
                enqueue(key, e);
            }
        }
    }

    private static boolean safeKey(String k) { return k != null && k.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,150}"); }
    private static boolean safeExt(String e) { return "epub".equals(e) || "pdf".equals(e) || "txt".equals(e); }
    static boolean trusted(String url) {
        Uri u = Uri.parse(url);
        String h = u.getHost();
        if ("https".equals(u.getScheme()) && h != null) {
            String p = u.getPath() == null ? "" : u.getPath();
            if (h.equals("github.com") && p.matches("/God-uchiha/VORQEN/releases/download/shelf(-[0-9]+)?/[^/]+") && !p.contains("..")) return true;
            if (h.equals("codeload.github.com") && isSource(url)) return true;
            if (h.equals("release-assets.githubusercontent.com") || h.equals("objects.githubusercontent.com")) return true;
        }
        return "https".equals(u.getScheme()) && h != null && (h.equals("gutenberg.org") || h.endsWith(".gutenberg.org")
                || h.equals("library.oapen.org") || h.equals("assets.openstax.org") || h.equals("archive.org") || h.endsWith(".archive.org"));
    }

    static boolean isSource(String url) {
        return url.matches("https://codeload\\.github\\.com/standardebooks/[a-z0-9-]+(_[a-z0-9-]+)+/zip/HEAD");
    }
    /** Turns a downloaded source into the book itself, in the same file. */
    private static void makeBook(File part) throws IOException {
        File made = new File(part.getPath() + ".epub");
        try {
            try (OutputStream out = new FileOutputStream(made)) { SourceEpub.pack(part, out); }
            if (!made.renameTo(part)) throw new IOException("Could not save the book");
        } catch (IOException e) {
            part.delete();
            throw e;
        } finally {
            made.delete();
        }
    }

    private JSONObject entry(String key) {
        try { return new JSONObject(index.getString(key, "")); }
        catch (Exception e) { return null; }
    }
    private static void set(JSONObject o, String k, Object v) {
        try { o.put(k, v); } catch (Exception ignored) {}
    }
    private void save(String key, JSONObject e) { index.edit().putString(key, e.toString()).apply(); }
    private File target(String key, String ext) { return new File(dir, key + "." + ext); }
    private File partial(String key) { return new File(dir, key + ".part"); }

    private File onlineDir() { return new File(context.getCacheDir(), "online"); }

    /** Fetches a book into temporary storage, to be read without adding it to Downloads. */
    File online(String key, String url, String ext) throws IOException {
        if (!safeKey(key) || !safeExt(ext) || url == null || !trusted(url)) throw new IOException("Not allowed");
        File folder = onlineDir(), done = new File(folder, key + "." + ext);
        if (done.isFile()) return done;
        folder.mkdirs();
        File part = File.createTempFile("book", ".part", folder);
        try {
            Transfer.fetch(url, part, Books::trusted, new Transfer.Progress() {
                @Override public boolean cancelled() { return false; }
                @Override public void update(long got, long total) {}
            });
            if (isSource(url)) makeBook(part);
            if (!looksRight(part, ext) || !part.renameTo(done)) throw new IOException("Not a readable book");
        } finally {
            part.delete();
        }
        return done;
    }

    /** The finished file for a key, or null. */
    File file(String key) {
        if (!safeKey(key)) return null;
        JSONObject e = entry(key);
        if (e != null && "done".equals(e.optString("status"))) {
            File f = target(key, e.optString("ext"));
            if (f.isFile()) return f;
        }
        for (String ext : new String[]{"epub", "pdf", "txt"}) {
            File f = new File(onlineDir(), key + "." + ext);
            if (f.isFile()) return f;
        }
        return null;
    }

    synchronized String download(String key, String url, String title, String ext, String md5) {
        if (!safeKey(key) || !safeExt(ext) || !trusted(url)) return "This source is not allowed";
        JSONObject old = entry(key);
        if (old != null && !"failed".equals(old.optString("status"))) return "duplicate";
        partial(key).delete();
        JSONObject e = new JSONObject();
        set(e, "url", url);
        set(e, "title", title);
        set(e, "ext", ext);
        set(e, "md5", md5);
        set(e, "added", System.currentTimeMillis());
        enqueue(key, e);
        return "ok";
    }

    private synchronized void enqueue(String key, JSONObject e) {
        set(e, "status", "queued");
        set(e, "reason", "");
        save(key, e);
        final int attempt = ++attempts;
        run.put(key, attempt);
        try { context.startForegroundService(new Intent(context, DownloadService.class)); }
        catch (Exception ignored) {} // not allowed from the background: the transfer still runs
        pool.execute(() -> work(key, attempt));
        onChange.run();
    }

    private boolean current(String key, int attempt) { return Integer.valueOf(attempt).equals(run.get(key)); }

    private synchronized void finish(String key, int attempt, String status, String reason) {
        if (!current(key, attempt)) return;
        JSONObject e = entry(key);
        if (e == null) return;
        set(e, "status", status);
        set(e, "reason", reason);
        save(key, e);
        if (status.equals("done") || status.equals("failed")) record(e.optString("title"), status);
        onChange.run();
    }

    private void work(String key, int attempt) {
        JSONObject e = entry(key);
        if (e == null || !current(key, attempt)) return;
        finish(key, attempt, "running", "");
        String ext = e.optString("ext");
        File part = partial(key);
        String error = "Download failed";
        for (int tries = 0; tries < 4; tries++) {
            if (!current(key, attempt)) return;
            if (prefs.getBoolean("wifiOnly", false)
                    && ((ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE)).isActiveNetworkMetered()) {
                finish(key, attempt, "waiting", "Waiting for Wi-Fi");
                return;
            }
            try {
                final long[] mark = {System.currentTimeMillis(), part.length()};
                boolean complete = Transfer.fetch(e.optString("url"), part, Books::trusted, new Transfer.Progress() {
                    @Override public boolean cancelled() { return !current(key, attempt); }
                    @Override public void update(long bytes, long total) {
                        long now = System.currentTimeMillis();
                        long[] old = live.get(key);
                        long speed = old == null ? 0 : old[2];
                        if (now - mark[0] >= 1000) {
                            speed = (bytes - mark[1]) * 1000 / (now - mark[0]);
                            mark[0] = now;
                            mark[1] = bytes;
                        }
                        live.put(key, new long[]{bytes, total, speed});
                    }
                });
                if (!complete) return;
                if (isSource(e.optString("url"))) makeBook(part);
                String md5 = e.optString("md5");
                if (!looksRight(part, ext) || (!md5.isEmpty() && !md5.equalsIgnoreCase(Transfer.digest(part, md5.length() == 64 ? "SHA-256" : "MD5")))) {
                    part.delete();
                    finish(key, attempt, "failed", "The file failed its integrity check");
                } else if (part.renameTo(target(key, ext))) {
                    finish(key, attempt, "done", "");
                } else {
                    finish(key, attempt, "failed", "Could not save the file");
                }
                return;
            } catch (Transfer.Fatal f) {
                finish(key, attempt, "failed", f.getMessage());
                return;
            } catch (IOException io) {
                error = dir.getUsableSpace() < 5_000_000 ? "Not enough storage" : "Network problem";
                try { Thread.sleep(2000L << tries); } catch (InterruptedException stop) { return; }
            }
        }
        boolean offline = ((ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE)).getActiveNetwork() == null;
        finish(key, attempt, offline ? "waiting" : "failed", offline ? "Waiting for the network" : error);
    }

    synchronized void resumeWaiting() {
        for (String key : index.getAll().keySet()) {
            JSONObject e = entry(key);
            if (e != null && "waiting".equals(e.optString("status"))) enqueue(key, e);
        }
    }

    synchronized void pause(String key) {
        JSONObject e = safeKey(key) ? entry(key) : null;
        if (e == null || "done".equals(e.optString("status"))) return;
        run.remove(key);
        set(e, "status", "paused");
        set(e, "reason", "Paused");
        save(key, e);
        onChange.run();
    }

    synchronized void resume(String key) {
        JSONObject e = safeKey(key) ? entry(key) : null;
        if (e == null) return;
        String s = e.optString("status");
        if (s.equals("paused") || s.equals("failed") || s.equals("waiting")) enqueue(key, e);
    }

    /** Cancels a transfer or deletes the copy. Library metadata lives elsewhere and stays. */
    synchronized void remove(String key) {
        JSONObject e = safeKey(key) ? entry(key) : null;
        if (e == null) return;
        run.remove(key);
        live.remove(key);
        partial(key).delete();
        target(key, e.optString("ext")).delete();
        index.edit().remove(key).apply();
        record(e.optString("title"), "removed");
        onChange.run();
    }

    boolean busy() {
        for (String key : index.getAll().keySet()) {
            JSONObject e = entry(key);
            String s = e == null ? "" : e.optString("status");
            if (s.equals("queued") || s.equals("running")) return true;
        }
        return false;
    }

    String list() {
        JSONArray a = new JSONArray();
        for (String key : index.getAll().keySet()) {
            JSONObject e = entry(key);
            if (e == null) continue;
            String ext = e.optString("ext"), status = e.optString("status"), reason = e.optString("reason");
            File f = target(key, ext);
            long bytes = f.length(), total = bytes, speed = 0;
            if (status.equals("done") && !f.isFile()) { status = "failed"; reason = "File is missing"; }
            if (!status.equals("done")) {
                long[] l = live.get(key);
                bytes = partial(key).length();
                total = l == null ? -1 : l[1];
                speed = l != null && status.equals("running") ? l[2] : 0;
            }
            JSONObject o = new JSONObject();
            set(o, "key", key);
            set(o, "ext", ext);
            set(o, "title", e.optString("title"));
            set(o, "status", status);
            set(o, "reason", reason);
            set(o, "bytes", bytes);
            set(o, "total", total);
            set(o, "speed", speed);
            set(o, "added", e.optLong("added"));
            a.put(o);
        }
        return a.toString();
    }

    private synchronized void record(String title, String event) {
        try {
            JSONArray old = new JSONArray(prefs.getString("history", "[]"));
            JSONArray next = new JSONArray().put(new JSONObject().put("title", title).put("event", event).put("at", System.currentTimeMillis()));
            for (int i = 0; i < Math.min(old.length(), 49); i++) next.put(old.get(i));
            prefs.edit().putString("history", next.toString()).apply();
        } catch (Exception ignored) {}
    }
    String history() { return prefs.getString("history", "[]"); }
    void clearHistory() { prefs.edit().remove("history").apply(); }
    void setWifiOnly(boolean on) {
        prefs.edit().putBoolean("wifiOnly", on).apply();
        if (!on) resumeWaiting();
    }

    /** Rejects error pages and damaged archives saved in place of a book. */
    private static boolean looksRight(File f, String ext) {
        try (InputStream in = new FileInputStream(f)) {
            byte[] head = new byte[5];
            int n = in.read(head);
            if (n <= 0) return false;
            String s = new String(head, 0, n, "ISO-8859-1");
            if ("pdf".equals(ext)) return s.startsWith("%PDF");
            if (!"epub".equals(ext)) return !s.startsWith("<!") && !s.startsWith("<htm");
            if (!s.startsWith("PK")) return false;
            try (ZipFile zip = new ZipFile(f)) { return zip.getEntry("META-INF/container.xml") != null; }
        } catch (IOException e) {
            return false;
        }
    }

    synchronized void importFile(String key, String name, String ext, InputStream in) throws IOException {
        if (!safeExt(ext)) throw new IOException("Only EPUB, PDF and TXT can be imported");
        File f = target(key, ext);
        try (OutputStream out = new FileOutputStream(f)) { copy(in, out, 500_000_000L); }
        catch (IOException e) { f.delete(); throw e; }
        if (!looksRight(f, ext)) { f.delete(); throw new IOException("That file is not a valid " + ext.toUpperCase()); }
        JSONObject e = new JSONObject();
        set(e, "title", name);
        set(e, "ext", ext);
        set(e, "status", "done");
        set(e, "added", System.currentTimeMillis());
        save(key, e);
    }

    static void copy(InputStream in, OutputStream out, long limit) throws IOException {
        byte[] buf = new byte[65536];
        long total = 0;
        for (int n; (n = in.read(buf)) > 0; ) {
            total += n;
            if (total > limit) throw new IOException("File is too large");
            out.write(buf, 0, n);
        }
    }

    String storage() {
        long used = 0;
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) used += f.length();
        return "{\"used\":" + used + ",\"free\":" + dir.getUsableSpace() + "}";
    }
}

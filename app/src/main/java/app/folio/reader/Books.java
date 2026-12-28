package app.folio.reader;

import android.app.DownloadManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.util.Map;

/**
 * Book files and downloads. Android's DownloadManager runs transfers in the background,
 * survives app restarts and resumes after network interruptions.
 */
class Books {
    private final Context context;
    private final DownloadManager manager;
    private final SharedPreferences index; // key -> {id, ext, title}
    private final File dir;

    Books(Context c) {
        context = c;
        manager = (DownloadManager) c.getSystemService(Context.DOWNLOAD_SERVICE);
        index = c.getSharedPreferences("downloads", Context.MODE_PRIVATE);
        dir = new File(c.getExternalFilesDir(null), "books");
        dir.mkdirs();
    }

    private static boolean safeKey(String k) { return k != null && k.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,150}"); }
    private static boolean safeExt(String e) { return "epub".equals(e) || "pdf".equals(e) || "txt".equals(e); }
    private static boolean trusted(String url) {
        Uri u = Uri.parse(url);
        String h = u.getHost();
        return "https".equals(u.getScheme()) && h != null && (h.equals("gutenberg.org") || h.endsWith(".gutenberg.org")
                || h.equals("archive.org") || h.endsWith(".archive.org"));
    }

    private JSONObject entry(String key) {
        try { return new JSONObject(index.getString(key, "")); }
        catch (Exception e) { return null; }
    }

    private void put(String key, long id, String ext, String title) {
        try { index.edit().putString(key, new JSONObject().put("id", id).put("ext", ext).put("title", title).toString()).apply(); }
        catch (Exception ignored) {}
    }

    private File target(String key, String ext) { return new File(dir, key + "." + ext); }

    /** The finished file for a key, or null. */
    File file(String key) {
        JSONObject e = safeKey(key) ? entry(key) : null;
        if (e == null) return null;
        File f = target(key, e.optString("ext"));
        return f.isFile() && "done".equals(status(key, e).optString("status")) ? f : null;
    }

    synchronized String download(String key, String url, String title, String ext) {
        if (!safeKey(key) || !safeExt(ext) || !trusted(url)) return "This source is not allowed";
        JSONObject old = entry(key);
        if (old != null) {
            if (!"failed".equals(status(key, old).optString("status"))) return "duplicate";
            remove(key);
        }
        try {
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url))
                    .setTitle(title)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalFilesDir(context, null, "books/" + key + "." + ext);
            target(key, ext).delete();
            put(key, manager.enqueue(r), ext, title);
            return "ok";
        } catch (Exception e) {
            return "Could not start the download";
        }
    }

    /** Rejects error pages saved in place of a book. */
    private static boolean looksRight(File f, String ext) {
        try (InputStream in = new FileInputStream(f)) {
            byte[] head = new byte[5];
            int n = in.read(head);
            if (n <= 0) return false;
            String s = new String(head, 0, n, "ISO-8859-1");
            if ("epub".equals(ext)) return s.startsWith("PK");
            if ("pdf".equals(ext)) return s.startsWith("%PDF");
            return !s.startsWith("<!") && !s.startsWith("<htm");
        } catch (IOException e) {
            return false;
        }
    }

    private JSONObject status(String key, JSONObject e) {
        JSONObject o = new JSONObject();
        try {
            String ext = e.optString("ext");
            File f = target(key, ext);
            o.put("key", key).put("ext", ext).put("title", e.optString("title"));
            long id = e.optLong("id", -1);
            String status = "done", reason = "";
            long bytes = f.length(), total = f.length();
            if (id >= 0) {
                try (Cursor c = manager.query(new DownloadManager.Query().setFilterById(id))) {
                    if (c != null && c.moveToFirst()) {
                        int s = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                        int why = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                        bytes = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                        total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                        if (s == DownloadManager.STATUS_RUNNING) status = "running";
                        else if (s == DownloadManager.STATUS_PENDING) status = "pending";
                        else if (s == DownloadManager.STATUS_PAUSED) {
                            status = "paused";
                            reason = why == DownloadManager.PAUSED_QUEUED_FOR_WIFI ? "Waiting for Wi-Fi" : "Waiting for the network";
                        } else if (s == DownloadManager.STATUS_FAILED) {
                            status = "failed";
                            reason = why == DownloadManager.ERROR_INSUFFICIENT_SPACE ? "Not enough storage" : "Download failed (" + why + ")";
                        }
                    } else if (!f.isFile()) {
                        status = "failed";
                        reason = "Download was removed";
                    }
                }
            }
            if ("done".equals(status) && !looksRight(f, ext)) {
                status = "failed";
                reason = f.isFile() ? "The server did not send a valid book" : "File is missing";
            }
            o.put("status", status).put("reason", reason).put("bytes", bytes).put("total", total);
        } catch (Exception ignored) {}
        return o;
    }

    String list() {
        JSONArray a = new JSONArray();
        for (Map.Entry<String, ?> kv : index.getAll().entrySet()) {
            JSONObject e = entry(kv.getKey());
            if (e != null) a.put(status(kv.getKey(), e));
        }
        return a.toString();
    }

    /** Cancels a transfer or deletes the copy. Library metadata lives elsewhere and stays. */
    synchronized void remove(String key) {
        JSONObject e = safeKey(key) ? entry(key) : null;
        if (e == null) return;
        long id = e.optLong("id", -1);
        if (id >= 0) manager.remove(id);
        target(key, e.optString("ext")).delete();
        index.edit().remove(key).apply();
    }

    void importFile(String key, String name, String ext, InputStream in) throws IOException {
        if (!safeExt(ext)) throw new IOException("Only EPUB, PDF and TXT can be imported");
        File f = target(key, ext);
        try (OutputStream out = new FileOutputStream(f)) { copy(in, out, 500_000_000L); }
        catch (IOException e) { f.delete(); throw e; }
        if (!looksRight(f, ext)) { f.delete(); throw new IOException("That file is not a valid " + ext.toUpperCase()); }
        put(key, -1, ext, name);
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

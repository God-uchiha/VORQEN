package app.folio.reader;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.function.Predicate;

/** One resumable HTTP download into a ".part" file. Plain Java so it can be tested off-device. */
final class Transfer {
    interface Progress {
        boolean cancelled();
        void update(long bytes, long total);
    }

    /** A failure that retrying will not fix. */
    static final class Fatal extends IOException {
        Fatal(String message) { super(message); }
    }

    /** Returns false if cancelled, leaving the partial file for a later resume. */
    static boolean fetch(String address, File part, Predicate<String> trusted, Progress progress) throws IOException {
        for (int hop = 0; hop < 8; hop++) {
            if (!trusted.test(address)) throw new Fatal("This source is not allowed");
            long have = part.length();
            HttpURLConnection c = (HttpURLConnection) new URL(address).openConnection();
            try {
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(20000);
                c.setReadTimeout(30000);
                c.setRequestProperty("User-Agent", "VORQEN/1.2 (book reader)");
                c.setRequestProperty("Accept-Encoding", "identity");
                if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
                int code = c.getResponseCode();
                if (code >= 300 && code < 400) {
                    String next = c.getHeaderField("Location");
                    if (next == null) throw new IOException("Bad redirect");
                    address = new URL(new URL(address), next).toString();
                    continue;
                }
                if (code == 416) { // the partial file no longer matches the server
                    if (!part.delete()) throw new IOException("Could not restart");
                    continue;
                }
                if (code >= 400 && code < 500 && code != 408 && code != 429) throw new Fatal("The server refused (" + code + ")");
                if (code != 200 && code != 206) throw new IOException("Server error " + code);
                boolean append = code == 206;
                if (!append) have = 0; // server ignored the range: start again
                long length = c.getContentLengthLong();
                long total = length < 0 ? -1 : have + length;
                long done = have;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part, append)) {
                    byte[] buf = new byte[32768];
                    for (int n; (n = in.read(buf)) > 0; ) {
                        if (progress.cancelled()) return false;
                        out.write(buf, 0, n);
                        done += n;
                        if (done > 600_000_000L) throw new Fatal("File is too large");
                        progress.update(done, total);
                    }
                }
                if (total >= 0 && done != total) throw new IOException("Connection dropped");
                return true;
            } finally {
                c.disconnect();
            }
        }
        throw new IOException("Too many redirects");
    }

    static String digest(File f, String algorithm) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            MessageDigest d = MessageDigest.getInstance(algorithm);
            byte[] buf = new byte[65536];
            for (int n; (n = in.read(buf)) > 0; ) d.update(buf, 0, n);
            StringBuilder s = new StringBuilder();
            for (byte b : d.digest()) s.append(String.format("%02x", b));
            return s.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
    }
}

package app.folio.reader;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;

/** Standard Ebooks covers come from GitHub as plain text, so they are fetched here and handed on as pictures. Kept once seen. */
final class SourceCover {
    static File get(File cache, String repo) throws IOException {
        if (!repo.matches("[a-z0-9-]+(_[a-z0-9-]+)+")) throw new IOException("Not allowed");
        File folder = new File(cache, "secover"), done = new File(folder, repo + ".svg");
        if (done.isFile()) return done;
        folder.mkdirs();
        HttpURLConnection c = (HttpURLConnection) new URL("https://raw.githubusercontent.com/standardebooks/" + repo + "/HEAD/src/epub/images/cover.svg").openConnection();
        File part = File.createTempFile("cover", ".part", folder);
        try {
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            if (c.getResponseCode() != 200) throw new IOException("No cover");
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[32768];
                long size = 0;
                for (int n; (n = in.read(buf)) > 0; ) {
                    if ((size += n) > 8_000_000L) throw new IOException("Too large");
                    out.write(buf, 0, n);
                }
            }
            if (!part.renameTo(done)) throw new IOException("Could not save");
            return done;
        } finally {
            part.delete();
            c.disconnect();
        }
    }
}

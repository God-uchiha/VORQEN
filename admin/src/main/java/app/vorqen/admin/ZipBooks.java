package app.vorqen.admin;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** Reads the EPUB and PDF books inside a ZIP, a group at a time. */
final class ZipBooks {
    interface Taker { void take(String name, String ext, InputStream data) throws Exception; }

    /** What one pass did: books taken, books that could not be read, and whether more are left. */
    static final class Result { int taken, failed; boolean more; }

    /**
     * Hands over up to `limit` books not listed in `done`, and adds them to it. Nothing from the ZIP is used as a path.
     */
    static Result read(InputStream source, Set<String> done, int limit, Taker taker) throws IOException {
        Result result = new Result();
        try (ZipInputStream zip = new ZipInputStream(source)) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                String name = e.getName().substring(e.getName().lastIndexOf('/') + 1), lower = name.toLowerCase(Locale.ROOT);
                if (e.isDirectory() || name.startsWith(".") || lower.endsWith(".kepub.epub") || lower.endsWith("_advanced.epub")) continue;
                String ext = lower.endsWith(".epub") ? "epub" : lower.endsWith(".pdf") ? "pdf" : null;
                if (ext == null || done.contains(e.getName())) continue;
                if (result.taken >= limit) { result.more = true; break; }
                // The taker may close what it is given; the ZIP itself must stay open.
                InputStream data = new FilterInputStream(zip) { @Override public void close() {} };
                try { taker.take(name, ext, data); result.taken++; done.add(e.getName()); }
                catch (Exception bad) { result.failed++; }
            }
        }
        return result;
    }
}

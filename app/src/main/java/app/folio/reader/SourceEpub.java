package app.folio.reader;

import java.io.*;
import java.util.zip.*;

/** Standard Ebooks keeps each book's source on GitHub. The src folder of that download, zipped, is the EPUB. */
final class SourceEpub {
    static void pack(File download, OutputStream out) throws IOException {
        try (ZipFile zip = new ZipFile(download); ZipOutputStream epub = new ZipOutputStream(out)) {
            java.util.List<String> names = new java.util.ArrayList<>();
            String root = null;
            for (java.util.Enumeration<? extends ZipEntry> all = zip.entries(); all.hasMoreElements(); ) {
                ZipEntry e = all.nextElement();
                if (e.isDirectory()) continue;
                int at = e.getName().indexOf("/src/");
                if (at < 0 || e.getName().indexOf('/') != at) continue;
                root = e.getName().substring(0, at + 5);
                names.add(e.getName().substring(at + 5));
            }
            if (!names.contains("META-INF/container.xml")) throw new IOException("This book is not finished yet");
            java.util.Collections.sort(names);
            // The type comes first and unpacked, as the EPUB format asks.
            byte[] type = "application/epub+zip".getBytes("US-ASCII");
            CRC32 crc = new CRC32();
            crc.update(type);
            ZipEntry first = entry("mimetype");
            first.setMethod(ZipEntry.STORED);
            first.setSize(type.length);
            first.setCompressedSize(type.length);
            first.setCrc(crc.getValue());
            epub.putNextEntry(first);
            epub.write(type);
            byte[] buf = new byte[65536];
            for (String name : names) {
                if (name.equals("mimetype")) continue;
                epub.putNextEntry(entry(name));
                try (InputStream in = zip.getInputStream(zip.getEntry(root + name))) {
                    for (int n; (n = in.read(buf)) > 0; ) epub.write(buf, 0, n);
                }
            }
        }
    }
    /** The same date every time, so the same book is recognised when it is added again. */
    private static ZipEntry entry(String name) {
        ZipEntry e = new ZipEntry(name);
        e.setTime(946728000000L);
        return e;
    }
}

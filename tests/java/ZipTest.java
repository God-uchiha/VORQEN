package app.vorqen.admin;

import java.io.*;
import java.util.*;
import java.util.zip.*;

public class ZipTest {
    public static void main(String[] args) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(bytes)) {
            for (String name : new String[]{"a/one.epub", "two.pdf", "a/one.kepub.epub", "notes.txt", "../three.epub"}) {
                z.putNextEntry(new ZipEntry(name));
                z.write(name.getBytes("UTF-8"));
            }
        }
        Set<String> done = new HashSet<>();
        List<String> got = new ArrayList<>();
        ZipBooks.Taker taker = (name, ext, data) -> { try (InputStream in = data) { in.read(); } got.add(name); };
        ZipBooks.Result first = ZipBooks.read(new ByteArrayInputStream(bytes.toByteArray()), done, 2, taker);
        ZipBooks.Result second = ZipBooks.read(new ByteArrayInputStream(bytes.toByteArray()), done, 2, taker);
        if (first.taken != 2 || !first.more || second.taken != 1 || second.more || !got.equals(Arrays.asList("one.epub", "two.pdf", "three.epub")))
            throw new AssertionError(got + " " + first.taken + " " + second.taken);
        System.out.println("PASS ZIP books are read in groups");
    }
}

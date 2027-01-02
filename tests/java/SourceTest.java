package app.vorqen.admin;

import java.io.*;
import java.util.zip.*;

public class SourceTest {
    public static void main(String[] args) throws Exception {
        File in = new File(args[0]), out = new File(args[1]);
        try (OutputStream o = new FileOutputStream(out)) { SourceEpub.pack(in, o); }
        try (ZipFile z = new ZipFile(out)) {
            ZipEntry first = z.entries().nextElement();
            if (!first.getName().equals("mimetype") || first.getMethod() != ZipEntry.STORED || z.getEntry("META-INF/container.xml") == null
                    || z.getEntry("epub/content.opf") == null || z.getEntry("LICENSE.md") != null) throw new AssertionError("wrong layout");
        }
        System.out.println("PASS source download becomes an EPUB");
    }
}

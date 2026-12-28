package app.folio.reader;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.util.Arrays;

public class TransferTest {
    static void check(String name, boolean ok) {
        System.out.println((ok ? "PASS " : "FAIL ") + name);
        if (!ok) System.exit(1);
    }

    public static void main(String[] args) throws Exception {
        byte[] data = new byte[200_000];
        new java.util.Random(1).nextBytes(data);
        final int[] calls = {0};
        HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        s.createContext("/book", x -> {
            String range = x.getRequestHeaders().getFirst("Range");
            int from = range == null ? 0 : Integer.parseInt(range.replaceAll("\\D", ""));
            x.sendResponseHeaders(range == null ? 200 : 206, data.length - from);
            boolean drop = calls[0]++ == 0;
            try (OutputStream o = x.getResponseBody()) {
                o.write(data, from, drop ? 80_000 : data.length - from);
            } catch (IOException expected) { }
            x.close();
        });
        s.createContext("/moved", x -> {
            x.getResponseHeaders().add("Location", "/book");
            x.sendResponseHeaders(302, -1);
            x.close();
        });
        s.createContext("/gone", x -> { x.sendResponseHeaders(404, -1); x.close(); });
        s.start();
        String base = "http://127.0.0.1:" + s.getAddress().getPort();
        File part = File.createTempFile("book", ".part");
        part.delete();
        Transfer.Progress quiet = new Transfer.Progress() {
            public boolean cancelled() { return false; }
            public void update(long b, long t) { }
        };
        boolean dropped = false;
        try { Transfer.fetch(base + "/moved", part, u -> true, quiet); }
        catch (IOException e) { dropped = true; }
        check("dropped connection is detected", dropped && part.length() > 0 && part.length() < data.length);
        check("download resumes and completes", Transfer.fetch(base + "/moved", part, u -> true, quiet)
                && Arrays.equals(Files.readAllBytes(part.toPath()), data));
        boolean fatal = false;
        try { Transfer.fetch(base + "/gone", new File(part + "2"), u -> true, quiet); }
        catch (Transfer.Fatal e) { fatal = true; }
        check("404 is not retried", fatal);
        boolean refused = false;
        try { Transfer.fetch(base + "/moved", new File(part + "3"), u -> u.endsWith("/moved"), quiet); }
        catch (Transfer.Fatal e) { refused = true; }
        check("redirect to an untrusted address is refused", refused);
        s.stop(0);
        part.delete();
    }
}

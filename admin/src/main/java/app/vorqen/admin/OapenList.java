package app.vorqen.admin;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.util.ArrayList;
import java.util.List;

/** Cuts OAPEN's very large export down to the few columns the admin shows, one row at a time. */
final class OapenList {
    static final String HEADER = "url,title,authors,language,year,subjects,license,cover";

    static int reduce(Reader in, Writer out) throws IOException {
        List<String> head = row(in);
        if (head == null) throw new IOException("The book list is empty");
        if (!head.isEmpty()) head.set(0, head.get(0).replace("\uFEFF", ""));
        out.write(HEADER + "\n");
        int kept = 0;
        for (List<String> r; (r = row(in)) != null; ) {
            String url = "", cover = "";
            for (String u : all(head, r, "BITSTREAM Download URL").split("\\|\\|")) {
                if (!u.startsWith("https://library.oapen.org/bitstream/")) continue;
                String low = u.toLowerCase();
                if (url.isEmpty() && low.endsWith(".pdf")) url = u;
                // The picture of the first page is preferred; a separate cover image will do.
                if (low.endsWith(".pdf.jpg") || (cover.isEmpty() && low.endsWith(".jpg"))) cover = u;
            }
            String license = first(all(head, r, "BITSTREAM License")), title = first(all(head, r, "dc.title"));
            String type = all(head, r, "dc.type").toLowerCase();
            if (url.isEmpty() || title.isEmpty() || !license.contains("creativecommons.org") || type.contains("chapter")) continue;
            String authors = all(head, r, "dc.contributor.author");
            if (authors.isEmpty()) authors = all(head, r, "dc.contributor.editor");
            String[] cells = {url, title, authors, first(all(head, r, "dc.language")), first(all(head, r, "dc.date.issued")),
                    all(head, r, "dc.subject.other"), license, cover};
            for (int i = 0; i < cells.length; i++) out.write((i > 0 ? "," : "") + "\"" + cells[i].replace("\"", "\"\"") + "\"");
            out.write("\n");
            kept++;
        }
        return kept;
    }

    private static String first(String v) {
        int at = v.indexOf("||");
        return at < 0 ? v : v.substring(0, at);
    }

    /** DSpace splits one field over columns such as dc.title, dc.title[] and dc.title[en_US]. */
    private static String all(List<String> head, List<String> row, String name) {
        StringBuilder found = new StringBuilder();
        for (int i = 0; i < head.size() && i < row.size(); i++) {
            String h = head.get(i);
            boolean match = h.equals(name) || h.startsWith(name + "[") || h.startsWith(name + "_");
            if (match && !row.get(i).isEmpty()) found.append(found.length() > 0 ? "||" : "").append(row.get(i));
        }
        return found.toString();
    }

    /** One CSV record; quoted cells may hold commas, quotes and line breaks. */
    private static List<String> row(Reader in) throws IOException {
        int c = in.read();
        if (c < 0) return null;
        List<String> cells = new ArrayList<>();
        StringBuilder cell = new StringBuilder();
        boolean quoted = false;
        for (; c >= 0; c = in.read()) {
            if (quoted) {
                if (c != '"') { cell.append((char) c); continue; }
                in.mark(1);
                if (in.read() == '"') cell.append('"');
                else { in.reset(); quoted = false; }
            } else if (c == '"') quoted = true;
            else if (c == ',') { cells.add(cell.toString()); cell.setLength(0); }
            else if (c == '\n') break;
            else if (c != '\r') cell.append((char) c);
        }
        cells.add(cell.toString());
        return cells;
    }
}

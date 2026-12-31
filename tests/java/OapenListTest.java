package app.vorqen.admin;

import java.io.BufferedReader;
import java.io.StringReader;
import java.io.StringWriter;

public class OapenListTest {
    public static void main(String[] args) throws Exception {
        String pdf = "https://library.oapen.org/bitstream/20.500.12657/1/1/a.pdf", cc = "https://creativecommons.org/licenses/by/4.0/";
        String csv = "\uFEFFid,BITSTREAM Download URL,BITSTREAM License,dc.title[],dc.contributor.author,dc.language,dc.type\n"
                + "1," + pdf + "||" + pdf + ".jpg," + cc + ",\"Water, \"\"Fire\"\"\nand air\",\"Vale, Mara||Ink, Ann\",English,book\n"
                + "2," + pdf + ",,No licence,X,English,book\n"
                + "3," + pdf + "," + cc + ",A chapter,X,English,chapter\n";
        StringWriter out = new StringWriter();
        int n = OapenList.reduce(new BufferedReader(new StringReader(csv)), out);
        if (n != 1 || !out.toString().contains("\"Water, \"\"Fire\"\"\nand air\",\"Vale, Mara||Ink, Ann\",\"English\"") || !out.toString().contains("a.pdf.jpg\"")) throw new AssertionError(out.toString());
        System.out.println("PASS OapenList");
    }
}

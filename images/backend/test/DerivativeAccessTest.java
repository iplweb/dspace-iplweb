/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 *
 * Unit tests of the access of derivatives (overlay/.../pl/iplweb/dspace/mediafilter)
 * and of their wiring in dspace.cfg. Run in the image build on the installed
 * DSpace, with the JDK's single-file launcher (no test framework):
 *
 *   java -cp '/dspace/lib/*' DerivativeAccessTest.java /dspace/config/dspace.cfg
 *
 * A failed check stops the build. The behaviour against a database (hiding a
 * file, search) is tested on a running stack: docs/configuration.md#text-of-files-that-are-not-public.
 */

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

import org.dspace.app.mediafilter.TikaTextExtractionFilter;
import pl.iplweb.dspace.mediafilter.AnonymousAccess;
import pl.iplweb.dspace.mediafilter.PublicOnlyTextExtractionFilter;

public class DerivativeAccessTest {

    private static int checks;

    public static void main(String[] args) throws Exception {
        derivatives();
        policies();
        filter();
        dspaceCfg(Path.of(args[0]));
        System.out.println("DerivativeAccessTest: " + checks + " checks passed");
    }

    static void check(boolean ok, String what) {
        checks++;
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    static boolean isDerivative(String name, String source, String derivedName) throws Exception {
        var m = Class.forName("pl.iplweb.dspace.mediafilter.DerivativeAccessSync")
            .getDeclaredMethod("isDerivative", String.class, String.class, String.class);
        m.setAccessible(true);
        return (boolean) m.invoke(null, name, source, derivedName);
    }

    static String policyKey(String group, String eperson, LocalDate start, LocalDate end) throws Exception {
        var m = Class.forName("pl.iplweb.dspace.mediafilter.DerivativeAccessSync")
            .getDeclaredMethod("policyKey", String.class, String.class, LocalDate.class, LocalDate.class);
        m.setAccessible(true);
        return (String) m.invoke(null, group, eperson, start, end);
    }

    static void derivatives() throws Exception {
        String generated = "Written by FormatFilter org.dspace.app.mediafilter.ImageMagickPdfThumbnailFilter"
            + " on 2026-12-16T10:00:00Z (GMT).";
        check(isDerivative("art.pdf.jpg", generated, "art.pdf.jpg"), "generated thumbnail is a derivative");
        check(isDerivative(" art.pdf.txt ", "Written by FormatFilter x", "art.pdf.txt"),
            "names compared trimmed, as filter-media does");
        check(!isDerivative("okladka.jpg", "okladka.jpg", "art.pdf.jpg"), "cover uploaded by hand: other name");
        check(!isDerivative("art.pdf.jpg", "art.pdf.jpg", "art.pdf.jpg"),
            "file of the same name uploaded by hand (dc.source = its file name) is not a derivative");
        check(!isDerivative("art.pdf.jpg", null, "art.pdf.jpg"), "no dc.source: not a derivative");
        check(!isDerivative("art.pdf.jpg", generated, "other.pdf.jpg"), "derivative of another file");
        check(!isDerivative(null, generated, "art.pdf.jpg"), "no name");
    }

    static void policies() throws Exception {
        LocalDate d = LocalDate.of(2027, 1, 1);
        check(policyKey("Anonymous", null, null, null).equals("group Anonymous"), "plain anonymous read");
        check(!policyKey("Anonymous", null, d, null).equals(policyKey("Anonymous", null, null, null)),
            "embargo (start date) makes a different policy");
        check(!policyKey("Anonymous", null, null, d).equals(policyKey("Anonymous", null, d, null)),
            "start and end dates are told apart");
        Set<String> a = new TreeSet<>(List.of(policyKey("Administrator", null, null, null),
            policyKey("Anonymous", null, null, null)));
        Set<String> b = new TreeSet<>(List.of(policyKey("Anonymous", null, null, null),
            policyKey("Administrator", null, null, null)));
        check(a.equals(b), "order of policies does not matter");
    }

    static void filter() {
        PublicOnlyTextExtractionFilter f = new PublicOnlyTextExtractionFilter();
        TikaTextExtractionFilter upstream = new TikaTextExtractionFilter();
        check(f instanceof TikaTextExtractionFilter, "subclass of the upstream extractor");
        check(f.getBundleName().equals("TEXT"), "writes to TEXT");
        check(f.getFilteredName("a.docx").equals(upstream.getFilteredName("a.docx")), "same output names");
        check(f.getDescription().equals(upstream.getDescription()), "same description");
        check(AnonymousAccess.PUBLIC_ONLY_KEY.equals("iplweb.text-extraction.public-only"), "setting key");
    }

    static void dspaceCfg(Path cfg) throws Exception {
        List<String> lines = Files.readAllLines(cfg);
        check(lines.contains("plugin.named.org.dspace.app.mediafilter.FormatFilter = "
            + "pl.iplweb.dspace.mediafilter.PublicOnlyTextExtractionFilter = Text Extractor"),
            "dspace.cfg: Text Extractor is the public-only filter");
        check(lines.contains("filter.pl.iplweb.dspace.mediafilter.PublicOnlyTextExtractionFilter.inputFormats = Adobe PDF"),
            "dspace.cfg: input formats under the new class name (PDF)");
        check(lines.contains("filter.pl.iplweb.dspace.mediafilter.PublicOnlyTextExtractionFilter.inputFormats = "
            + "Microsoft Word XML"), "dspace.cfg: input formats under the new class name (DOCX)");
        check(lines.stream().noneMatch(l -> !l.startsWith("#") && l.contains("org.dspace.app.mediafilter.TikaTextExtractionFilter")),
            "dspace.cfg: no setting left on the upstream class");
    }
}

/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 *
 * Tests of the DBN descriptors' search (overlay .../pl/iplweb/dspace/authority/DbnIndex.java):
 * the order of the matches on a small list, then the built-in file. Run by the
 * image build (Dockerfile) with the JDK single-file launcher:
 *
 *   java -cp '/dspace/lib/*' DbnIndexTest.java /dspace/config/dbn/dbn.tsv
 */
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Collectors;

import pl.iplweb.dspace.authority.DbnIndex;

public class DbnIndexTest {

    static int failures = 0;

    static void check(boolean ok, String what) {
        if (!ok) {
            failures++;
            System.err.println("FAIL: " + what);
        }
    }

    static List<String> headings(DbnIndex index, String query, int limit) {
        return index.search(query, 0, limit).entries.stream().map(e -> e.heading).collect(Collectors.toList());
    }

    public static void main(String[] args) throws Exception {
        Path small = Files.createTempFile("dbn", ".tsv");
        Files.writeString(small, String.join("\n",
            "# comment",
            "a1\tAhrens-Fox (samochód pożarniczy)\tInżynieria i technika",
            "a2\tPożarnictwo\tBezpieczeństwo i wojskowość\tStraż ogniowa",
            "a3\tPożary\tBezpieczeństwo i wojskowość",
            "a4\tCeremoniał pożarniczy\tBezpieczeństwo i wojskowość",
            "a5\tOchrona przeciwpożarowa\tBezpieczeństwo i wojskowość\tBezpieczeństwo pożarowe\tOchrona ppoż.",
            "a6\tPożar\tBezpieczeństwo i wojskowość",
            "a7\tŁódź (woj. łódzkie)\t",
            "a8\tAbsorpcja\tChemia\tAbsorbcja",
            "a9\tZarządzanie kryzysowe\tPolityka",
            "a10\tKryzys\tPolityka",
            ""), StandardCharsets.UTF_8);
        DbnIndex index = DbnIndex.load(small);
        Files.delete(small);
        check(index.size() == 10, "10 descriptors, comment skipped: " + index.size());

        // equal, starts with, a word starts with, contains
        check(headings(index, "pożar", 0).equals(List.of("Pożar", "Pożary", "Pożarnictwo",
                "Ceremoniał pożarniczy", "Ahrens-Fox (samochód pożarniczy)", "Ochrona przeciwpożarowa")),
            "pożar: " + headings(index, "pożar", 0));
        // case and diacritics folded, ł as l
        check(headings(index, "POZAR", 1).equals(List.of("Pożar")), "POZAR: " + headings(index, "POZAR", 1));
        check(headings(index, "lodz", 0).equals(List.of("Łódź (woj. łódzkie)")), "lodz");
        // every word, in any order, before a match of one word only
        check(headings(index, "kryzysowe zarządzanie", 0).equals(List.of("Zarządzanie kryzysowe")),
            "words in any order: " + headings(index, "kryzysowe zarządzanie", 0));
        check(headings(index, "kryzys", 0).equals(List.of("Kryzys", "Zarządzanie kryzysowe")),
            "kryzys: " + headings(index, "kryzys", 0));
        // other forms of a heading find it, after the headings themselves
        check(headings(index, "absorbcja", 0).equals(List.of("Absorpcja")), "variant");
        check(headings(index, "straż", 0).equals(List.of("Pożarnictwo")), "variant straż");
        check(headings(index, "bezpieczeństwo pożarowe", 0).equals(List.of("Ochrona przeciwpożarowa")),
            "variant of two words");
        // pages
        DbnIndex.Page page = index.search("pożar", 2, 2);
        check(page.total == 6 && page.entries.size() == 2 && page.entries.get(0).heading.equals("Pożarnictwo"),
            "page 2 of pożar");
        check(index.search("", 0, 10).total == 0 && index.search("  ", 0, 10).total == 0, "empty query");
        check(index.search("xyz", 0, 10).total == 0, "no match");
        // lookups
        check(index.byId("a5").heading.equals("Ochrona przeciwpożarowa"), "byId");
        check(index.byHeading("Pożary").id.equals("a3") && index.byHeading("pożary") == null, "byHeading exact");
        check(index.byId("a5").note().equals("Bezpieczeństwo i wojskowość; Bezpieczeństwo pożarowe, Ochrona ppoż."),
            "note: " + index.byId("a5").note());
        check(index.byId("a7").note().isEmpty(), "empty note");

        // a bad line stops the load with its number
        Path bad = Files.createTempFile("dbn", ".tsv");
        Files.writeString(bad, "a1\tOnly two fields\n", StandardCharsets.UTF_8);
        try {
            DbnIndex.load(bad);
            check(false, "a line without a domain column is refused");
        } catch (java.io.IOException e) {
            check(e.getMessage().contains(":1:"), "message names the line: " + e.getMessage());
        }
        Files.delete(bad);

        // the built-in file
        if (args.length > 0) {
            long t = System.nanoTime();
            DbnIndex built = DbnIndex.load(Path.of(args[0]));
            long loadMs = (System.nanoTime() - t) / 1_000_000;
            check(built.size() > 90_000, "built-in: " + built.size() + " descriptors");
            for (String h : List.of("Ochrona przeciwpożarowa", "Pożarnictwo", "Ratownictwo", "Zarządzanie kryzysowe")) {
                check(built.byHeading(h) != null, "built-in has " + h);
            }
            check(headings(built, "pożarnictwo", 1).equals(List.of("Pożarnictwo")), "built-in: pożarnictwo first");
            check(headings(built, "ochrona przeciwpożarowa", 1).equals(List.of("Ochrona przeciwpożarowa")),
                "built-in: ochrona przeciwpożarowa first");
            built.search("a", 0, 20);  // warm up
            t = System.nanoTime();
            for (String q : List.of("pożar", "straż", "a", "zarządzanie kryzysowe", "bezpieczeństwo")) {
                built.search(q, 0, 20);
            }
            long searchMs = (System.nanoTime() - t) / 1_000_000 / 5;
            System.out.println("DbnIndexTest: built-in " + built.size() + " descriptors, loaded in " + loadMs
                + " ms, a search in about " + searchMs + " ms");
            check(searchMs < 500, "a search takes under 0.5 s: " + searchMs + " ms");
        }

        if (failures > 0) {
            System.err.println("DbnIndexTest: " + failures + " failure(s)");
            System.exit(1);
        }
        System.out.println("DbnIndexTest: OK");
    }
}

/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.authority;

import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.Collator;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * The descriptors of the National Library of Poland (DBN) in memory, searched
 * best match first. No DSpace dependency (tested by test/DbnIndexTest.java).
 * <p>
 * File (made by scripts/dbn-vocabulary.py): UTF-8, one descriptor a line,
 * tab-separated: BN record number, heading, DBN domain, then any number of
 * other forms of the heading ("see" references); lines starting with # are
 * comments.
 * <p>
 * Search folds case and diacritics ("pozar" finds "Pożarnictwo"). A heading
 * matches when it, or one of its other forms, contains every word of the
 * query; the results come in this order: the heading equals the query, starts
 * with it, every word of the query starts a word of the heading, the heading
 * contains the query; then the same for the other forms. Within one rank the
 * shorter heading comes first, then the Polish alphabetical order.
 */
public final class DbnIndex {

    /** One descriptor. */
    public static final class Entry {
        public final String id;
        public final String heading;
        public final String domain;
        public final List<String> variants;
        final String folded;
        final String[] tokens;
        final String[] foldedVariants;
        final String[][] variantTokens;
        int order;  // position in the Polish alphabetical order of the headings

        Entry(String id, String heading, String domain, List<String> variants) {
            this.id = id;
            this.heading = heading;
            this.domain = domain;
            this.variants = Collections.unmodifiableList(variants);
            this.folded = fold(heading);
            this.tokens = NON_WORD.split(folded);
            this.foldedVariants = variants.stream().map(DbnIndex::fold).toArray(String[]::new);
            this.variantTokens = Arrays.stream(foldedVariants).map(NON_WORD::split).toArray(String[][]::new);
        }

        /** The heading's other forms, as a tooltip: "domain; other, forms". */
        public String note() {
            String others = String.join(", ", variants);
            if (domain.isEmpty()) {
                return others;
            }
            return others.isEmpty() ? domain : domain + "; " + others;
        }
    }

    /** A page of matches and how many there are in all. */
    public static final class Page {
        public final List<Entry> entries;
        public final int total;

        Page(List<Entry> entries, int total) {
            this.entries = entries;
            this.total = total;
        }
    }

    private static final Pattern MARKS = Pattern.compile("\\p{M}+");
    private static final Pattern NON_WORD = Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final int RANKS_PER_FORM = 4;
    private static final int NO_MATCH = Integer.MAX_VALUE;

    private final List<Entry> entries;
    private final Entry[] alphabetical;
    private final Map<String, Entry> byId = new HashMap<>();
    private final Map<String, Entry> byHeading = new HashMap<>();

    public DbnIndex(List<Entry> entries) {
        this.entries = List.copyOf(entries);
        Collator collator = Collator.getInstance(Locale.forLanguageTag("pl"));
        Map<Entry, java.text.CollationKey> keys = new java.util.IdentityHashMap<>();
        for (Entry e : this.entries) {
            keys.put(e, collator.getCollationKey(e.heading));
        }
        List<Entry> sorted = new ArrayList<>(this.entries);
        sorted.sort(Comparator.comparing(keys::get));
        for (int i = 0; i < sorted.size(); i++) {
            sorted.get(i).order = i;
        }
        this.alphabetical = sorted.toArray(new Entry[0]);
        for (Entry e : this.entries) {
            byId.putIfAbsent(e.id, e);
            byHeading.putIfAbsent(e.heading, e);
        }
    }

    /** Reads the file of scripts/dbn-vocabulary.py. */
    public static DbnIndex load(Path file) throws IOException {
        List<Entry> entries = new ArrayList<>();
        try (BufferedReader in = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            String line;
            int n = 0;
            while ((line = in.readLine()) != null) {
                n++;
                if (line.isEmpty() || line.startsWith("#")) {
                    continue;
                }
                String[] f = line.split("\t", -1);
                if (f.length < 3 || f[0].isEmpty() || f[1].isEmpty()) {
                    throw new IOException(file + ":" + n + ": expected id, heading and domain separated by tabs");
                }
                List<String> variants = new ArrayList<>();
                for (int i = 3; i < f.length; i++) {
                    if (!f[i].isEmpty()) {
                        variants.add(f[i]);
                    }
                }
                entries.add(new Entry(f[0], f[1], f[2], variants));
            }
        }
        return new DbnIndex(entries);
    }

    public int size() {
        return entries.size();
    }

    public Entry byId(String id) {
        return id == null ? null : byId.get(id);
    }

    public Entry byHeading(String heading) {
        return heading == null ? null : byHeading.get(heading.strip());
    }

    /** Matches of the query, best first: entries start .. start+limit-1 (limit 0: all). */
    public Page search(String query, int start, int limit) {
        String q = fold(query == null ? "" : query).strip();
        String[] words = Arrays.stream(NON_WORD.split(q)).filter(w -> !w.isEmpty()).toArray(String[]::new);
        if (words.length == 0) {
            return new Page(List.of(), 0);
        }
        // one long a match, sorted as a number: rank, length of the heading, alphabetical position
        long[] found = new long[64];
        int n = 0;
        for (Entry e : entries) {
            int rank = rank(e.folded, e.tokens, q, words);
            for (int v = 0; rank == NO_MATCH && v < e.foldedVariants.length; v++) {
                int r = rank(e.foldedVariants[v], e.variantTokens[v], q, words);
                if (r != NO_MATCH) {
                    rank = RANKS_PER_FORM + r;
                }
            }
            if (rank != NO_MATCH) {
                if (n == found.length) {
                    found = Arrays.copyOf(found, n * 2);
                }
                found[n++] = ((long) rank << 56) | ((long) Math.min(e.heading.length(), 0xFFFF) << 40) | e.order;
            }
        }
        Arrays.sort(found, 0, n);
        int from = Math.max(0, Math.min(start, n));
        int to = limit > 0 ? Math.min(n, from + limit) : n;
        List<Entry> page = new ArrayList<>(to - from);
        for (int i = from; i < to; i++) {
            page.add(alphabetical[(int) (found[i] & 0xFFFFFFFFFFL)]);
        }
        return new Page(page, n);
    }

    /** 0 equal, 1 starts with the query, 2 every word starts a word, 3 contains every word; else NO_MATCH. */
    static int rank(String text, String[] tokens, String q, String[] words) {
        if (text.equals(q)) {
            return 0;
        }
        if (text.startsWith(q)) {
            return 1;
        }
        for (String w : words) {
            if (!text.contains(w)) {
                return NO_MATCH;
            }
        }
        for (String w : words) {
            boolean starts = false;
            for (String t : tokens) {
                if (t.startsWith(w)) {
                    starts = true;
                    break;
                }
            }
            if (!starts) {
                return 3;
            }
        }
        return 2;
    }

    /** Lower case without diacritics (ł as l), for comparison only. */
    static String fold(String s) {
        String lower = s.toLowerCase(Locale.ROOT).replace('ł', 'l');
        return MARKS.matcher(Normalizer.normalize(lower, Normalizer.Form.NFD)).replaceAll("");
    }
}

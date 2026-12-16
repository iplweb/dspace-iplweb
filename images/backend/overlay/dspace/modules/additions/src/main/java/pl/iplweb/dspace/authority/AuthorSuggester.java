/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.authority;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.LongSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

/**
 * Author suggestions for the submission form: people of the institution from
 * the BPP bibliography, then people from the ORCID registry.
 * <p>
 * BPP: {@code GET <bpp>/api/v1/autor/?nazwisko=<first letters>&limit=500}
 * (BPP's public API; hidden authors are left out by BPP when the request
 * filters), fetched once per three first letters of the surname and kept for
 * a few minutes, so typing a name costs one request (BPP limits anonymous
 * searches to 60 a minute per address, and every user of the repository comes
 * from the same address). The names are then matched here: every word typed
 * must start a word of "surname first names", case and diacritics ignored.
 * Only the institution's employees, i.e. authors whose current unit is one
 * that groups employees ({@code skupia_pracownikow} in
 * {@code GET <bpp>/api/v1/jednostka/}), unless {@code employeesOnly} is off,
 * in which case employees come first.
 * <p>
 * ORCID: {@code GET <public api>/expanded-search/?q=…} with a /read-public
 * token of the client credentials (ORCID's public API), only when the client
 * id and secret are set. A person already offered from BPP (the same iD) is
 * not repeated.
 * <p>
 * Authority keys: {@code bpp:<id>}, {@code bpp:<id>|orcid:<iD>} and
 * {@code orcid:<iD>}, the format the BPP export writes and the plain frontend
 * links. A source that fails (timeout, HTTP error, bad JSON) is logged and left
 * out of that answer, which is then not cached; the other source still answers.
 */
public class AuthorSuggester {

    private static final Logger log = LogManager.getLogger(AuthorSuggester.class);

    /** An ORCID iD, also as typed into the field. */
    static final Pattern ORCID = Pattern.compile("(\\d{4}-\\d{4}-\\d{4}-\\d{3}[\\dX])");
    private static final Pattern ID_AT_END = Pattern.compile("/(\\d+)/?$");
    private static final Pattern NOT_WORD = Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final Pattern MARKS = Pattern.compile("\\p{M}+");
    private static final int BPP_PAGE = 500;
    private static final String USER_AGENT = "dspace-iplweb author suggestions";

    /** One suggestion: the key, the name stored in the field and the label shown in the list. */
    public static final class Suggestion {
        public final String authority;
        public final String value;
        public final String label;
        public final Map<String, String> extras;

        Suggestion(String authority, String value, String label, Map<String, String> extras) {
            this.authority = authority;
            this.value = value;
            this.label = label;
            this.extras = Collections.unmodifiableMap(extras);
        }

        @Override
        public String toString() {
            return authority + " " + label;
        }
    }

    /** The settings; a blank bppUrl turns BPP off, a blank client id or secret turns ORCID off. */
    public static final class Settings {
        String bppUrl = "";
        boolean employeesOnly = true;
        String orcidClientId = "";
        String orcidClientSecret = "";
        String orcidTokenUrl = "https://orcid.org/oauth/token";
        String orcidApiUrl = "https://pub.orcid.org/v3.0";
        int orcidMax = 5;
        Duration timeout = Duration.ofSeconds(4);
        Duration cacheTime = Duration.ofMinutes(10);

        public Settings bppUrl(String v) {
            bppUrl = v == null ? "" : v.trim().replaceAll("/+$", "");
            return this;
        }

        public Settings employeesOnly(boolean v) {
            employeesOnly = v;
            return this;
        }

        public Settings orcid(String clientId, String clientSecret) {
            orcidClientId = clientId == null ? "" : clientId.trim();
            orcidClientSecret = clientSecret == null ? "" : clientSecret.trim();
            return this;
        }

        public Settings orcidUrls(String tokenUrl, String apiUrl) {
            orcidTokenUrl = tokenUrl;
            orcidApiUrl = apiUrl.replaceAll("/+$", "");
            return this;
        }

        public Settings orcidMax(int v) {
            orcidMax = Math.max(0, v);
            return this;
        }

        public Settings timeout(Duration v) {
            timeout = v;
            return this;
        }

        public Settings cacheTime(Duration v) {
            cacheTime = v;
            return this;
        }

        boolean bpp() {
            return !bppUrl.isEmpty();
        }

        boolean orcid() {
            return !orcidClientId.isEmpty() && !orcidClientSecret.isEmpty() && orcidMax > 0;
        }

        /** What the settings amount to, for the log (no secret). */
        public String describe() {
            return "BPP " + (bpp() ? bppUrl + (employeesOnly ? " (employees)" : " (all authors)") : "off")
                + ", ORCID " + (orcid() ? orcidApiUrl : "off");
        }
    }

    /** A BPP author. */
    private static final class Author {
        String id;
        String surname;
        String firstNames;
        String orcid;
        String unitId;
        List<String> words;
    }

    /** A small time-limited LRU cache. */
    private static final class Cache<V> {
        private final int max;
        private final LinkedHashMap<String, Map.Entry<Long, V>> map;

        Cache(int max) {
            this.max = max;
            this.map = new LinkedHashMap<>(16, 0.75f, true);
        }

        synchronized V get(String key, long now, long ttl) {
            Map.Entry<Long, V> e = map.get(key);
            if (e == null || now - e.getKey() > ttl) {
                map.remove(key);
                return null;
            }
            return e.getValue();
        }

        synchronized void put(String key, V value, long now) {
            map.put(key, Map.entry(now, value));
            while (map.size() > max) {
                map.remove(map.keySet().iterator().next());
            }
        }
    }

    private final Settings settings;
    private final HttpClient http;
    private final LongSupplier clock;
    private final ObjectMapper json = new ObjectMapper();
    private final Cache<List<Author>> bppAuthors = new Cache<>(300);
    private final Cache<List<Suggestion>> orcidAnswers = new Cache<>(300);
    private final Cache<Map<String, String>> bppUnits = new Cache<>(1);
    private final Cache<String> labels = new Cache<>(2000);
    private volatile String orcidToken;

    public AuthorSuggester(Settings settings) {
        this(settings, HttpClient.newBuilder().connectTimeout(settings.timeout)
            .followRedirects(HttpClient.Redirect.NORMAL).build(), System::currentTimeMillis);
    }

    AuthorSuggester(Settings settings, HttpClient http, LongSupplier clock) {
        this.settings = settings;
        this.http = http;
        this.clock = clock;
    }

    public Settings settings() {
        return settings;
    }

    /**
     * Suggestions for what was typed, BPP first, at most {@code limit} (0: no limit).
     */
    public List<Suggestion> suggest(String text, int limit) {
        String typed = text == null ? "" : text.strip();
        if (typed.length() < 2) {
            return List.of();
        }
        CompletableFuture<List<Suggestion>> fromOrcid = settings.orcid()
            ? CompletableFuture.supplyAsync(() -> orcid(typed))
            : CompletableFuture.completedFuture(List.of());
        List<Suggestion> result = new ArrayList<>(settings.bpp() ? bpp(typed) : List.of());
        Set<String> seen = new HashSet<>();
        for (Suggestion s : result) {
            seen.add(s.extras.getOrDefault("orcid", ""));
        }
        for (Suggestion s : waitFor(fromOrcid)) {
            if (!seen.contains(s.extras.get("orcid"))) {
                result.add(s);
            }
        }
        long now = clock.getAsLong();
        for (Suggestion s : result) {
            labels.put(s.authority, s.value, now);
        }
        return limit > 0 && result.size() > limit ? result.subList(0, limit) : result;
    }

    /** The name last suggested with this key, or "" (no request: labels are asked for while pages render). */
    public String label(String authority) {
        String v = labels.get(authority, clock.getAsLong(), Duration.ofDays(1).toMillis());
        return v == null ? "" : v;
    }

    private List<Suggestion> waitFor(CompletableFuture<List<Suggestion>> future) {
        try {
            return future.get(settings.timeout.toMillis() + 1000, TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            log.warn("Author suggestions: ORCID did not answer in time");
            future.cancel(true);
            return List.of();
        } catch (ExecutionException e) {
            log.warn("Author suggestions: ORCID failed", e.getCause());
            return List.of();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return List.of();
        }
    }

    // ---- BPP ------------------------------------------------------------

    private List<Suggestion> bpp(String typed) {
        List<String> words = words(typed);
        if (words.isEmpty()) {
            return List.of();
        }
        Map<String, String> units = units();
        if (units == null) {
            return List.of();
        }
        // BPP compares as typed (case ignored, diacritics not): ask with the letters typed
        List<String> raw = new ArrayList<>();
        for (String w : NOT_WORD.split(typed.toLowerCase(Locale.ROOT))) {
            if (!w.isEmpty()) {
                raw.add(w);
            }
        }
        List<Author> found = match(authorsFor(raw.get(0)), words);
        if (found.isEmpty() && raw.size() > 1) {
            // "Jan Kowalski": the surname is not the first word
            found = match(authorsFor(raw.get(raw.size() - 1)), words);
        }
        String first = words.get(0);
        List<Author> employees = new ArrayList<>();
        List<Author> others = new ArrayList<>();
        for (Author a : found) {
            (units.containsKey(a.unitId) ? employees : others).add(a);
        }
        Comparator<Author> order = Comparator
            .comparing((Author a) -> !fold(a.surname).startsWith(first))
            .thenComparing(a -> fold(a.surname))
            .thenComparing(a -> fold(a.firstNames));
        employees.sort(order);
        others.sort(order);
        List<Author> ranked = new ArrayList<>(employees);
        if (!settings.employeesOnly) {
            ranked.addAll(others);
        }
        List<Suggestion> out = new ArrayList<>();
        for (Author a : ranked) {
            String name = a.firstNames.isEmpty() ? a.surname : a.surname + ", " + a.firstNames;
            String unit = units.get(a.unitId);
            String key = "bpp:" + a.id + (a.orcid.isEmpty() ? "" : "|orcid:" + a.orcid);
            StringBuilder label = new StringBuilder(name);
            if (unit != null && !unit.isBlank()) {
                label.append(" — ").append(unit);
            }
            if (!a.orcid.isEmpty()) {
                label.append(" — ORCID ").append(a.orcid);
            }
            Map<String, String> extras = new LinkedHashMap<>();
            extras.put("source", "bpp");
            extras.put("bpp-id", a.id);
            if (!a.orcid.isEmpty()) {
                extras.put("orcid", a.orcid);
            }
            if (unit != null) {
                extras.put("unit", unit);
            }
            out.add(new Suggestion(key, name, label.toString(), extras));
        }
        return out;
    }

    private static List<Author> match(List<Author> authors, List<String> words) {
        List<Author> out = new ArrayList<>();
        for (Author a : authors) {
            if (words.stream().allMatch(w -> a.words.stream().anyMatch(aw -> aw.startsWith(w)))) {
                out.add(a);
            }
        }
        return out;
    }

    /** Authors whose surname contains the first (up to) three letters of the word, cached. */
    private List<Author> authorsFor(String word) {
        String prefix = word.codePointCount(0, word.length()) > 3
            ? word.substring(0, word.offsetByCodePoints(0, 3)) : word;
        long now = clock.getAsLong();
        List<Author> cached = bppAuthors.get(prefix, now, settings.cacheTime.toMillis());
        if (cached != null) {
            return cached;
        }
        String url = settings.bppUrl + "/api/v1/autor/?nazwisko=" + encode(prefix) + "&limit=" + BPP_PAGE;
        JsonNode body = getJson(url, null, "BPP");
        if (body == null) {
            return List.of();
        }
        List<Author> authors = new ArrayList<>();
        for (JsonNode r : body.path("results")) {
            Author a = new Author();
            a.id = r.path("id").asText("");
            a.surname = r.path("nazwisko").asText("").strip();
            a.firstNames = r.path("imiona").asText("").strip();
            a.orcid = orcidOf(r.path("orcid").asText(""));
            a.unitId = idOf(r.path("aktualna_jednostka").asText(""));
            if (a.id.isEmpty() || a.surname.isEmpty()) {
                continue;  // a hidden author's stub, or not an author
            }
            a.words = words(a.surname + " " + a.firstNames);
            authors.add(a);
        }
        bppAuthors.put(prefix, authors, now);
        return authors;
    }

    /** id → name of the units that group employees, cached; null when BPP cannot be read. */
    private Map<String, String> units() {
        long now = clock.getAsLong();
        Map<String, String> cached = bppUnits.get("", now, Duration.ofHours(1).toMillis());
        if (cached != null) {
            return cached;
        }
        Map<String, String> units = new HashMap<>();
        String url = settings.bppUrl + "/api/v1/jednostka/?limit=" + BPP_PAGE;
        for (int page = 0; url != null && page < 20; page++) {
            JsonNode body = getJson(url, null, "BPP");
            if (body == null) {
                return null;
            }
            for (JsonNode r : body.path("results")) {
                if (r.path("skupia_pracownikow").asBoolean(false)) {
                    units.put(r.path("id").asText(""), r.path("nazwa").asText(""));
                }
            }
            String next = body.path("next").asText("");
            url = next.isEmpty() || "null".equals(next) ? null : next;
        }
        bppUnits.put("", units, now);
        return units;
    }

    // ---- ORCID ----------------------------------------------------------

    private List<Suggestion> orcid(String typed) {
        String query = orcidQuery(typed);
        if (query == null) {
            return List.of();
        }
        long now = clock.getAsLong();
        List<Suggestion> cached = orcidAnswers.get(query, now, settings.cacheTime.toMillis());
        if (cached != null) {
            return cached;
        }
        String url = settings.orcidApiUrl + "/expanded-search/?q=" + encode(query) + "&rows=" + settings.orcidMax;
        String token = token();
        if (token == null) {
            return List.of();
        }
        JsonNode body = getJson(url, token, "ORCID");
        if (body == null && orcidToken == null) {
            // the token was refused (401): try once with a new one
            token = token();
            body = token == null ? null : getJson(url, token, "ORCID");
        }
        if (body == null) {
            return List.of();
        }
        List<Suggestion> out = new ArrayList<>();
        for (JsonNode r : body.path("expanded-result")) {
            String id = orcidOf(r.path("orcid-id").asText(""));
            String family = r.path("family-names").asText("").strip();
            String given = r.path("given-names").asText("").strip();
            if (id.isEmpty() || family.isEmpty() && given.isEmpty()) {
                continue;
            }
            String name = family.isEmpty() ? given : given.isEmpty() ? family : family + ", " + given;
            List<String> institutions = new ArrayList<>();
            for (JsonNode i : r.path("institution-name")) {
                if (!i.asText("").isBlank() && institutions.size() < 2) {
                    institutions.add(i.asText().strip());
                }
            }
            StringBuilder label = new StringBuilder(name);
            if (!institutions.isEmpty()) {
                label.append(" — ").append(String.join("; ", institutions));
            }
            label.append(" — ORCID ").append(id);
            Map<String, String> extras = new LinkedHashMap<>();
            extras.put("source", "orcid");
            extras.put("orcid", id);
            if (!institutions.isEmpty()) {
                extras.put("institution", String.join("; ", institutions));
            }
            out.add(new Suggestion("orcid:" + id, name, label.toString(), extras));
        }
        orcidAnswers.put(query, out, now);
        return out;
    }

    /** The expanded-search query: an iD as such, else every word as the start of a name. */
    static String orcidQuery(String typed) {
        Matcher m = ORCID.matcher(typed.toUpperCase(Locale.ROOT));
        if (m.find()) {
            return "orcid:" + m.group(1);
        }
        List<String> parts = new ArrayList<>();
        for (String w : NOT_WORD.split(typed.toLowerCase(Locale.ROOT))) {
            if (!w.isEmpty()) {
                parts.add("(family-name:" + w + "* OR given-names:" + w + "*)");
            }
        }
        // ORCID needs some letters to search well; one or two would list half the registry
        return parts.isEmpty() || typed.replaceAll("[^\\p{L}]", "").length() < 3 ? null : String.join(" AND ", parts);
    }

    private synchronized String token() {
        if (orcidToken != null) {
            return orcidToken;
        }
        String form = "client_id=" + encode(settings.orcidClientId) + "&client_secret="
            + encode(settings.orcidClientSecret) + "&grant_type=client_credentials&scope=" + encode("/read-public");
        HttpRequest request = HttpRequest.newBuilder(URI.create(settings.orcidTokenUrl))
            .timeout(settings.timeout)
            .header("Accept", "application/json")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .header("User-Agent", USER_AGENT)
            .POST(HttpRequest.BodyPublishers.ofString(form))
            .build();
        try {
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                log.warn("Author suggestions: ORCID token request answered HTTP {} (check the client id and secret)",
                    response.statusCode());
                return null;
            }
            String token = json.readTree(response.body()).path("access_token").asText("");
            orcidToken = token.isEmpty() ? null : token;
            return orcidToken;
        } catch (IOException e) {
            log.warn("Author suggestions: ORCID token request failed: {}", e.toString());
            return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
    }

    // ---- HTTP and text --------------------------------------------------

    /** GET as JSON; null (logged) on an error. With a bearer token, a 401 forgets the token. */
    private JsonNode getJson(String url, String bearer, String source) {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url))
            .timeout(settings.timeout)
            .header("Accept", "application/json")
            .header("User-Agent", USER_AGENT)
            .GET();
        if (bearer != null) {
            b.header("Authorization", "Bearer " + bearer);
        }
        try {
            HttpResponse<String> response = http.send(b.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 401 && bearer != null) {
                orcidToken = null;
                return null;
            }
            if (response.statusCode() != 200) {
                log.warn("Author suggestions: {} answered HTTP {} to {}", source, response.statusCode(), url);
                return null;
            }
            return json.readTree(response.body());
        } catch (JsonProcessingException e) {
            log.warn("Author suggestions: {} sent no JSON for {}: {}", source, url, e.getOriginalMessage());
            return null;
        } catch (IOException e) {
            log.warn("Author suggestions: {} request failed ({}): {}", source, url, e.toString());
            return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
    }

    /** Lower case without diacritics; ł → l, which NFD leaves alone. */
    static String fold(String s) {
        String n = Normalizer.normalize(s.toLowerCase(Locale.ROOT), Normalizer.Form.NFD);
        return MARKS.matcher(n).replaceAll("").replace('ł', 'l');
    }

    static List<String> words(String s) {
        List<String> out = new ArrayList<>();
        for (String w : NOT_WORD.split(fold(s))) {
            if (!w.isEmpty()) {
                out.add(w);
            }
        }
        return out;
    }

    private static String orcidOf(String s) {
        Matcher m = ORCID.matcher(s == null ? "" : s.toUpperCase(Locale.ROOT));
        return m.find() ? m.group(1) : "";
    }

    private static String idOf(String url) {
        Matcher m = ID_AT_END.matcher(url == null ? "" : url);
        return m.find() ? m.group(1) : "";
    }

    private static String encode(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }
}

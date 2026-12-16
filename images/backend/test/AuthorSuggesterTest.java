/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 *
 * Tests of the author suggestions (overlay .../pl/iplweb/dspace/authority/AuthorSuggester.java)
 * against a fake BPP and a fake ORCID on a local HTTP server. Run by the image
 * build (Dockerfile) with the JDK single-file launcher:
 *
 *   java -cp '/dspace/lib/*' AuthorSuggesterTest.java
 */
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import pl.iplweb.dspace.authority.AuthorSuggester;
import pl.iplweb.dspace.authority.AuthorSuggester.Suggestion;

public class AuthorSuggesterTest {

    static int failures = 0;
    static final Map<String, AtomicInteger> hits = new ConcurrentHashMap<>();
    static volatile int bppStatus = 200;
    static volatile int orcidStatus = 200;
    static volatile String validToken = "t1";

    static final String UNITS = "{\"count\":3,\"next\":null,\"results\":["
        + "{\"id\":17,\"nazwa\":\"Instytut Inżynierii Bezpieczeństwa\",\"skupia_pracownikow\":true},"
        + "{\"id\":1,\"nazwa\":\"Obca jednostka\",\"skupia_pracownikow\":false},"
        + "{\"id\":18,\"nazwa\":\"Instytut Bezpieczeństwa Wewnętrznego\",\"skupia_pracownikow\":true}]}";

    static String author(int id, String surname, String first, String orcid, int unit) {
        return "{\"id\":" + id + ",\"nazwisko\":\"" + surname + "\",\"imiona\":\"" + first + "\",\"orcid\":"
            + (orcid == null ? "null" : "\"" + orcid + "\"") + ",\"aktualna_jednostka\":"
            + (unit == 0 ? "null" : "\"http://x/api/v1/jednostka/" + unit + "/\"") + "}";
    }

    /** BPP's icontains on the surname, over a fixed list. */
    static final List<String[]> AUTHORS = List.of(
        new String[] {"1", "Kowalski", "Jan", "0000-0002-1825-0097", "17"},
        new String[] {"2", "Kowalska-Nowak", "Ewa", null, "18"},
        new String[] {"3", "Ankowski", "Artur", "0000-0001-0000-0001", "17"},
        new String[] {"4", "Kowalski", "Zenon", null, "1"},       // external (Obca jednostka)
        new String[] {"5", "Łukasiewicz", "Ignacy", null, "17"},
        new String[] {"6", "Nowak", "Jan", "0000-0003-0000-0003", "17"});

    static void bpp(HttpExchange ex) throws IOException {
        String path = ex.getRequestURI().getPath();
        hits.computeIfAbsent(path, k -> new AtomicInteger()).incrementAndGet();
        if (bppStatus != 200) {
            send(ex, bppStatus, "{}");
            return;
        }
        if (path.equals("/api/v1/jednostka/")) {
            send(ex, 200, UNITS);
            return;
        }
        String q = query(ex, "nazwisko").toLowerCase();
        hits.computeIfAbsent("nazwisko=" + q, k -> new AtomicInteger()).incrementAndGet();
        List<String> out = new ArrayList<>();
        for (String[] a : AUTHORS) {
            if (a[1].toLowerCase().contains(q)) {
                out.add(author(Integer.parseInt(a[0]), a[1], a[2], a[3], Integer.parseInt(a[4])));
            }
        }
        send(ex, 200, "{\"count\":" + out.size() + ",\"next\":null,\"results\":[" + String.join(",", out) + "]}");
    }

    static void orcid(HttpExchange ex) throws IOException {
        String path = ex.getRequestURI().getPath();
        hits.computeIfAbsent(path, k -> new AtomicInteger()).incrementAndGet();
        if (path.equals("/oauth/token")) {
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            boolean ok = body.contains("client_id=id") && body.contains("client_secret=secret")
                && body.contains("scope=%2Fread-public") && body.contains("grant_type=client_credentials");
            send(ex, ok ? 200 : 401, ok ? "{\"access_token\":\"" + validToken + "\"}" : "{}");
            return;
        }
        if (!("Bearer " + validToken).equals(ex.getRequestHeaders().getFirst("Authorization"))) {
            send(ex, 401, "{}");
            return;
        }
        if (orcidStatus != 200) {
            send(ex, orcidStatus, "{}");
            return;
        }
        String q = query(ex, "q");
        hits.computeIfAbsent("q=" + q, k -> new AtomicInteger()).incrementAndGet();
        send(ex, 200, "{\"num-found\":2,\"expanded-result\":["
            + "{\"orcid-id\":\"0000-0002-1825-0097\",\"given-names\":\"Jan\",\"family-names\":\"Kowalski\","
            + "\"institution-name\":[\"APOŻ\"]},"
            + "{\"orcid-id\":\"0000-0009-9999-999X\",\"given-names\":\"Janina\",\"family-names\":\"Kowalska\","
            + "\"institution-name\":[\"Uniwersytet A\",\"Uniwersytet B\",\"Uniwersytet C\"]}]}");
    }

    static String query(HttpExchange ex, String name) {
        String raw = ex.getRequestURI().getRawQuery();
        for (String part : raw == null ? new String[0] : raw.split("&")) {
            String[] kv = part.split("=", 2);
            if (kv[0].equals(name)) {
                return URLDecoder.decode(kv.length > 1 ? kv[1] : "", StandardCharsets.UTF_8);
            }
        }
        return "";
    }

    static void send(HttpExchange ex, int status, String body) throws IOException {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json");
        ex.sendResponseHeaders(status, b.length);
        try (OutputStream o = ex.getResponseBody()) {
            o.write(b);
        }
    }

    static void check(boolean ok, String what) {
        if (!ok) {
            failures++;
            System.err.println("FAIL: " + what);
        }
    }

    static List<String> keys(List<Suggestion> list) {
        return list.stream().map(s -> s.authority).toList();
    }

    public static void main(String[] args) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        // BPP_URL with a path (and a trailing slash, below): the fake services live under /bpp and /orcid
        server.createContext("/bpp/", AuthorSuggesterTest::bppAt);
        server.createContext("/orcid/", AuthorSuggesterTest::orcidAt);
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        try {
            run(base);
        } finally {
            server.stop(0);
        }
        if (failures > 0) {
            System.err.println(failures + " failure(s)");
            System.exit(1);
        }
        System.out.println("AuthorSuggesterTest: OK");
    }

    static void bppAt(HttpExchange ex) throws IOException {
        bpp(new Stripped(ex, "/bpp"));
    }

    static void orcidAt(HttpExchange ex) throws IOException {
        orcid(new Stripped(ex, "/orcid"));
    }

    static void run(String base) {
        AuthorSuggester.Settings bppOnly = new AuthorSuggester.Settings().bppUrl(base + "/bpp/")
            .timeout(Duration.ofSeconds(2));
        AuthorSuggester s = new AuthorSuggester(bppOnly);

        // too short: nothing, no request
        check(s.suggest("k", 10).isEmpty(), "one letter gives nothing");
        check(hits.isEmpty(), "one letter makes no request");

        // employees only, by name; key with ORCID when BPP has it; external left out; a word must
        // start with what was typed (BPP's "contains" gives Ankowski too, left out here)
        List<Suggestion> kow = s.suggest("kow", 10);
        check(keys(kow).equals(List.of("bpp:2", "bpp:1|orcid:0000-0002-1825-0097")), "kow: " + kow);
        Suggestion jan = kow.get(1);
        check(jan.value.equals("Kowalski, Jan"), "value is Surname, First: " + jan.value);
        check(jan.label.equals("Kowalski, Jan — Instytut Inżynierii Bezpieczeństwa — ORCID 0000-0002-1825-0097"),
            "label: " + jan.label);
        check("bpp".equals(jan.extras.get("source")) && "1".equals(jan.extras.get("bpp-id")), "extras: " + jan.extras);

        // more letters and the first name: the same BPP request (cached per three letters)
        List<Suggestion> kj = s.suggest("Kowalski, J", 10);
        check(keys(kj).equals(List.of("bpp:1|orcid:0000-0002-1825-0097")), "Kowalski, J: " + kj);
        check(hits.get("nazwisko=kow").get() == 1, "one BPP request for kow…: " + hits);
        check(hits.get("/api/v1/jednostka/").get() == 1, "units read once: " + hits);

        // the first name first: falls back to the last word
        check(keys(s.suggest("jan kowal", 10)).equals(List.of("bpp:1|orcid:0000-0002-1825-0097")),
            "jan kowal finds Kowalski, Jan");
        // a word of a double surname, diacritics ignored in the matching, typed letters sent to BPP
        check(keys(s.suggest("nowak", 10)).equals(List.of("bpp:6|orcid:0000-0003-0000-0003", "bpp:2")),
            "nowak: " + s.suggest("nowak", 10));
        check(keys(s.suggest("Łukas", 10)).equals(List.of("bpp:5")), "Łukas finds Łukasiewicz");
        check(hits.containsKey("nazwisko=łuk"), "BPP asked with the typed letters: " + hits.keySet());
        // limit
        check(s.suggest("kow", 1).size() == 1, "limit 1");
        check(s.label("bpp:1|orcid:0000-0002-1825-0097").equals("Kowalski, Jan"), "label of a suggested key");
        check(s.label("bpp:999").isEmpty(), "label of an unknown key is empty");

        // all authors: employees first, then the external one
        AuthorSuggester all = new AuthorSuggester(new AuthorSuggester.Settings().bppUrl(base + "/bpp")
            .employeesOnly(false));
        check(keys(all.suggest("kowalski", 10)).equals(List.of("bpp:1|orcid:0000-0002-1825-0097", "bpp:4")),
            "all authors: " + all.suggest("kowalski", 10));

        // BPP down: nothing, logged, and not cached
        AuthorSuggester down = new AuthorSuggester(new AuthorSuggester.Settings().bppUrl(base + "/bpp"));
        bppStatus = 429;
        check(down.suggest("nowak", 10).isEmpty(), "BPP 429: no suggestions");
        bppStatus = 200;
        check(down.suggest("nowak", 10).size() == 2, "BPP back: suggestions again (failure not cached)");

        // BPP and ORCID: ORCID after BPP, the iD BPP already gave not repeated, institutions in the label
        AuthorSuggester both = new AuthorSuggester(new AuthorSuggester.Settings().bppUrl(base + "/bpp")
            .orcid("id", "secret").orcidUrls(base + "/orcid/oauth/token", base + "/orcid/v3.0"));
        List<Suggestion> b = both.suggest("Kowalski", 10);
        check(keys(b).equals(List.of("bpp:1|orcid:0000-0002-1825-0097", "orcid:0000-0009-9999-999X")),
            "BPP then ORCID: " + b);
        Suggestion janina = b.get(1);
        check(janina.value.equals("Kowalska, Janina"), "ORCID value: " + janina.value);
        check(janina.label.equals("Kowalska, Janina — Uniwersytet A; Uniwersytet B — ORCID 0000-0009-9999-999X"),
            "ORCID label: " + janina.label);
        check(hits.containsKey("q=(family-name:kowalski* OR given-names:kowalski*)"), "ORCID query: " + hits.keySet());
        both.suggest("Kowalski", 10);
        check(hits.get("/oauth/token").get() == 1, "one token for all searches");
        check(hits.get("q=(family-name:kowalski* OR given-names:kowalski*)").get() == 1, "ORCID answer cached");

        // an expired token: a new one, once
        validToken = "t2";
        check(keys(both.suggest("Kowalska", 10)).contains("orcid:0000-0009-9999-999X"), "new token after a 401");
        check(hits.get("/oauth/token").get() == 2, "token asked again after 401: " + hits.get("/oauth/token"));

        // ORCID failing leaves BPP
        orcidStatus = 503;
        check(keys(both.suggest("Kowalski J", 10)).equals(List.of("bpp:1|orcid:0000-0002-1825-0097")),
            "ORCID 503: BPP still answers");
        orcidStatus = 200;

        // ORCID only (no BPP), an iD typed, and a refused client
        AuthorSuggester orcidOnly = new AuthorSuggester(new AuthorSuggester.Settings()
            .orcid("id", "secret").orcidUrls(base + "/orcid/oauth/token", base + "/orcid/v3.0"));
        check(orcidOnly.suggest("0000-0009-9999-999x", 10).size() == 2, "iD typed");
        check(hits.containsKey("q=orcid:0000-0009-9999-999X"), "iD query: " + hits.keySet());
        check(orcidOnly.suggest("ko", 10).isEmpty(), "ORCID needs three letters");
        AuthorSuggester refused = new AuthorSuggester(new AuthorSuggester.Settings()
            .orcid("id", "wrong").orcidUrls(base + "/orcid/oauth/token", base + "/orcid/v3.0"));
        check(refused.suggest("Kowalski", 10).isEmpty(), "refused client: nothing, no exception");

        // neither source: nothing
        check(new AuthorSuggester(new AuthorSuggester.Settings()).suggest("Kowalski", 10).isEmpty(), "no source");
        // without client secret ORCID is off
        check(!new AuthorSuggester.Settings().orcid("id", "").describe().contains("pub.orcid"), "ORCID off");
    }

    /** An exchange with a path prefix removed (the fake services live under /bpp and /orcid). */
    static final class Stripped extends HttpExchange {
        private final HttpExchange ex;
        private final java.net.URI uri;

        Stripped(HttpExchange ex, String prefix) {
            this.ex = ex;
            String raw = ex.getRequestURI().getRawPath().substring(prefix.length());
            String q = ex.getRequestURI().getRawQuery();
            this.uri = java.net.URI.create(raw + (q == null ? "" : "?" + q));
        }

        public com.sun.net.httpserver.Headers getRequestHeaders() { return ex.getRequestHeaders(); }
        public com.sun.net.httpserver.Headers getResponseHeaders() { return ex.getResponseHeaders(); }
        public java.net.URI getRequestURI() { return uri; }
        public String getRequestMethod() { return ex.getRequestMethod(); }
        public com.sun.net.httpserver.HttpContext getHttpContext() { return ex.getHttpContext(); }
        public void close() { ex.close(); }
        public java.io.InputStream getRequestBody() { return ex.getRequestBody(); }
        public OutputStream getResponseBody() { return ex.getResponseBody(); }
        public void sendResponseHeaders(int c, long l) throws IOException { ex.sendResponseHeaders(c, l); }
        public InetSocketAddress getRemoteAddress() { return ex.getRemoteAddress(); }
        public int getResponseCode() { return ex.getResponseCode(); }
        public InetSocketAddress getLocalAddress() { return ex.getLocalAddress(); }
        public String getProtocol() { return ex.getProtocol(); }
        public Object getAttribute(String n) { return ex.getAttribute(n); }
        public void setAttribute(String n, Object v) { ex.setAttribute(n, v); }
        public void setStreams(java.io.InputStream i, OutputStream o) { ex.setStreams(i, o); }
        public com.sun.net.httpserver.HttpPrincipal getPrincipal() { return ex.getPrincipal(); }
    }
}

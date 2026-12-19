// Country, city and coordinates for usage statistics events recorded without
// them: events of an installation that had no GeoIP database (most migrated
// repositories), or from before the stack downloaded one. DSpace looks the IP
// address up only when it records the event (SolrLoggerServiceImpl), so the
// statistics maps and the country/city reports of such events stay empty.
//
// For every document of the statistics core that has an `ip` and no
// `countryCode`, the address is looked up in the GeoIP database the REST API
// uses (usage-statistics.dbfile) with the same library (MaxMind geoip2) and
// the same fields are set as DSpace sets them: countryCode, continent, city,
// latitude, longitude. Every field of the statistics schema is stored, so the
// whole document is read and written back with these fields added; nothing
// else changes. Addresses the database does not know stay as they are.
// Running it again continues where it stopped (only documents without a
// country are read).
//
// Installed as /usr/local/bin/dspace-geoip-backfill (a wrapper that runs this
// file with the DSpace libraries on the class path).
//
// Usage: dspace-geoip-backfill [--dry-run] [--solr URL] [--core statistics]
//                               [--db FILE] [--batch N]

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.maxmind.db.CHMCache;
import com.maxmind.geoip2.DatabaseReader;
import com.maxmind.geoip2.exception.GeoIp2Exception;
import com.maxmind.geoip2.model.CityResponse;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import java.util.Properties;
import java.util.regex.Pattern;

public class GeoipBackfill {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(30)).build();
    // An IP literal only: InetAddress.getByName would resolve a host name through DNS.
    private static final Pattern IP_LITERAL = Pattern.compile("^(\\d{1,3}(\\.\\d{1,3}){3}|[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*)$");

    /** What DSpace adds for one address; null fields are left out, as DSpace's addField does. */
    record Geo(String countryCode, String continent, String city, Double latitude, Double longitude) {}

    private static final Geo UNKNOWN = new Geo(null, null, null, null, null);

    public static void main(String[] args) throws Exception {
        String solr = System.getenv().getOrDefault("solr__P__server", "http://solr:8983/solr");
        String core = "statistics";
        String db = System.getenv().getOrDefault("GEOIP_FILE", "/dspace/geoip/city.mmdb");
        int batch = 5000;
        boolean dryRun = false;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--dry-run" -> dryRun = true;
                case "--solr" -> solr = args[++i];
                case "--core" -> core = args[++i];
                case "--db" -> db = args[++i];
                case "--batch" -> batch = Integer.parseInt(args[++i]);
                default -> {
                    System.err.println("unknown argument: " + args[i]);
                    System.exit(2);
                }
            }
        }
        File dbFile = new File(db);
        if (!dbFile.isFile()) {
            System.err.println("geoip-backfill: no GeoIP database at " + db
                + " (GEOIP_SOURCE=off, or the download failed: dspace-geoip-update); nothing done");
            System.exit(3);
        }
        String base = solr.replaceAll("/+$", "") + "/" + core;
        Properties continents = new Properties();
        try (InputStream in = GeoipBackfill.class.getClassLoader()
                .getResourceAsStream("org/dspace/statistics/util/country-continent-codes.properties")) {
            if (in == null) {
                throw new IllegalStateException("country-continent-codes.properties not on the class path (dspace-api)");
            }
            continents.load(in);
        }

        long total = count(base, "ip:* AND -countryCode:[* TO *]");
        System.out.printf("geoip-backfill: %d events of %s without a country (database %s)%s%n",
            total, core, db, dryRun ? ", dry run" : "");
        Map<String, Geo> cache = new HashMap<>();
        long seen = 0, located = 0, unknown = 0;
        try (DatabaseReader reader = new DatabaseReader.Builder(dbFile).withCache(new CHMCache()).build()) {
            String cursor = "*";
            while (true) {
                String q = "q=" + enc("ip:* AND -countryCode:[* TO *]") + "&rows=" + batch + "&fl=*&wt=json&sort="
                    + enc("uid asc") + "&cursorMark=" + enc(cursor);
                JsonNode page = getJson(base + "/select?" + q);
                ArrayNode out = JSON.createArrayNode();
                for (JsonNode d : page.path("response").path("docs")) {
                    seen++;
                    Geo g = cache.computeIfAbsent(d.path("ip").asText(""), ip -> lookup(reader, ip, continents));
                    if (g == UNKNOWN) {
                        unknown++;
                        continue;
                    }
                    ObjectNode doc = ((ObjectNode) d).deepCopy();
                    doc.remove("_version_");
                    doc.put("countryCode", g.countryCode());
                    if (g.continent() != null) {
                        doc.put("continent", g.continent());
                    }
                    if (g.city() != null) {
                        doc.put("city", g.city());
                    }
                    if (g.latitude() != null) {
                        doc.put("latitude", g.latitude());
                    }
                    if (g.longitude() != null) {
                        doc.put("longitude", g.longitude());
                    }
                    out.add(doc);
                    located++;
                }
                if (!out.isEmpty() && !dryRun) {
                    post(base + "/update?wt=json", JSON.writeValueAsString(out));
                }
                String next = page.path("nextCursorMark").asText();
                if (next.isEmpty() || next.equals(cursor)) {
                    break;
                }
                cursor = next;
                if (seen % (batch * 20L) < batch) {
                    System.out.printf("  %d / %d read, %d located, %d unknown addresses (%d distinct IPs)%n",
                        seen, total, located, unknown, cache.size());
                }
            }
        }
        if (!dryRun) {
            post(base + "/update?commit=true&wt=json", "[]");
        }
        System.out.printf("geoip-backfill: done: %d read, %d located%s, %d left without a country "
            + "(address not in the database), %d distinct IPs%n",
            seen, located, dryRun ? " (dry run: nothing written)" : "", unknown, cache.size());
    }

    /** Same lookup and the same fields as SolrLoggerServiceImpl.postView. */
    static Geo lookup(DatabaseReader reader, String ip, Properties continents) {
        if (!IP_LITERAL.matcher(ip).matches()) {
            return UNKNOWN;
        }
        try {
            CityResponse r = reader.city(InetAddress.getByName(ip));
            String cc = r.getCountry().getIsoCode();
            Double lat = r.getLocation().getLatitude();
            Double lon = r.getLocation().getLongitude();
            if (cc == null || ("--".equals(cc) && Double.valueOf(-180).equals(lat) && Double.valueOf(-180).equals(lon))) {
                return UNKNOWN;
            }
            return new Geo(cc, continents.getProperty(cc), r.getCity().getName(), lat, lon);
        } catch (GeoIp2Exception e) {
            return UNKNOWN; // AddressNotFoundException: a private or unallocated address
        } catch (UnknownHostException e) {
            return UNKNOWN; // not a valid literal after all
        } catch (IOException e) {
            throw new IllegalStateException("GeoIP database read failed for " + ip, e);
        }
    }

    static long count(String base, String query) throws IOException, InterruptedException {
        return getJson(base + "/select?q=" + enc(query) + "&rows=0&wt=json").path("response").path("numFound").asLong();
    }

    static JsonNode getJson(String url) throws IOException, InterruptedException {
        HttpResponse<String> r = HTTP.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofMinutes(10)).build(),
            HttpResponse.BodyHandlers.ofString());
        if (r.statusCode() != 200) {
            throw new IOException("Solr " + r.statusCode() + " for " + url + ": " + r.body());
        }
        return JSON.readTree(r.body());
    }

    static void post(String url, String body) throws IOException, InterruptedException {
        HttpResponse<String> r = HTTP.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofMinutes(10))
            .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body)).build(),
            HttpResponse.BodyHandlers.ofString());
        if (r.statusCode() != 200) {
            throw new IOException("Solr update " + r.statusCode() + ": " + r.body());
        }
    }

    static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }
}

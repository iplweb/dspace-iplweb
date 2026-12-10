/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 *
 * Unit tests of the error reporting scrubbing and settings
 * (overlay/.../pl/iplweb/dspace/sentry). Run in the image build, after the
 * Maven build, with the JDK's single-file launcher (no test framework):
 *
 *   java -cp <additions jar>:<sentry jar> SentryScrubberTest.java
 *
 * A failed check stops the build.
 */

import java.io.IOException;
import java.util.List;
import java.util.Map;

import io.sentry.Breadcrumb;
import io.sentry.SentryEvent;
import io.sentry.protocol.Message;
import io.sentry.protocol.Request;
import io.sentry.protocol.SentryException;
import io.sentry.protocol.User;
import pl.iplweb.dspace.sentry.SentryScrubber;
import pl.iplweb.dspace.sentry.SentrySetup;

public class SentryScrubberTest {

    private static int checks;

    public static void main(String[] args) {
        scrubText();
        scrubQueryAndUrl();
        noise();
        scrubWholeEvent();
        grouping();
        settings();
        System.out.println("SentryScrubberTest: " + checks + " checks passed");
    }

    static void check(boolean ok, String what) {
        checks++;
        if (!ok) {
            throw new AssertionError("FAILED: " + what);
        }
    }

    static void eq(Object actual, Object expected, String what) {
        check(expected == null ? actual == null : expected.equals(actual),
              what + ": expected <" + expected + "> got <" + actual + ">");
    }

    static void scrubText() {
        eq(SentryScrubber.scrub("Unable to send mail to jan.kowalski@uni.example.edu.pl now"),
           "Unable to send mail to [email] now", "e-mail");
        eq(SentryScrubber.scrub("jan@example.org:session_id=0A1B2C3D:ip_addr=192.0.2.15:view_item:handle=1/2"),
           "[email]:session_id=[redacted]:ip_addr=[redacted]:view_item:handle=1/2", "DSpace log header");
        eq(SentryScrubber.scrub("client 203.0.113.7 failed"), "client [ip] failed", "IPv4");
        eq(SentryScrubber.scrub("DSpace 10.1 on Java 21.0.2"), "DSpace 10.1 on Java 21.0.2", "versions kept");
        eq(SentryScrubber.scrub("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.abcdefgh"),
           "Authorization: Bearer [redacted]", "authorization header line");
        eq(SentryScrubber.scrub("header Bearer abcdefghijklmnop"), "header Bearer [redacted]", "bearer");
        eq(SentryScrubber.scrub("token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig"), "token [jwt]", "JWT");
        eq(SentryScrubber.scrub("{\"password\":\"s3cret!\",\"user\":\"x\"}"),
           "{\"password\":\"[redacted]\",\"user\":\"x\"}", "JSON password");
        eq(SentryScrubber.scrub("login failed password=hunter2 for"), "login failed password=[redacted] for",
           "password=");
        eq(SentryScrubber.scrub("Cannot retrieve ORCID access token: missing parameters"),
           "Cannot retrieve ORCID access token: missing parameters", "prose after a colon kept");
        eq(SentryScrubber.scrub("cookie:abc123;"), "cookie:[redacted];", "name:value");
        eq(SentryScrubber.scrub(null), null, "null");
        eq(SentryScrubber.scrub("Item 123 not found"), "Item 123 not found", "plain text untouched");
    }

    static void scrubQueryAndUrl() {
        eq(SentryScrubber.scrubQuery("page=2&authentication-token=abc&email=a@b.pl&query=x@y.com"),
           "page=2&authentication-token=[redacted]&email=[redacted]&query=[email]", "query");
        eq(SentryScrubber.scrubQuery("code=xyz&state=abc&size=10"), "code=[redacted]&state=[redacted]&size=10",
           "oauth query");
        eq(SentryScrubber.scrubUrl("https://user:pw@repo.example.org/server/api/x?token=abc#frag"),
           "https://repo.example.org/server/api/x?token=[redacted]", "url");
        eq(SentryScrubber.genericPath("/server/api/core/items/0b7e7c1e-1b2a-4c3d-9e8f-0a1b2c3d4e5f/bundles/12"),
           "/server/api/core/items/{uuid}/bundles/{id}", "generic path");
    }

    static SentryEvent eventWith(Throwable throwable, String formatted) {
        SentryEvent event = throwable == null ? new SentryEvent() : new SentryEvent(throwable);
        if (formatted != null) {
            Message message = new Message();
            message.setFormatted(formatted);
            event.setMessage(message);
        }
        return event;
    }

    static void noise() {
        check(SentryScrubber.isNoise(eventWith(null, "Unprocessable (status:422)")), "422 logged as ERROR");
        check(!SentryScrubber.isNoise(eventWith(null, "An exception has occurred (status:500)")), "500 kept");
        check(SentryScrubber.isNoise(eventWith(new IOException("Broken pipe"), "x")), "client gone");
        check(SentryScrubber.isNoise(eventWith(new RuntimeException("wrapped",
                                                                    new IOException("Connection reset by peer")),
                                               "x")), "client gone as a cause");
        check(!SentryScrubber.isNoise(eventWith(new IllegalStateException("bug"), "x")), "bug kept");
        check(SentryScrubber.scrubEvent(eventWith(null, "Bad (status:400)")) == null, "noise dropped");
        check(SentryScrubber.isNoise(eventWith(null,
            "Cannot retrieve ORCID access token: missing required parameters:clientId clientSecret")),
              "ORCID not configured");
    }

    static void scrubWholeEvent() {
        SentryEvent event = eventWith(null, "Failed for jan@example.org");
        event.getMessage().setMessage("Failed for {}");
        event.getMessage().setParams(List.of("jan@example.org"));
        SentryException exception = new SentryException();
        exception.setValue("No user ola@example.org from 198.51.100.2");
        event.setExceptions(List.of(exception));
        User user = new User();
        user.setEmail("jan@example.org");
        event.setUser(user);
        Request request = new Request();
        request.setUrl("https://r.example.org/server/api/eperson/registrations?token=abc");
        request.setCookies("JSESSIONID=x; dsAuthInfo=y");
        request.setData("{\"password\":\"x\"}");
        request.setHeaders(Map.of("Authorization", "Bearer x", "User-Agent", "Mozilla", "Cookie", "a=b"));
        event.setRequest(request);
        Breadcrumb crumb = new Breadcrumb();
        crumb.setMessage("anna@example.org:session_id=1:ip_addr=10.0.0.1:login");
        crumb.setData("url", "https://x/server/api?password=p");
        event.addBreadcrumb(crumb);
        event.setExtra("thread_name", "http-nio-8080-exec-1 by ola@example.org");

        SentryEvent result = SentryScrubber.scrubEvent(event);
        check(result != null, "event kept");
        eq(result.getMessage().getFormatted(), "Failed for [email]", "formatted");
        eq(result.getMessage().getParams(), List.of("[email]"), "params");
        eq(result.getExceptions().get(0).getValue(), "No user [email] from [ip]", "exception value");
        eq(result.getUser(), null, "user removed");
        eq(result.getRequest().getCookies(), null, "cookies removed");
        eq(result.getRequest().getData(), null, "body removed");
        eq(result.getRequest().getUrl(), "https://r.example.org/server/api/eperson/registrations?token=[redacted]",
           "request url");
        eq(result.getRequest().getHeaders(), Map.of("User-Agent", "Mozilla"), "headers");
        eq(result.getBreadcrumbs().get(0).getMessage(), "[email]:session_id=[redacted]:ip_addr=[redacted]:login",
           "breadcrumb message");
        eq(result.getBreadcrumbs().get(0).getData("url"), "https://x/server/api?password=[redacted]",
           "breadcrumb url");
        eq(result.getExtra("thread_name"), "http-nio-8080-exec-1 by [email]", "extra");
    }

    static SentryEvent logged(String logger, String template, String formatted, Throwable throwable) {
        SentryEvent event = eventWith(throwable, formatted);
        event.getMessage().setMessage(template);
        event.setLogger(logger);
        return event;
    }

    static Throwable thrownAt(Throwable throwable, String className, String method) {
        throwable.setStackTrace(new StackTraceElement[] {
            new StackTraceElement("java.io.FileInputStream", "open0", "FileInputStream.java", -2),
            new StackTraceElement(className, method, "X.java", 79)});
        return throwable;
    }

    static void grouping() {
        eq(SentryScrubber.normalize("items/0b7e7c1e-1b2a-4c3d-9e8f-0a1b2c3d4e5f/bundles/12"),
           "items/{uuid}/bundles/{n}", "normalize uuid and number");
        eq(SentryScrubber.normalize("/dspace/assetstore/95/57/31/9557312067 (No such file or directory)"),
           "{path} (No such file or directory)", "normalize file path");
        eq(SentryScrubber.normalize("Cannot parse 'dateIssued:[\"><img src=x> TO *]': Encountered at line 1"),
           "Cannot parse '{str}': Encountered at line {n}", "normalize quoted value");
        eq(SentryScrubber.normalize("Error from server at http://solr:8983/solr/search"),
           "Error from server at http://solr:{n}/solr/search", "URL host kept");
        eq(SentryScrubber.normalize("checksum d41d8cd98f00b204e9800998ecf8427e"), "checksum {hex}", "hex");

        // Concatenated messages with different UUIDs: one group.
        String logger = "org.dspace.content.ItemServiceImpl";
        List<String> a = SentryScrubber.fingerprint(logged(logger,
            "Item 0b7e7c1e-1b2a-4c3d-9e8f-0a1b2c3d4e5f has no owning collection",
            "Item 0b7e7c1e-1b2a-4c3d-9e8f-0a1b2c3d4e5f has no owning collection", null));
        List<String> b = SentryScrubber.fingerprint(logged(logger,
            "Item 9f8e7d6c-5b4a-4321-8fed-cba987654321 has no owning collection",
            "Item 9f8e7d6c-5b4a-4321-8fed-cba987654321 has no owning collection", null));
        eq(a, b, "different UUIDs, same fingerprint");
        eq(a, List.of(logger, "Item {uuid} has no owning collection"), "message fingerprint");

        // A log4j template: its parameters never reach the fingerprint.
        String template = "A MetadataValue was attempted to construct with MetadataField for parameters: "
            + "metadataschema: {}, metadataelement: {}, metadataqualifier: {}";
        List<String> c = SentryScrubber.fingerprint(logged("org.dspace.content.MetadataValueServiceImpl", template,
            "... metadataschema: relation, metadataelement: isParentOrgUnitOf, metadataqualifier: latest", null));
        List<String> d = SentryScrubber.fingerprint(logged("org.dspace.content.MetadataValueServiceImpl", template,
            "... metadataschema: relation, metadataelement: isChildOrgUnitOf, metadataqualifier: x", null));
        eq(c, d, "template, not the formatted message");
        check(!a.equals(c), "different messages, different fingerprints");

        // A missing assetstore file, logged as "get(" + id + ")": one group for every file.
        String store = "org.dspace.storage.bitstore.DSBitStoreService";
        List<String> e = SentryScrubber.fingerprint(logged(store, "get(95573120670657977013865923336617643081)",
            "get(95573120670657977013865923336617643081)", thrownAt(new java.io.FileNotFoundException(
                "/dspace/assetstore/95/57/31/95573120670657977013865923336617643081 (No such file or directory)"),
                store, "get")));
        List<String> f = SentryScrubber.fingerprint(logged(store, "get(64681197293964128862107042925917957586)",
            "get(64681197293964128862107042925917957586)", thrownAt(new java.io.FileNotFoundException(
                "/dspace/assetstore/64/68/11/64681197293964128862107042925917957586 (No such file or directory)"),
                store, "get")));
        eq(e, f, "different assetstore files, same fingerprint");
        eq(e, List.of(store, "get({hex})", "java.io.FileNotFoundException", store + ".get"),
           "exception fingerprint");

        // Same log line, different exception or different place: different groups.
        List<String> g = SentryScrubber.fingerprint(logged(store, "get(1)", "get(1)",
            thrownAt(new IllegalStateException("x"), store, "get")));
        check(!e.equals(g), "different exception class, different fingerprint");
        List<String> h = SentryScrubber.fingerprint(logged(store, "get(1)", "get(1)",
            thrownAt(new java.io.FileNotFoundException("x"), store, "put")));
        check(!e.equals(h), "thrown elsewhere, different fingerprint");
        List<String> wrapped = SentryScrubber.fingerprint(logged(store, "get(1)", "get(1)",
            new RuntimeException("wrapped", thrownAt(new java.io.FileNotFoundException("x"), store, "get"))));
        eq(wrapped, List.of(store, "get({n})", "java.lang.RuntimeException", "java.io.FileNotFoundException",
                            store + ".get"), "cause chain and the innermost location");

        // No message: the normalised exception message stands in for the template.
        SentryEvent bare = new SentryEvent(thrownAt(new IllegalArgumentException(
            "No item 0b7e7c1e-1b2a-4c3d-9e8f-0a1b2c3d4e5f for jan@example.org"), "org.dspace.Foo", "bar"));
        eq(SentryScrubber.fingerprint(bare), List.of("", "No item {uuid} for [email]",
            "java.lang.IllegalArgumentException", "org.dspace.Foo.bar"), "exception only, scrubbed");
        eq(SentryScrubber.fingerprint(new SentryEvent()), null, "nothing to group by");

        // scrubEvent sets it, from scrubbed text, and keeps one set elsewhere.
        SentryEvent sent = SentryScrubber.scrubEvent(logged(logger, "Failed for ola@example.org in 12 ms",
                                                            "Failed for ola@example.org in 12 ms", null));
        eq(sent.getFingerprints(), List.of(logger, "Failed for [email] in {n} ms"), "set by scrubEvent");
        SentryEvent own = logged(logger, "x", "x", null);
        own.setFingerprints(List.of("mine"));
        eq(SentryScrubber.scrubEvent(own).getFingerprints(), List.of("mine"), "explicit fingerprint kept");
    }

    static void settings() {
        SentrySetup.Settings off = SentrySetup.settings(Map.<String, String>of()::get);
        eq(off.dsn, null, "no DSN: off");
        Map<String, String> env = Map.of(
            "SENTRY_DSN", "https://all@errors.example.org/1",
            "SENTRY_DSN_BACKEND", "https://backend@errors.example.org/2",
            "DSPACE_IPLWEB_VERSION", "0.1.0-dspace10.1",
            "DSPACE_PUBLIC_URL", "https://repo.example.org");
        SentrySetup.Settings s = SentrySetup.settings(env::get);
        eq(s.dsn, "https://backend@errors.example.org/2", "backend DSN wins");
        eq(s.environment, "production", "default environment");
        eq(s.release, "dspace-iplweb@0.1.0-dspace10.1", "release");
        eq(s.tracesSampleRate, null, "no traces by default");
        eq(s.serverName, "repo.example.org", "server name");
        eq(SentrySetup.settings(Map.of("SENTRY_DSN", "https://a@b/1", "SENTRY_DSN_BACKEND", "off")::get).dsn,
           null, "backend switched off");
        eq(SentrySetup.settings(Map.of("SENTRY_DSN", "https://a@b/1")::get).dsn, "https://a@b/1", "fallback");
        eq(SentrySetup.sampleRate("0"), null, "rate 0");
        eq(SentrySetup.sampleRate("0.25"), 0.25, "rate");
        eq(SentrySetup.sampleRate("7"), 1.0, "rate capped");
        eq(SentrySetup.sampleRate("abc"), null, "rate invalid");
        String[] rest = SentrySetup.component("/dspace/webapps/server-boot.jar");
        eq(rest[0], "rest", "rest component");
        String[] cli = SentrySetup.component("org.dspace.app.launcher.ScriptLauncher create-administrator -e a@b.pl");
        eq(cli[0] + "/" + cli[1], "cli/create-administrator", "cli script name only");
        String[] odd = SentrySetup.component("org.dspace.app.launcher.ScriptLauncher a@b.pl");
        eq(odd[1], null, "no odd script names");
    }
}

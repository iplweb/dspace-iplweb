/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.sentry;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;
import java.util.function.Function;
import java.util.regex.Pattern;

import io.sentry.InitPriority;
import io.sentry.Sentry;
import io.sentry.SentryOptions;

/**
 * Optional error reporting of the REST API and the DSpace command line tools
 * to a Sentry-compatible server (GlitchTip, Sentry); see
 * docs/error-reporting.md. Nothing is initialised, and nothing is sent,
 * without a DSN.
 * <p>
 * Settings (environment, from .env): {@code SENTRY_DSN_BACKEND}, else
 * {@code SENTRY_DSN}; {@code SENTRY_ENVIRONMENT} (default "production");
 * {@code SENTRY_TRACES_SAMPLE_RATE} (0-1, default 0: errors only);
 * {@code SENTRY_RELEASE} overrides the release, which is otherwise
 * "dspace-iplweb@" + the image version ({@code DSPACE_IPLWEB_VERSION}, set in
 * the image). Sentry's own variables and sentry.properties are not read, so
 * the scrubbing in {@link SentryScrubber} always applies.
 * <p>
 * Called by the log4j2 appender ({@link IplwebSentryAppender}) when logging
 * starts, i.e. before anything else runs, in the REST API and in every CLI
 * run (Cronicle jobs included).
 */
public final class SentrySetup {

    private static final Pattern SCRIPT_NAME = Pattern.compile("[a-z][a-z0-9-]{0,60}");
    private static boolean initialized;

    private SentrySetup() {
    }

    /** Resolved settings; {@code dsn} is null when reporting is off. */
    public static final class Settings {
        public final String dsn;
        public final String environment;
        public final String release;
        public final Double tracesSampleRate;
        public final String serverName;

        Settings(String dsn, String environment, String release, Double tracesSampleRate, String serverName) {
            this.dsn = dsn;
            this.environment = environment;
            this.release = release;
            this.tracesSampleRate = tracesSampleRate;
            this.serverName = serverName;
        }
    }

    /** Settings from the given environment (System::getenv in production, a map in tests). */
    public static Settings settings(Function<String, String> env) {
        String dsn = firstNonBlank(env.apply("SENTRY_DSN_BACKEND"), env.apply("SENTRY_DSN"));
        if (dsn != null && ("off".equalsIgnoreCase(dsn) || "none".equalsIgnoreCase(dsn))) {
            dsn = null;
        }
        String environment = firstNonBlank(env.apply("SENTRY_ENVIRONMENT"), "production");
        String version = firstNonBlank(env.apply("DSPACE_IPLWEB_VERSION"), "unknown");
        String release = firstNonBlank(env.apply("SENTRY_RELEASE"), "dspace-iplweb@" + version);
        return new Settings(dsn, environment, release, sampleRate(env.apply("SENTRY_TRACES_SAMPLE_RATE")),
                            host(env.apply("DSPACE_PUBLIC_URL")));
    }

    /** 0 &lt; rate &lt;= 1, else null (no performance data). */
    public static Double sampleRate(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        double rate;
        try {
            rate = Double.parseDouble(value.trim());
        } catch (NumberFormatException e) {
            System.err.println("error reporting: SENTRY_TRACES_SAMPLE_RATE is not a number, ignored: " + value);
            return null;
        }
        if (!(rate > 0)) {
            return null;
        }
        return Math.min(rate, 1.0);
    }

    /** The host of the public URL: tells installations apart in a shared project. */
    public static String host(String url) {
        if (url == null || url.isBlank()) {
            return null;
        }
        try {
            return new URI(url.trim()).getHost();
        } catch (URISyntaxException e) {
            return null;
        }
    }

    /**
     * "rest" in the REST API, "cli" otherwise; the DSpace script name (only
     * the first argument, never the others: they may hold e-mails or
     * passwords) for the CLI.
     */
    public static String[] component(String javaCommand) {
        String command = javaCommand == null ? "" : javaCommand;
        if (command.contains("server-boot")) {
            return new String[] {"rest", null};
        }
        String[] words = command.trim().split("\\s+");
        if (words.length > 1 && words[0].endsWith("ScriptLauncher")) {
            String script = words[1].toLowerCase(Locale.ROOT);
            return new String[] {"cli", SCRIPT_NAME.matcher(script).matches() ? script : null};
        }
        return new String[] {"cli", null};
    }

    /** Initialise Sentry once per JVM, if a DSN is set. */
    public static synchronized void init() {
        if (initialized) {
            return;
        }
        initialized = true;
        Settings settings = settings(System::getenv);
        if (settings.dsn == null) {
            return;
        }
        String[] component = component(System.getProperty("sun.java.command"));
        try {
            Sentry.init(options -> configure(options, settings, component[0], component[1]));
        } catch (IllegalArgumentException e) {
            // An invalid DSN must not keep DSpace from starting: report it and run without.
            System.err.println("error reporting: not enabled, invalid SENTRY_DSN_BACKEND/SENTRY_DSN: "
                                   + e.getMessage());
        }
    }

    static void configure(SentryOptions options, Settings settings, String component, String script) {
        options.setDsn(settings.dsn);
        options.setEnvironment(settings.environment);
        options.setRelease(settings.release);
        options.setServerName(settings.serverName);
        options.setTag("component", component);
        if (script != null) {
            options.setTag("dspace.script", script);
        }
        options.setTracesSampleRate(settings.tracesSampleRate);
        // sendDefaultPii stays false (the default): no user, IP address or cookies.
        options.setMaxRequestBodySize(SentryOptions.RequestSize.NONE);
        options.setAttachServerName(settings.serverName != null);
        options.addInAppInclude("org.dspace");
        options.addInAppInclude("pl.iplweb");
        options.setInitPriority(InitPriority.HIGHEST);
        options.setBeforeSend((event, hint) -> SentryScrubber.scrubEvent(event));
        options.setBeforeSendTransaction((transaction, hint) -> SentryScrubber.scrubTransaction(transaction));
        options.setBeforeBreadcrumb((breadcrumb, hint) -> SentryScrubber.scrubBreadcrumb(breadcrumb));
    }

    private static String firstNonBlank(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value.trim();
            }
        }
        return null;
    }
}

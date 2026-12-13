/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.sentry;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import io.sentry.Breadcrumb;
import io.sentry.SentryBaseEvent;
import io.sentry.SentryEvent;
import io.sentry.protocol.Message;
import io.sentry.protocol.Request;
import io.sentry.protocol.SentryException;
import io.sentry.protocol.SentryTransaction;

/**
 * What leaves the server in an error report: personal data and secrets are
 * removed, expected exceptions are dropped (see docs/error-reporting.md).
 * <p>
 * Removed from every event, transaction and breadcrumb: e-mail addresses, IPv4
 * addresses, bearer/basic credentials, JWTs (DSpace auth tokens), values of
 * password/token/secret/session/ip_addr parameters (DSpace log headers carry
 * {@code session_id=} and {@code ip_addr=}), cookies, request bodies,
 * authorization and forwarding headers, the user. Dropped: client errors
 * DSpace logs at ERROR (HTTP 4xx, e.g. 422), authorization failures and
 * clients that went away mid-response.
 * <p>
 * Grouping: every event gets a fingerprint ({@link #fingerprint}) built from
 * the logger, the log message template and the exception, with identifiers
 * (UUIDs, numbers, file paths, quoted values) replaced by placeholders, so one
 * error logged for many objects or URLs is one issue, not one per object.
 */
public final class SentryScrubber {

    static final String REDACTED = "[redacted]";

    private static final Pattern EMAIL =
        Pattern.compile("[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}");
    private static final Pattern CREDENTIALS =
        Pattern.compile("(?i)\\b(bearer|basic)\\s+[A-Za-z0-9._~+/=-]{8,}");
    private static final Pattern JWT =
        Pattern.compile("\\beyJ[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]*");
    private static final Pattern IPV4 = Pattern.compile(
        "(?<![\\d.])(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)){3}(?![\\d.])");
    /** Names whose value is a secret or personal: in text ("password=x", "ip_addr=x") and query strings. */
    private static final String SECRET_NAMES =
        "password|passwd|pwd|passphrase|secret|[a-z_-]*token|api[-_]?key|apikey|session_id|jsessionid"
            + "|sessionid|ip_addr|remote_addr|dsauthinfo|authorization|cookie|ticket";
    private static final Pattern SECRET_ASSIGNMENT = Pattern.compile(
        "(?i)\\b(" + SECRET_NAMES + ")(\\s*=\\s*|:(?=\\S))(?!\\[redacted\\])[^\\s&,;:\"'<>)]+");
    private static final Pattern SECRET_JSON = Pattern.compile(
        "(?i)(\"(?:" + SECRET_NAMES + ")\"\\s*:\\s*)\"[^\"]*\"");
    /** Query parameters whose value is always removed (on top of {@link #SECRET_NAMES}). */
    private static final Pattern SECRET_QUERY_PARAM = Pattern.compile(
        "(?i)(" + SECRET_NAMES + "|code|state|email|e-mail|mail|user|username|login|auth|.*-token|signature)");
    private static final Set<String> DROPPED_HEADERS = Set.of(
        "authorization", "proxy-authorization", "cookie", "set-cookie", "x-forwarded-for", "x-real-ip",
        "forwarded", "x-xsrf-token", "dspace-xsrf-token", "x-correlation-id", "x-referrer");

    /** Exception classes (or their superclasses) that are expected, not bugs. */
    private static final Set<String> IGNORED_TYPES = Set.of(
        "org.apache.catalina.connector.ClientAbortException",
        "org.springframework.web.context.request.async.AsyncRequestNotUsableException",
        "org.dspace.authorize.AuthorizeException",
        "org.dspace.app.rest.exception.RESTAuthorizationException",
        "org.springframework.security.access.AccessDeniedException",
        "org.springframework.security.core.AuthenticationException",
        "org.springframework.security.web.csrf.CsrfException",
        "org.springframework.web.servlet.resource.NoResourceFoundException",
        "org.springframework.web.HttpRequestMethodNotSupportedException",
        "org.springframework.web.HttpMediaTypeNotAcceptableException",
        "org.springframework.web.HttpMediaTypeNotSupportedException",
        "org.dspace.app.rest.exception.ResourceNotFoundException");
    /** IOException messages of a client that closed the connection. */
    private static final Pattern CLIENT_GONE =
        Pattern.compile("(?i)broken pipe|connection reset by peer|an established connection was aborted");
    private static final Pattern UUID =
        Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private static final Pattern NUMBER = Pattern.compile("/\\d+(?=/|$)");
    /**
     * ERROR log lines that describe a configuration state, not a bug, repeated
     * on every start or script run: ORCID integration not configured.
     */
    private static final Pattern IGNORED_MESSAGES =
        Pattern.compile("^Cannot retrieve ORCID access token: missing required parameters");
    /** Identifiers in messages, replaced in fingerprints (see {@link #normalize}). */
    private static final Pattern QUOTED_SINGLE = Pattern.compile("'[^'\\n]{1,500}'");
    private static final Pattern QUOTED_DOUBLE = Pattern.compile("\"[^\"\\n]{1,500}\"");
    private static final Pattern FILE_PATH =
        Pattern.compile("(?<![\\w:/.{}])/(?:[\\w.@+-]+/)+[\\w.@+-]*");
    private static final Pattern HEX = Pattern.compile("\\b[0-9a-fA-F]{16,}\\b");
    private static final Pattern DIGITS = Pattern.compile("\\d+");
    /** Packages whose stack frames are our code, for the location part of a fingerprint. */
    private static final String[] IN_APP_PREFIXES = {"org.dspace.", "pl.iplweb."};
    /** DSpace logs some client errors at ERROR: "... (status:422)". */
    private static final Pattern CLIENT_ERROR_STATUS = Pattern.compile("\\(status:4\\d\\d\\)");

    private SentryScrubber() {
    }

    /** Text with e-mails, IP addresses, credentials and secret parameter values replaced. */
    public static String scrub(String text) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        String result = SECRET_JSON.matcher(text).replaceAll("$1\"" + Matcher.quoteReplacement(REDACTED) + "\"");
        result = SECRET_ASSIGNMENT.matcher(result).replaceAll("$1$2" + Matcher.quoteReplacement(REDACTED));
        result = CREDENTIALS.matcher(result).replaceAll("$1 " + Matcher.quoteReplacement(REDACTED));
        result = JWT.matcher(result).replaceAll("[jwt]");
        result = EMAIL.matcher(result).replaceAll("[email]");
        result = IPV4.matcher(result).replaceAll("[ip]");
        return result;
    }

    /** A query string with the values of secret or personal parameters removed, the rest scrubbed. */
    public static String scrubQuery(String query) {
        if (query == null || query.isEmpty()) {
            return query;
        }
        List<String> parts = new ArrayList<>();
        for (String part : query.split("&", -1)) {
            int eq = part.indexOf('=');
            String name = eq < 0 ? part : part.substring(0, eq);
            if (eq < 0) {
                parts.add(scrub(part));
            } else if (SECRET_QUERY_PARAM.matcher(name).matches()) {
                parts.add(name + "=" + REDACTED);
            } else {
                parts.add(name + "=" + scrub(part.substring(eq + 1)));
            }
        }
        return String.join("&", parts);
    }

    /** A URL without user info and with its query scrubbed ({@link #scrubQuery}). */
    public static String scrubUrl(String url) {
        if (url == null || url.isEmpty()) {
            return url;
        }
        String result = url.replaceFirst("^([a-zA-Z][a-zA-Z0-9+.-]*://)[^/@?#]*@", "$1");
        int hash = result.indexOf('#');
        if (hash >= 0) {
            result = result.substring(0, hash);
        }
        int question = result.indexOf('?');
        if (question < 0) {
            return scrub(result);
        }
        return scrub(result.substring(0, question)) + "?" + scrubQuery(result.substring(question + 1));
    }

    /** A path with UUIDs and numbers replaced, for transaction names without a route. */
    public static String genericPath(String path) {
        if (path == null) {
            return "/";
        }
        return NUMBER.matcher(UUID.matcher(path).replaceAll("{uuid}")).replaceAll("/{id}");
    }

    /** True for events that report expected situations rather than bugs. */
    public static boolean isNoise(SentryEvent event) {
        Message message = event.getMessage();
        if (message != null && message.getFormatted() != null
            && (CLIENT_ERROR_STATUS.matcher(message.getFormatted()).find()
                || IGNORED_MESSAGES.matcher(message.getFormatted()).find())) {
            return true;
        }
        Throwable throwable = event.getThrowable();
        int depth = 0;
        while (throwable != null && depth++ < 20) {
            for (Class<?> type = throwable.getClass(); type != null; type = type.getSuperclass()) {
                if (IGNORED_TYPES.contains(type.getName())) {
                    return true;
                }
            }
            if (throwable instanceof java.io.IOException && throwable.getMessage() != null
                && CLIENT_GONE.matcher(throwable.getMessage()).find()) {
                return true;
            }
            throwable = throwable.getCause() == throwable ? null : throwable.getCause();
        }
        return false;
    }

    /** beforeSend: null (drop) for noise, else the event without personal data. */
    public static SentryEvent scrubEvent(SentryEvent event) {
        if (isNoise(event)) {
            return null;
        }
        Message message = event.getMessage();
        if (message != null) {
            message.setFormatted(scrub(message.getFormatted()));
            message.setMessage(scrub(message.getMessage()));
            if (message.getParams() != null) {
                List<String> params = new ArrayList<>();
                for (String param : message.getParams()) {
                    params.add(scrub(param));
                }
                message.setParams(params);
            }
        }
        if (event.getExceptions() != null) {
            for (SentryException exception : event.getExceptions()) {
                exception.setValue(scrub(exception.getValue()));
            }
        }
        scrubCommon(event);
        if (event.getFingerprints() == null || event.getFingerprints().isEmpty()) {
            event.setFingerprints(fingerprint(event));
        }
        return event;
    }

    /**
     * Text with what varies between occurrences of the same error replaced:
     * quoted values ({str}), UUIDs ({uuid}), absolute file paths ({path}, e.g.
     * assetstore files), long hex strings ({hex}) and numbers ({n}).
     */
    public static String normalize(String text) {
        if (text == null) {
            return null;
        }
        String result = QUOTED_SINGLE.matcher(text).replaceAll("'{str}'");
        result = QUOTED_DOUBLE.matcher(result).replaceAll("\"{str}\"");
        result = UUID.matcher(result).replaceAll("{uuid}");
        result = FILE_PATH.matcher(result).replaceAll("{path}");
        result = HEX.matcher(result).replaceAll("{hex}");
        return DIGITS.matcher(result).replaceAll("{n}");
    }

    /**
     * The grouping key of an event (Sentry/GlitchTip "fingerprint"; it replaces
     * the default grouping by title and URL, which splits an error into one
     * issue per object): the logger, the message template (log4j's format
     * before its parameters are filled in, normalised in case the message was
     * built by string concatenation), the exception classes and the place in
     * our code where the innermost exception was thrown. Without a message,
     * the normalised exception message stands in for the template. Built from
     * scrubbed text, so it carries no personal data. Null when the event has
     * neither a message nor an exception (default grouping).
     */
    public static List<String> fingerprint(SentryEvent event) {
        Message message = event.getMessage();
        String template = null;
        if (message != null) {
            template = message.getMessage() != null ? message.getMessage() : message.getFormatted();
        }
        List<String> parts = new ArrayList<>();
        parts.add(event.getLogger() == null ? "" : event.getLogger());
        Throwable throwable = event.getThrowable();
        if (throwable != null) {
            Throwable innermost = throwable;
            int depth = 0;
            for (Throwable t = throwable; t != null && depth++ < 20; t = t.getCause() == t ? null : t.getCause()) {
                parts.add(t.getClass().getName());
                innermost = t;
            }
            if (template == null) {
                template = scrub(throwable.getMessage());
            }
            parts.add(location(innermost));
        } else if (event.getExceptions() != null && !event.getExceptions().isEmpty()) {
            for (SentryException exception : event.getExceptions()) {
                parts.add(exception.getModule() == null ? String.valueOf(exception.getType())
                              : exception.getModule() + "." + exception.getType());
            }
            if (template == null) {
                template = event.getExceptions().get(event.getExceptions().size() - 1).getValue();
            }
        } else if (template == null) {
            return null;
        }
        parts.add(1, template == null ? "" : normalize(template));
        return parts;
    }

    /** "class.method" of the first frame in our code (else the top frame), without line numbers. */
    private static String location(Throwable throwable) {
        StackTraceElement[] frames = throwable.getStackTrace();
        if (frames == null || frames.length == 0) {
            return "";
        }
        for (StackTraceElement frame : frames) {
            for (String prefix : IN_APP_PREFIXES) {
                if (frame.getClassName().startsWith(prefix)) {
                    return frame.getClassName() + "." + frame.getMethodName();
                }
            }
        }
        return frames[0].getClassName() + "." + frames[0].getMethodName();
    }

    /** beforeSendTransaction: the transaction without personal data. */
    public static SentryTransaction scrubTransaction(SentryTransaction transaction) {
        scrubCommon(transaction);
        return transaction;
    }

    /** beforeBreadcrumb: the breadcrumb (a log line, an HTTP call) without personal data. */
    public static Breadcrumb scrubBreadcrumb(Breadcrumb breadcrumb) {
        breadcrumb.setMessage(scrub(breadcrumb.getMessage()));
        if (breadcrumb.getData() == null) {
            return breadcrumb;
        }
        for (Map.Entry<String, Object> entry : new LinkedHashMap<>(breadcrumb.getData()).entrySet()) {
            if (entry.getValue() instanceof String) {
                String value = (String) entry.getValue();
                breadcrumb.setData(entry.getKey(), "url".equals(entry.getKey()) ? scrubUrl(value) : scrub(value));
            }
        }
        return breadcrumb;
    }

    private static void scrubCommon(SentryBaseEvent event) {
        event.setUser(null);
        Request request = event.getRequest();
        if (request != null) {
            request.setCookies(null);
            request.setData(null);
            request.setEnvs(null);
            request.setUrl(scrubUrl(request.getUrl()));
            request.setQueryString(scrubQuery(request.getQueryString()));
            if (request.getHeaders() != null) {
                Map<String, String> headers = new LinkedHashMap<>();
                for (Map.Entry<String, String> header : request.getHeaders().entrySet()) {
                    if (!DROPPED_HEADERS.contains(header.getKey().toLowerCase(Locale.ROOT))) {
                        headers.put(header.getKey(), scrub(header.getValue()));
                    }
                }
                request.setHeaders(headers);
            }
        }
        if (event.getBreadcrumbs() != null) {
            for (Breadcrumb breadcrumb : event.getBreadcrumbs()) {
                scrubBreadcrumb(breadcrumb);
            }
        }
        if (event.getTags() != null) {
            for (Map.Entry<String, String> tag : new LinkedHashMap<>(event.getTags()).entrySet()) {
                event.setTag(tag.getKey(), scrub(tag.getValue()));
            }
        }
        if (event.getExtras() != null) {
            for (Map.Entry<String, Object> extra : new LinkedHashMap<>(event.getExtras()).entrySet()) {
                if (extra.getValue() instanceof String) {
                    event.setExtra(extra.getKey(), scrub((String) extra.getValue()));
                }
            }
        }
        // Logging context (MDC) from the log4j2 appender: a map of strings.
        for (String name : Collections.list(event.getContexts().keys())) {
            Object value = event.getContexts().get(name);
            if (value instanceof Map) {
                Map<String, Object> scrubbed = new LinkedHashMap<>();
                for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                    Object v = entry.getValue();
                    scrubbed.put(String.valueOf(entry.getKey()), v instanceof String ? scrub((String) v) : v);
                }
                event.getContexts().put(name, scrubbed);
            }
        }
    }
}

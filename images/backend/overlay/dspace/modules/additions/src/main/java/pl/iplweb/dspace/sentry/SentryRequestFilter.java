/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.sentry;

import java.io.IOException;

import io.sentry.IScopes;
import io.sentry.ISentryLifecycleToken;
import io.sentry.ITransaction;
import io.sentry.Sentry;
import io.sentry.SpanStatus;
import io.sentry.TransactionContext;
import io.sentry.TransactionOptions;
import io.sentry.protocol.Request;
import io.sentry.protocol.TransactionNameSource;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;

/**
 * REST API requests: each request gets its own Sentry scope with the method
 * and the URL (query scrubbed, see {@link SentryScrubber}), so the error
 * reports logged while handling it say which request failed; exceptions that
 * escape the request (no handler, Tomcat logs them at WARN) are reported too. With
 * SENTRY_TRACES_SAMPLE_RATE &gt; 0 it also records the request as a
 * transaction named after the matched route. Does nothing when reporting is
 * off. Registered by org.dspace.app.configuration.IplwebSentryConfiguration.
 */
public class SentryRequestFilter implements Filter, Ordered {

    /** Spring MVC's HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE. */
    static final String BEST_MATCHING_PATTERN = "org.springframework.web.servlet.HandlerMapping.bestMatchingPattern";

    @Override
    public int getOrder() {
        return Ordered.HIGHEST_PRECEDENCE + 10;
    }

    @Override
    @SuppressWarnings("try") // the token only restores the previous scope when closed
    public void doFilter(ServletRequest servletRequest, ServletResponse servletResponse, FilterChain chain)
        throws IOException, ServletException {
        if (!Sentry.isEnabled() || !(servletRequest instanceof HttpServletRequest)) {
            chain.doFilter(servletRequest, servletResponse);
            return;
        }
        HttpServletRequest request = (HttpServletRequest) servletRequest;
        IScopes scopes = Sentry.forkedRootScopes("iplweb.request");
        try (ISentryLifecycleToken ignored = scopes.makeCurrent()) {
            Request sentryRequest = new Request();
            sentryRequest.setMethod(request.getMethod());
            sentryRequest.setUrl(SentryScrubber.scrubUrl(request.getRequestURL().toString()));
            sentryRequest.setQueryString(SentryScrubber.scrubQuery(request.getQueryString()));
            scopes.configureScope(scope -> scope.setRequest(sentryRequest));

            ITransaction transaction = null;
            if (scopes.getOptions().isTracingEnabled()) {
                TransactionOptions options = new TransactionOptions();
                options.setBindToScope(true);
                transaction = scopes.startTransaction(
                    new TransactionContext(request.getMethod() + " " + SentryScrubber.genericPath(request.getRequestURI()),
                                           TransactionNameSource.URL, "http.server"),
                    options);
            }
            try {
                chain.doFilter(servletRequest, servletResponse);
            } catch (IOException | ServletException | RuntimeException e) {
                // Exceptions no handler took care of: Tomcat logs them at WARN only.
                // Reported (unless noise, see SentryScrubber), then passed on unchanged.
                scopes.captureException(e);
                throw e;
            } finally {
                if (transaction != null) {
                    Object pattern = request.getAttribute(BEST_MATCHING_PATTERN);
                    if (pattern instanceof String) {
                        transaction.setName(request.getMethod() + " " + pattern, TransactionNameSource.ROUTE);
                    }
                    if (servletResponse instanceof HttpServletResponse) {
                        transaction.setStatus(SpanStatus.fromHttpStatusCode(
                            ((HttpServletResponse) servletResponse).getStatus(), SpanStatus.UNKNOWN));
                    }
                    transaction.finish();
                }
            }
        }
    }
}

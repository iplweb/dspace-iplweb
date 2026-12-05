/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package org.dspace.app.configuration;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import pl.iplweb.dspace.sentry.SentryRequestFilter;

/**
 * Registers the error reporting request filter in the REST API (see
 * docs/error-reporting.md). This package is component-scanned by the REST
 * webapp (ApplicationConfig) precisely so that modules can add configuration
 * here; the filter is a no-op when reporting is off.
 */
@Configuration
public class IplwebSentryConfiguration {

    @Bean
    public SentryRequestFilter iplwebSentryRequestFilter() {
        return new SentryRequestFilter();
    }
}

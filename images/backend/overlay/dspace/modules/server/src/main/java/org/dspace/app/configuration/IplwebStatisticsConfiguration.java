/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package org.dspace.app.configuration;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import pl.iplweb.dspace.rest.statistics.DownloadsReportController;

/**
 * Registers the file downloads report of the REST API
 * (GET /api/iplweb/statistics/downloads, docs/statistics.md#file-downloads). This package
 * is component-scanned by the REST webapp (ApplicationConfig) so that modules
 * can add their configuration and controllers here.
 */
@Configuration
public class IplwebStatisticsConfiguration {

    @Bean
    public DownloadsReportController iplwebDownloadsReportController() {
        return new DownloadsReportController();
    }
}

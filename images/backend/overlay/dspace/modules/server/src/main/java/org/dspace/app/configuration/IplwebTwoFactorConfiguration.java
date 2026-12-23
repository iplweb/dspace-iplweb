/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package org.dspace.app.configuration;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import pl.iplweb.dspace.rest.twofactor.TwoFactorController;

/**
 * Registers the REST endpoints of the two-factor login
 * (/api/iplweb/two-factor, docs/two-factor.md); see IplwebStatisticsConfiguration
 * for why the class is in this package.
 */
@Configuration
public class IplwebTwoFactorConfiguration {

    @Bean
    public TwoFactorController iplwebTwoFactorController() {
        return new TwoFactorController();
    }
}

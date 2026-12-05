/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.sentry;

import io.sentry.ScopesAdapter;
import io.sentry.log4j2.SentryAppender;
import org.apache.logging.log4j.Level;
import org.apache.logging.log4j.core.Filter;
import org.apache.logging.log4j.core.config.plugins.Plugin;
import org.apache.logging.log4j.core.config.plugins.PluginAttribute;
import org.apache.logging.log4j.core.config.plugins.PluginElement;
import org.apache.logging.log4j.core.config.plugins.PluginFactory;

/**
 * Sentry's log4j2 appender, with the SDK initialised by {@link SentrySetup}
 * (our settings and scrubbing) instead of by the appender from Sentry's own
 * environment variables. ERROR log events become error reports (with the
 * exception logged, if any), lower levels become breadcrumbs. A no-op when
 * no DSN is set.
 * <p>
 * In log4j2-container.xml and log4j2-cli.xml (patched in the image build):
 * {@code <Appender type='IplwebSentry' name='Sentry' minimumEventLevel='ERROR'
 * minimumBreadcrumbLevel='INFO'/>}.
 */
@Plugin(name = "IplwebSentry", category = "Core", elementType = "appender", printObject = true)
public class IplwebSentryAppender extends SentryAppender {

    public IplwebSentryAppender(String name, Filter filter, Level minimumBreadcrumbLevel,
                                Level minimumEventLevel) {
        super(name, filter, null, minimumBreadcrumbLevel, minimumEventLevel, Level.OFF, null, null,
              ScopesAdapter.getInstance(), null);
    }

    @PluginFactory
    public static IplwebSentryAppender createAppender(
        @PluginAttribute("name") String name,
        @PluginAttribute("minimumBreadcrumbLevel") Level minimumBreadcrumbLevel,
        @PluginAttribute("minimumEventLevel") Level minimumEventLevel,
        @PluginElement("filter") Filter filter) {
        if (name == null) {
            LOGGER.error("No name provided for IplwebSentryAppender");
            return null;
        }
        return new IplwebSentryAppender(name, filter, minimumBreadcrumbLevel, minimumEventLevel);
    }

    /**
     * Initialise through {@link SentrySetup} only. SentryAppender.start()
     * would call Sentry.init with external configuration (SENTRY_DSN from the
     * environment, without our scrubbing), so it is not called.
     */
    @Override
    public void start() {
        SentrySetup.init();
        setStarted();
    }
}

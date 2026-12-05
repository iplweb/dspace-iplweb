/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.sentry;

import io.sentry.Sentry;
import io.sentry.SentryLevel;
import io.sentry.protocol.SentryId;

/**
 * Sends one test error report with the backend settings ("make
 * error-reporting-test"): checks the DSN and that the server accepts reports.
 * <p>
 * Usage: java -cp '/dspace/lib/*' pl.iplweb.dspace.sentry.SendTestEvent
 */
public final class SendTestEvent {

    private SendTestEvent() {
    }

    public static void main(String[] args) {
        SentrySetup.Settings settings = SentrySetup.settings(System::getenv);
        if (settings.dsn == null) {
            System.out.println("backend: error reporting is off (no SENTRY_DSN_BACKEND or SENTRY_DSN), nothing sent");
            return;
        }
        SentrySetup.init();
        if (!Sentry.isEnabled()) {
            System.err.println("backend: error reporting could not be enabled (see above)");
            System.exit(1);
        }
        Sentry.configureScope(scope -> scope.setTag("test", "true"));
        SentryId id = Sentry.captureException(
            new IllegalStateException("dspace-iplweb test error (backend), sent on request; safe to ignore"));
        Sentry.flush(10_000);
        Sentry.close();
        System.out.println("backend: test error sent, event id " + id + ", release " + settings.release
                               + ", environment " + settings.environment + " (level " + SentryLevel.ERROR + ")");
    }
}

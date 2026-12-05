/**
 * dspace-iplweb: the Sentry browser SDK, in a lazy chunk that the browser
 * loads only when a DSN is configured (error-reporting.service.ts). No session
 * replay, no user, no cookies, no release health sessions; events and
 * breadcrumbs are scrubbed (error-reporting.model.ts).
 */
import {
  browserTracingIntegration,
  captureException,
  init,
} from '@sentry/angular';

import {
  createRepeatFilter,
  DENY_URLS,
  ErrorReportingConfig,
  IGNORE_ERRORS,
  scrubBreadcrumb,
  scrubEvent,
} from './error-reporting.model';

/** Starts the SDK; returns the function that reports an error caught by Angular. */
export function startSentry(config: ErrorReportingConfig): (error: unknown) => void {
  const tracing = config.tracesSampleRate > 0;
  // The same error once a minute per page (e.g. a request retried in a loop).
  const isNewError = createRepeatFilter();
  init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release || undefined,
    sendDefaultPii: false,
    // BrowserSession: release health sessions, not needed for error reports.
    integrations: (defaults) => [
      ...defaults.filter((integration) => integration.name !== 'BrowserSession'),
      ...(tracing ? [browserTracingIntegration()] : []),
    ],
    tracesSampleRate: tracing ? config.tracesSampleRate : undefined,
    // No sentry-trace/baggage headers on requests to the REST API.
    tracePropagationTargets: [],
    ignoreErrors: IGNORE_ERRORS,
    denyUrls: DENY_URLS,
    initialScope: { tags: { component: 'browser' } },
    beforeSend: (event, hint) => {
      const scrubbed = scrubEvent(event, hint);
      return scrubbed && isNewError(scrubbed) ? scrubbed : null;
    },
    beforeSendTransaction: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  });
  return (error: unknown) => {
    captureException(error, { mechanism: { type: 'angular', handled: false } });
  };
}

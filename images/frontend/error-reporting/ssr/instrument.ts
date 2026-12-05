// dspace-iplweb: error reporting of the SSR server (docs/error-reporting.md).
// Bundled into dist/instrument.cjs (build.js) and preloaded into every UI
// server process by PM2 (node --require, see the image entrypoint). Without
// SENTRY_DSN_FRONTEND / SENTRY_DSN it does nothing.
//
// @sentry/node-core in light mode: no OpenTelemetry, request isolation from
// Node's diagnostics channels. Reported: uncaught exceptions, unhandled
// rejections, failed server-side renders (server.ts) and errors Angular's
// error handler sees while rendering (src/app/iplweb-error-reporting). Every
// event is scrubbed like the browser's (error-reporting.model.ts).
import {
  captureException,
  httpIntegration,
  init,
} from '@sentry/node-core/light';

import {
  createRepeatFilter,
  scrubBreadcrumb,
  scrubEvent,
} from '@iplweb-error-reporting/error-reporting.model';

import { errorReportingSettings } from '../settings.js';

const settings = errorReportingSettings(process.env);
for (const problem of settings.problems) {
  console.warn(`error reporting: ${problem}`);
}

if (settings.dsn) {
  // The same error once a minute per server process (e.g. every render while the REST API is down).
  const isNewError = createRepeatFilter();
  init({
    dsn: settings.dsn,
    environment: settings.environment,
    release: settings.release,
    serverName: settings.serverName || undefined,
    sendDefaultPii: false,
    // A function, not an array: an array is merged with the defaults.
    // ProcessSession: release health sessions, not needed for error reports.
    integrations: (defaults) => [
      ...defaults.filter((i) => i.name !== 'Http' && i.name !== 'ProcessSession'),
      httpIntegration({ maxRequestBodySize: 'none', tracePropagation: false }),
    ],
    initialScope: { tags: { component: 'ssr' } },
    beforeSend: (event, hint) => {
      const scrubbed = scrubEvent(event, hint);
      return scrubbed && isNewError(scrubbed) ? scrubbed : null;
    },
    beforeSendTransaction: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  });
  (globalThis as Record<string, unknown>).__dspaceIplwebErrorReporter = {
    captureException(error: unknown, context?: Record<string, unknown>) {
      captureException(error, context);
    },
  };
}

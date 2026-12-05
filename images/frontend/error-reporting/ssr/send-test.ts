// dspace-iplweb: sends one test error report with the UI's settings
// ("make error-reporting-test"; docs/error-reporting.md).
// Usage (in the frontend container): node /app/error-reporting/send-test.cjs
import {
  captureException,
  flush,
  init,
} from '@sentry/node-core/light';

import { scrubEvent } from '@iplweb-error-reporting/error-reporting.model';

import { errorReportingSettings } from '../settings.js';

async function main(): Promise<number> {
  const settings = errorReportingSettings(process.env);
  for (const problem of settings.problems) {
    console.error(`frontend: ${problem}`);
  }
  if (!settings.dsn) {
    console.log('frontend: error reporting is off (no SENTRY_DSN_FRONTEND or SENTRY_DSN), nothing sent');
    return settings.problems.length ? 1 : 0;
  }
  init({
    dsn: settings.dsn,
    environment: settings.environment,
    release: settings.release,
    serverName: settings.serverName || undefined,
    sendDefaultPii: false,
    integrations: (defaults) => defaults.filter((i) => i.name !== 'ProcessSession'),
    initialScope: { tags: { component: 'ssr', test: 'true' } },
    beforeSend: (event, hint) => scrubEvent(event, hint),
  });
  const id = captureException(new Error('dspace-iplweb test error (frontend), sent on request; safe to ignore'));
  if (!(await flush(10000))) {
    console.error('frontend: the test error could not be delivered within 10 s (check the DSN and the network)');
    return 1;
  }
  console.log(`frontend: test error sent, event id ${id}, release ${settings.release}, ` +
    `environment ${settings.environment}`);
  return 0;
}

main().then((code) => process.exit(code), (error: unknown) => {
  console.error('frontend: sending the test error failed:', error);
  process.exit(1);
});

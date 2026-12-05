// Error reporting settings of the UI (docs/error-reporting.md), from the
// environment (.env): used at container start by apply-site.js (browser
// configuration in config.prod.yml) and by the SSR server (ssr/instrument.ts).
// No dependencies: copied next to apply-site.js and bundled into the SSR
// instrumentation.
//
//   SENTRY_DSN_FRONTEND, else SENTRY_DSN    DSN of the UI project ("off" or
//                                           "none": reporting off)
//   SENTRY_ENVIRONMENT                      default "production"
//   SENTRY_TRACES_SAMPLE_RATE               0-1, default 0 (errors only)
//   SENTRY_RELEASE                          default dspace-iplweb@<image version>
//   DSPACE_IPLWEB_VERSION                   the image version (set in the image)
'use strict';

function firstNonBlank(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/** A number 0 < rate <= 1, else 0 (no performance data). */
function sampleRate(value) {
  const rate = Number.parseFloat(String(value || '').trim());
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return Math.min(rate, 1);
}

/** Is this a Sentry DSN (https://<public key>@<host>/<project id>)? */
function isDsn(value) {
  let url;
  try {
    url = new URL(value);
  } catch (e) {
    if (e instanceof TypeError) return false; // not a URL at all
    throw e;
  }
  return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.username && !!url.hostname &&
    /^\/(?:.*\/)?\d+\/?$/.test(url.pathname);
}

function hostOf(value) {
  try {
    return new URL(value).hostname || '';
  } catch (e) {
    if (e instanceof TypeError) return '';
    throw e;
  }
}

/**
 * The UI's error reporting settings; dsn is '' when reporting is off.
 * @param {Record<string, string | undefined>} env process.env
 */
function errorReportingSettings(env) {
  let dsn = firstNonBlank(env.SENTRY_DSN_FRONTEND, env.SENTRY_DSN);
  const problems = [];
  if (/^(off|none)$/i.test(dsn)) dsn = '';
  if (dsn && !isDsn(dsn)) {
    problems.push('SENTRY_DSN_FRONTEND/SENTRY_DSN is not a Sentry DSN (https://<key>@<host>/<project id>): ' +
      'error reporting stays off');
    dsn = '';
  }
  const version = firstNonBlank(env.DSPACE_IPLWEB_VERSION, 'unknown');
  return {
    dsn,
    environment: firstNonBlank(env.SENTRY_ENVIRONMENT, 'production'),
    release: firstNonBlank(env.SENTRY_RELEASE, `dspace-iplweb@${version}`),
    tracesSampleRate: sampleRate(env.SENTRY_TRACES_SAMPLE_RATE),
    serverName: hostOf(env.DSPACE_PUBLIC_URL || ''),
    problems,
  };
}

module.exports = { errorReportingSettings, isDsn, sampleRate };

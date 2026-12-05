// Unit tests of the UI's error reporting: scrubbing of events and
// breadcrumbs, noise filters, settings from the environment.
// Run: cd images/frontend/error-reporting && npm ci && npm test
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  createRepeatFilter,
  DENY_URLS,
  IGNORE_ERRORS,
  isNoise,
  scrubBreadcrumb,
  scrubEvent,
  scrubQuery,
  scrubText,
  scrubUrl,
} from '../../overlay/src/app/iplweb-error-reporting/error-reporting.model';
import {
  errorReportingSettings,
  isDsn,
  sampleRate,
} from '../settings.js';

describe('scrubText', () => {
  it('removes e-mails, IP addresses, tokens and secrets', () => {
    assert.equal(scrubText('No account for jan.kowalski@uni.example.edu.pl'), 'No account for [email]');
    assert.equal(scrubText('from 203.0.113.9'), 'from [ip]');
    assert.equal(scrubText('Bearer abcdefghijklmnopqrstuvwxyz'), 'Bearer [redacted]');
    assert.equal(scrubText('jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig'), 'jwt [jwt]');
    assert.equal(scrubText('{"password":"x1","name":"n"}'), '{"password":"[redacted]","name":"n"}');
    assert.equal(scrubText('dsAuthInfo=%7B%22accessToken%22%7D; other=1'), 'dsAuthInfo=[redacted]; other=1');
  });
  it('keeps ordinary text and versions', () => {
    assert.equal(scrubText('Cannot read properties of undefined (reading \'id\')'),
      'Cannot read properties of undefined (reading \'id\')');
    assert.equal(scrubText('dspace-iplweb@0.1.0-dspace10.1'), 'dspace-iplweb@0.1.0-dspace10.1');
    assert.equal(scrubText(undefined), undefined);
    assert.equal(scrubText('access token: missing'), 'access token: missing');
  });
});

describe('scrubQuery / scrubUrl', () => {
  it('removes values of secret and personal parameters', () => {
    assert.equal(scrubQuery('query=x&token=abc&email=a%40b.pl&authentication-token=t&page=2'),
      'query=x&token=[redacted]&email=[redacted]&authentication-token=[redacted]&page=2');
  });
  it('removes user info, fragments and one-time tokens in the path', () => {
    assert.equal(scrubUrl('https://u:p@repo.example.org/register/abc123?code=1#x'),
      'https://repo.example.org/register/[redacted]?code=[redacted]');
    assert.equal(scrubUrl('/forgot/0f0e0d'), '/forgot/[redacted]');
    assert.equal(scrubUrl('/items/0b7e7c1e-1b2a-4c3d-9e8f-0a1b2c3d4e5f'), '/items/0b7e7c1e-1b2a-4c3d-9e8f-0a1b2c3d4e5f');
  });
});

describe('scrubEvent', () => {
  it('removes the user, cookies, bodies and private headers, scrubs the rest', () => {
    const event = {
      message: 'failed for ola@example.org',
      exception: { values: [{ type: 'TypeError', value: 'x is undefined for ola@example.org' }] },
      user: { ip_address: '{{auto}}', email: 'ola@example.org' },
      request: {
        url: 'https://repo.example.org/request-a-copy/abc?token=secret',
        cookies: { dsAuthInfo: 'x' },
        data: '{"password":"p"}',
        headers: { 'User-Agent': 'Firefox', Cookie: 'a=b', Referer: 'https://x/forgot/t', Authorization: 'Bearer x' },
        query_string: 'token=secret&q=1',
      },
      breadcrumbs: [
        { category: 'navigation', data: { from: '/register/tok1', to: '/home?email=a@b.pl' } },
        { category: 'console', message: 'login as jan@example.org' },
        { category: 'xhr', data: { url: '/server/api/authn/login?password=p', method: 'POST' } },
      ],
      extra: { note: 'ip 198.51.100.4' },
      tags: { component: 'browser' },
    };
    const result = scrubEvent(event);
    assert.ok(result);
    assert.equal(result.message, 'failed for [email]');
    assert.equal(result.exception?.values?.[0].value, 'x is undefined for [email]');
    assert.equal(result.user, undefined);
    assert.equal(result.request?.cookies, undefined);
    assert.equal(result.request?.data, undefined);
    assert.deepEqual(result.request?.headers, { 'User-Agent': 'Firefox' });
    assert.equal(result.request?.url, 'https://repo.example.org/request-a-copy/[redacted]?token=[redacted]');
    assert.equal(result.request?.query_string, 'token=[redacted]&q=1');
    assert.deepEqual(result.breadcrumbs?.[0].data, { from: '/register/[redacted]', to: '/home?email=[redacted]' });
    assert.equal(result.breadcrumbs?.[1].message, 'login as [email]');
    assert.equal(result.breadcrumbs?.[2].data?.url, '/server/api/authn/login?password=[redacted]');
    assert.equal(result.extra?.note, 'ip [ip]');
    assert.equal(result.tags?.component, 'browser');
  });
  it('drops client errors (HTTP 0 and 4xx) and keeps server errors', () => {
    assert.equal(scrubEvent({}, { originalException: { status: 404, message: 'Not Found' } }), null);
    assert.equal(scrubEvent({}, { originalException: { status: 0 } }), null);
    assert.equal(isNoise({ exception: { values: [{ value: 'Http failure response for /x: 401 Unauthorized' }] } }), true);
    assert.notEqual(scrubEvent({}, { originalException: { status: 500 } }), null);
    assert.notEqual(scrubEvent({}, { originalException: new Error('bug') }), null);
    assert.equal(isNoise({}, { originalException: Object.assign(new Error('x'), { code: 'ERR_HTTP_HEADERS_SENT' }) }),
      true);
  });
  it('scrubs breadcrumbs on their own', () => {
    assert.equal(scrubBreadcrumb({ message: 'user jan@x.org', data: { url: '/a?token=1' } }).data?.url,
      '/a?token=[redacted]');
  });
});

describe('createRepeatFilter', () => {
  it('lets the same error through once per window', () => {
    let time = 0;
    const isNew = createRepeatFilter(60000, 2, () => time);
    const error = (value: string) => ({ exception: { values: [{ type: 'Error', value }] } });
    assert.equal(isNew(error('a')), true);
    assert.equal(isNew(error('a')), false);
    assert.equal(isNew(error('b')), true);
    time = 60000;
    assert.equal(isNew(error('a')), true);
    assert.equal(isNew({ message: 'm' }), true);
    assert.equal(isNew(error('b')), true, 'forgotten: only 2 remembered');
  });
});

describe('noise lists', () => {
  const ignored = (message: string) =>
    IGNORE_ERRORS.some((p) => (typeof p === 'string' ? message.includes(p) : p.test(message)));
  it('ignores chunk loading after a deployment and browser quirks', () => {
    assert.ok(ignored('ChunkLoadError: Loading chunk 123 failed.'));
    assert.ok(ignored('Failed to fetch dynamically imported module: https://x/chunk-ABC.js'));
    assert.ok(ignored('ResizeObserver loop completed with undelivered notifications.'));
    assert.ok(!ignored('TypeError: Cannot read properties of undefined'));
  });
  it('denies browser extension scripts', () => {
    assert.ok(DENY_URLS.some((p) => p.test('chrome-extension://abcdef/content.js')));
    assert.ok(DENY_URLS.some((p) => p.test('moz-extension://1234/inject.js')));
    assert.ok(!DENY_URLS.some((p) => p.test('https://repo.example.org/main-ABC.js')));
  });
});

describe('settings from the environment', () => {
  it('is off without a DSN', () => {
    const s = errorReportingSettings({});
    assert.equal(s.dsn, '');
    assert.equal(s.environment, 'production');
    assert.equal(s.release, 'dspace-iplweb@unknown');
    assert.equal(s.tracesSampleRate, 0);
  });
  it('prefers the frontend DSN, falls back to SENTRY_DSN, can be switched off', () => {
    const env = {
      SENTRY_DSN: 'https://all@errors.example.org/1',
      SENTRY_DSN_FRONTEND: 'https://ui@errors.example.org/3',
      SENTRY_ENVIRONMENT: 'staging',
      SENTRY_TRACES_SAMPLE_RATE: '0.2',
      DSPACE_IPLWEB_VERSION: '0.1.0-dspace10.1',
      DSPACE_PUBLIC_URL: 'https://repo.example.org',
    };
    const s = errorReportingSettings(env);
    assert.equal(s.dsn, 'https://ui@errors.example.org/3');
    assert.equal(s.environment, 'staging');
    assert.equal(s.release, 'dspace-iplweb@0.1.0-dspace10.1');
    assert.equal(s.tracesSampleRate, 0.2);
    assert.equal(s.serverName, 'repo.example.org');
    assert.equal(errorReportingSettings({ SENTRY_DSN: 'https://all@errors.example.org/1' }).dsn,
      'https://all@errors.example.org/1');
    assert.equal(errorReportingSettings({ ...env, SENTRY_DSN_FRONTEND: 'off' }).dsn, '');
  });
  it('rejects values that are not DSNs', () => {
    const s = errorReportingSettings({ SENTRY_DSN: 'https://errors.example.org/' });
    assert.equal(s.dsn, '');
    assert.equal(s.problems.length, 1);
    assert.ok(isDsn('https://abc123@glitchtip.example.org/7'));
    assert.ok(isDsn('https://key@o1.ingest.sentry.io/4500000000000000'));
    assert.ok(isDsn('http://key@localhost:8000/2'));
    assert.ok(!isDsn('glitchtip.example.org'));
    assert.ok(!isDsn('ftp://key@host/1'));
    assert.ok(!isDsn('https://key@host/project'));
  });
  it('clamps the sample rate', () => {
    assert.equal(sampleRate('2'), 1);
    assert.equal(sampleRate('-1'), 0);
    assert.equal(sampleRate('abc'), 0);
  });
});

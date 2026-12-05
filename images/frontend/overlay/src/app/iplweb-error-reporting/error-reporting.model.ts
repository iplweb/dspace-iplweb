/**
 * dspace-iplweb: optional error reporting to Sentry/GlitchTip
 * (docs/error-reporting.md). What leaves the browser and the SSR server:
 * no personal data, no secrets, no expected noise. Dependency-free, shared
 * by the browser (sentry-browser.ts), the SSR server
 * (images/frontend/error-reporting/ssr/instrument.ts) and the unit tests.
 */

/** The `errorReporting` section of the UI configuration (written by apply-site.js from .env). */
export interface ErrorReportingConfig {
  /** DSN of the UI project; empty: reporting off (nothing is loaded). */
  dsn: string;
  environment: string;
  release: string;
  /** 0-1; 0: errors only, no performance data. */
  tracesSampleRate: number;
}

export const ERROR_REPORTING_DEFAULTS: ErrorReportingConfig = {
  dsn: '',
  environment: 'production',
  release: '',
  tracesSampleRate: 0,
};

export const REDACTED = '[redacted]';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const CREDENTIALS = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const IPV4 = /(?<![\d.])(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?![\d.])/g;
const SECRET_NAMES = 'password|passwd|pwd|passphrase|secret|[a-z_-]*token|api[-_]?key|apikey|session_id|jsessionid' +
  '|sessionid|ip_addr|remote_addr|dsauthinfo|authorization|cookie|ticket';
const SECRET_ASSIGNMENT = new RegExp(`\\b(${SECRET_NAMES})(\\s*=\\s*|:(?=\\S))(?!\\[redacted\\])[^\\s&,;:"'<>)]+`, 'gi');
const SECRET_JSON = new RegExp(`("(?:${SECRET_NAMES})"\\s*:\\s*)"[^"]*"`, 'gi');
const SECRET_QUERY_PARAM = new RegExp(
  `^(?:${SECRET_NAMES}|code|state|email|e-mail|mail|user|username|login|auth|.*-token|signature)$`, 'i');
/** UI routes whose next path segment is a one-time token (registration, password reset, request a copy). */
const TOKEN_PATH = /\/(register|forgot|validate-email|request-a-copy|access-by-token|email-change)\/[^/?#]+/g;
const DROPPED_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-forwarded-for',
  'x-real-ip', 'forwarded', 'x-xsrf-token', 'dspace-xsrf-token', 'x-correlation-id', 'x-referrer', 'referer']);

/** Messages of errors that are expected or not ours (Sentry `ignoreErrors`). */
export const IGNORE_ERRORS: (string | RegExp)[] = [
  // A new release was deployed while the page was open: old chunks are gone; reloading fixes it.
  /ChunkLoadError/,
  /Loading chunk [\w-]+ failed/,
  /Failed to fetch dynamically imported module/,
  /Importing a module script failed/,
  // Browser quirks.
  /ResizeObserver loop (limit exceeded|completed with undelivered notifications)/,
  /^Non-Error (promise rejection|exception) captured/,
  // The visitor went offline or navigated away.
  /^NetworkError when attempting to fetch resource/,
  /^Failed to fetch$/,
  /^Load failed$/,
  /AbortError/,
];

/** Scripts that are not ours (Sentry `denyUrls`): browser extensions and injected code. */
export const DENY_URLS: RegExp[] = [
  /^(chrome|moz|safari|safari-web|ms-browser)-extension:\/\//i,
  /^webkit-masked-url:/i,
  /\/extensions?\//i,
];

/** Text with e-mails, IP addresses, credentials and secret parameter values replaced. */
export function scrubText<T extends string | undefined | null>(text: T): T {
  if (!text) {
    return text;
  }
  return text
    .replace(SECRET_JSON, `$1"${REDACTED}"`)
    .replace(SECRET_ASSIGNMENT, `$1$2${REDACTED}`)
    .replace(CREDENTIALS, `$1 ${REDACTED}`)
    .replace(JWT, '[jwt]')
    .replace(EMAIL, '[email]')
    .replace(IPV4, '[ip]') as T;
}

/** A query string (without "?") with the values of secret or personal parameters removed. */
export function scrubQuery<T extends string | undefined | null>(query: T): T {
  if (!query) {
    return query;
  }
  return query.split('&').map((part) => {
    const eq = part.indexOf('=');
    if (eq < 0) {
      return scrubText(part);
    }
    const name = part.slice(0, eq);
    let decoded = name;
    try {
      decoded = decodeURIComponent(name);
    } catch (e) {
      if (!(e instanceof URIError)) {
        throw e;
      }
      // malformed escape: compare the raw name
    }
    return SECRET_QUERY_PARAM.test(decoded) ? `${name}=${REDACTED}` : `${name}=${scrubText(part.slice(eq + 1))}`;
  }).join('&') as T;
}

/** A URL (absolute or a path) without user info, fragment, path tokens and secret query values. */
export function scrubUrl<T extends string | undefined | null>(url: T): T {
  if (!url) {
    return url;
  }
  let result: string = url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@?#]*@/i, '$1');
  const hash = result.indexOf('#');
  if (hash >= 0) {
    result = result.slice(0, hash);
  }
  const question = result.indexOf('?');
  const path = (question < 0 ? result : result.slice(0, question)).replace(TOKEN_PATH, `/$1/${REDACTED}`);
  return (question < 0 ? scrubText(path) : `${scrubText(path)}?${scrubQuery(result.slice(question + 1))}`) as T;
}

/* Loose shapes of the Sentry JavaScript event and breadcrumb (no SDK import here). */
interface Frame { filename?: string; abs_path?: string }
interface ExceptionValue { type?: string; value?: string; stacktrace?: { frames?: Frame[] } }
export interface BreadcrumbLike {
  category?: string;
  message?: string;
  data?: Record<string, unknown>;
}
export interface EventLike {
  message?: string;
  transaction?: string;
  exception?: { values?: ExceptionValue[] };
  request?: {
    url?: string;
    query_string?: unknown;
    cookies?: unknown;
    data?: unknown;
    headers?: Record<string, string>;
    env?: unknown;
  };
  user?: unknown;
  breadcrumbs?: BreadcrumbLike[];
  extra?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
}
export interface HintLike { originalException?: unknown }

/** An HTTP status carried by the error (Angular HttpErrorResponse, DSpace RemoteData errors), if any. */
function statusOf(error: unknown): number | undefined {
  if (error && typeof error === 'object') {
    const status = (error as { status?: unknown; statusCode?: unknown }).status ??
      (error as { statusCode?: unknown }).statusCode;
    if (typeof status === 'number') {
      return status;
    }
  }
  return undefined;
}

/** Expected situations rather than bugs: client errors (HTTP 0 and 4xx), ERR_HTTP_HEADERS_SENT. */
export function isNoise(event: EventLike, hint?: HintLike): boolean {
  const error = hint?.originalException;
  const status = statusOf(error);
  if (status !== undefined && status < 500) {
    return true;
  }
  if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'ERR_HTTP_HEADERS_SENT') {
    return true;
  }
  const values = event.exception?.values ?? [];
  return values.some((v) => /^Http failure response for .*: (0|4\d\d) /.test(v.value ?? ''));
}

function scrubRecord(record: Record<string, unknown> | undefined): void {
  if (!record) {
    return;
  }
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string') {
      record[key] = /url|href|from|to|referr?er/i.test(key) ? scrubUrl(value) : scrubText(value);
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      scrubRecord(value as Record<string, unknown>);
    }
  }
}

/** beforeBreadcrumb: the breadcrumb (console line, click, navigation, HTTP call) without personal data. */
export function scrubBreadcrumb<B extends BreadcrumbLike>(breadcrumb: B): B {
  breadcrumb.message = scrubText(breadcrumb.message);
  scrubRecord(breadcrumb.data);
  return breadcrumb;
}

/** beforeSend / beforeSendTransaction: null (drop) for noise, else the event without personal data. */
export function scrubEvent<E extends EventLike>(event: E, hint?: HintLike): E | null {
  if (isNoise(event, hint)) {
    return null;
  }
  event.message = scrubText(event.message);
  event.transaction = scrubUrl(event.transaction);
  for (const value of event.exception?.values ?? []) {
    value.value = scrubText(value.value);
  }
  delete event.user;
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.env;
    event.request.url = scrubUrl(event.request.url);
    if (typeof event.request.query_string === 'string') {
      event.request.query_string = scrubQuery(event.request.query_string);
    } else if (event.request.query_string !== undefined) {
      delete event.request.query_string;
    }
    if (event.request.headers) {
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(event.request.headers)) {
        if (!DROPPED_HEADERS.has(name.toLowerCase())) {
          headers[name] = scrubText(value);
        }
      }
      event.request.headers = headers;
    }
  }
  for (const breadcrumb of event.breadcrumbs ?? []) {
    scrubBreadcrumb(breadcrumb);
  }
  scrubRecord(event.extra);
  scrubRecord(event.tags);
  return event;
}

/**
 * Drops repeats of the same error (type and message) within `windowMs`: a page
 * that retries a failing request, or every SSR render while the REST API is
 * down, would otherwise send the same report dozens of times a second.
 * At most `maxKeys` errors are remembered (oldest forgotten first).
 */
export function createRepeatFilter(windowMs = 60000, maxKeys = 200, now: () => number = Date.now):
  <E extends EventLike>(event: E) => boolean {
  const seen = new Map<string, number>();
  return (event) => {
    const exception = event.exception?.values?.[event.exception.values.length - 1];
    const key = exception ? `${exception.type}: ${exception.value}` : `message: ${event.message}`;
    const time = now();
    const last = seen.get(key);
    if (last !== undefined && time - last < windowMs) {
      return false;
    }
    seen.delete(key);
    seen.set(key, time);
    if (seen.size > maxKeys) {
      seen.delete(seen.keys().next().value as string);
    }
    return true;
  };
}

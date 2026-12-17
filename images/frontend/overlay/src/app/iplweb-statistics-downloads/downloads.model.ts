// dspace-iplweb file downloads report (docs/statistics-downloads.md): the logic that
// does not need Angular (dates, the report's address, its answer, the file
// name of an export), so it runs the same in the browser, in the SSR server
// and in the unit tests (images/frontend/statistics-downloads/test).
//
// The report comes from the backend (GET /api/iplweb/statistics/downloads,
// site administrators only): downloads of the files of every item in a
// period, from the statistics core, without bots. format=json gives the
// rows this page shows; csv and xlsx give the same rows as a file.

/** What the page asks for; also its URL parameters (bookmarkable). */
export interface DownloadsQuery {
  /** first day, YYYY-MM-DD */
  startDate: string;
  /** last day, YYYY-MM-DD (included) */
  endDate: string;
  /** community or collection UUID; null = the whole repository */
  scope: string | null;
  /** also files nobody downloaded in the period */
  zero: boolean;
}

export interface DownloadsRow {
  item: { id: string, handle: string | null, title: string, url: string | null };
  collection: string;
  bitstream: { id: string, name: string, format: string, deleted: boolean };
  downloads: number;
}

export interface DownloadsReport {
  startDate: string;
  endDate: string;
  scope: { id: string, name: string, type: string } | null;
  total: number;
  rows: DownloadsRow[];
}

export type DownloadsFormat = 'json' | 'csv' | 'xlsx';

/** The endpoint, below the REST API's /api. */
export const DOWNLOADS_ENDPOINT = '/iplweb/statistics/downloads';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** A real calendar day written YYYY-MM-DD (no 2027-02-30). */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** A local day as YYYY-MM-DD. */
export function isoDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The default period: 1 January of the current year to today. */
export function defaultRange(today: Date): { startDate: string, endDate: string } {
  return { startDate: `${today.getFullYear()}-01-01`, endDate: isoDay(today) };
}

/**
 * The query of the page's URL parameters; a missing or malformed value takes
 * its default (period: this year so far; scope: the whole repository).
 */
export function queryFromParams(params: Record<string, unknown>, today: Date): DownloadsQuery {
  const range = defaultRange(today);
  return {
    startDate: isIsoDate(params.from) ? params.from : range.startDate,
    endDate: isIsoDate(params.to) ? params.to : range.endDate,
    scope: isUuid(params.scope) ? params.scope.toLowerCase() : null,
    zero: params.zero === 'true' || params.zero === true,
  };
}

/** The URL parameters of a query (defaults left out, so the plain address means "this year"). */
export function paramsFromQuery(query: DownloadsQuery): Record<string, string | null> {
  return {
    from: query.startDate,
    to: query.endDate,
    scope: query.scope,
    zero: query.zero ? 'true' : null,
  };
}

/** The translation key (below iplweb.statistics-downloads.error.) of what is wrong with a query, or null. */
export function queryError(query: DownloadsQuery): string | null {
  if (!isIsoDate(query.startDate) || !isIsoDate(query.endDate)) {
    return 'date';
  }
  if (query.startDate > query.endDate) {
    return 'range';
  }
  return null;
}

/** The report's address: api is the REST API's base ending in /api. */
export function downloadsUrl(api: string, query: DownloadsQuery, format: DownloadsFormat, lang: string): string {
  const params = new URLSearchParams({ startDate: query.startDate, endDate: query.endDate });
  if (query.scope) {
    params.set('scope', query.scope);
  }
  if (query.zero) {
    params.set('zero', 'true');
  }
  params.set('format', format);
  if (/^[a-z]{2,3}$/.test(lang)) {
    params.set('lang', lang);
  }
  return `${api.replace(/\/+$/, '')}${DOWNLOADS_ENDPOINT}?${params}`;
}

/**
 * The file name of a Content-Disposition header (RFC 6266: filename* wins over
 * filename), without any directory part; the fallback when there is none.
 */
export function filenameFromDisposition(header: string | null | undefined, fallback: string): string {
  let name: string | null = null;
  const star = /filename\*\s*=\s*([^;]+)/i.exec(header ?? '');
  if (star) {
    const m = /^([\w-]+)'[^']*'(.*)$/.exec(star[1].trim().replace(/^"(.*)"$/, '$1'));
    if (m) {
      try {
        name = decodeURIComponent(m[2]);
      } catch (e) {
        if (!(e instanceof URIError)) {
          throw e;
        }
        // malformed escapes: try the plain filename parameter instead
      }
    }
  }
  if (name === null) {
    const plain = /(?:^|;)\s*filename\s*=\s*("((?:[^"\\]|\\.)*)"|[^;]+)/i.exec(header ?? '');
    if (plain) {
      name = plain[2] !== undefined ? plain[2].replace(/\\(.)/g, '$1') : plain[1].trim();
    }
  }
  name = ((name ?? '').split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f]/g, '').trim();
  return name && name !== '.' && name !== '..' ? name : fallback;
}

/** The fallback file name of an export (the server sends its own): downloads-2027-01-01-2027-12-31.xlsx */
export function exportName(query: DownloadsQuery, format: 'csv' | 'xlsx'): string {
  return `downloads-${query.startDate}-${query.endDate}.${format}`;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const count = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 ? v as number : 0);

/** Only http(s) and site-relative addresses become links. */
export function safeUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v) {
    return null;
  }
  return /^https?:\/\//i.test(v) || /^\/(?!\/)/.test(v) ? v : null;
}

/** The JSON answer as a report; null when it is not one. Rows that are not rows are left out. */
export function parseReport(body: unknown): DownloadsReport | null {
  const b = body as Record<string, any>;
  if (!b || typeof b !== 'object' || !Array.isArray(b.rows)) {
    return null;
  }
  const rows: DownloadsRow[] = [];
  for (const r of b.rows) {
    if (!r || typeof r !== 'object' || !r.item || !r.bitstream) {
      continue;
    }
    rows.push({
      item: {
        id: str(r.item.id), handle: strOrNull(r.item.handle), title: str(r.item.title), url: safeUrl(r.item.url),
      },
      collection: str(r.collection),
      bitstream: {
        id: str(r.bitstream.id), name: str(r.bitstream.name), format: str(r.bitstream.format), deleted: r.bitstream.deleted === true,
      },
      downloads: count(r.downloads),
    });
  }
  const scope = b.scope && typeof b.scope === 'object'
    ? { id: str(b.scope.id), name: str(b.scope.name), type: str(b.scope.type) }
    : null;
  return {
    startDate: str(b.startDate),
    endDate: str(b.endDate),
    scope,
    total: Number.isInteger(b.total) ? b.total : rows.reduce((sum, r) => sum + r.downloads, 0),
    rows,
  };
}

/**
 * The translation key (below iplweb.statistics-downloads.error.) of a failed
 * request's HTTP status: 401/403 not allowed, 400 bad query, 404 unknown
 * scope, anything else the server or the network.
 */
export function errorKey(status: number): string {
  if (status === 401 || status === 403) {
    return 'forbidden';
  }
  if (status === 400) {
    return 'bad-request';
  }
  if (status === 404) {
    return 'scope';
  }
  return 'server';
}

/** A scope choice of the form. */
export interface ScopeOption {
  id: string;
  name: string;
  type: 'community' | 'collection';
}

/** Communities first, then collections, each by name in the UI language. */
export function sortScopes(options: ScopeOption[], lang: string): ScopeOption[] {
  const order = { community: 0, collection: 1 };
  return [...options].sort((a, b) => order[a.type] - order[b.type] || a.name.localeCompare(b.name, lang));
}

/**
 * Where the statistics page of an object links to: the site and its
 * communities and collections have a report; items do not (null).
 */
export function linkQuery(type: string | null | undefined, uuid: string | null | undefined): Record<string, string> | null {
  if (type === 'site') {
    return {};
  }
  if ((type === 'community' || type === 'collection') && isUuid(uuid)) {
    return { scope: uuid };
  }
  return null;
}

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

/** One bucket of the time series: its first day (YYYY-MM-DD) and the downloads in it. */
export interface SeriesPoint {
  start: string;
  downloads: number;
}

export interface DownloadsReport {
  startDate: string;
  endDate: string;
  scope: { id: string, name: string, type: string } | null;
  total: number;
  rows: DownloadsRow[];
  /** with interval= in the request: downloads per day, week, month or year, empty buckets included */
  series: SeriesPoint[];
  /** the first download of the scope ever counted (YYYY-MM-DD), or null */
  firstDownload: string | null;
}

/** Buckets of the time series. */
export type Interval = 'day' | 'week' | 'month' | 'year';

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
export function downloadsUrl(api: string, query: DownloadsQuery, format: DownloadsFormat, lang: string,
                             interval: Interval | null = null): string {
  const params = new URLSearchParams({ startDate: query.startDate, endDate: query.endDate });
  if (query.scope) {
    params.set('scope', query.scope);
  }
  if (query.zero) {
    params.set('zero', 'true');
  }
  if (interval && format === 'json') {
    params.set('interval', interval);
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
  const series: SeriesPoint[] = [];
  for (const p of Array.isArray(b.series) ? b.series : []) {
    if (p && typeof p === 'object' && isIsoDate(p.start)) {
      series.push({ start: p.start, downloads: count(p.downloads) });
    }
  }
  const first = typeof b.firstDownload === 'string' ? b.firstDownload.slice(0, 10) : null;
  return {
    startDate: str(b.startDate),
    endDate: str(b.endDate),
    scope,
    total: Number.isInteger(b.total) ? b.total : rows.reduce((sum, r) => sum + r.downloads, 0),
    rows,
    series,
    firstDownload: isIsoDate(first) ? first : null,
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

/** A link of a statistics page to a downloads report: route, its query parameters, the text's key. */
export interface DownloadsLink {
  path: string;
  query: Record<string, string>;
  key: string;
}

/**
 * Where the statistics page of an object links to: the site, a community and
 * a collection to the report of that scope; an item to its downloads in time.
 */
export function linkTarget(type: string | null | undefined, uuid: string | null | undefined): DownloadsLink | null {
  if (type === 'site') {
    return { path: '/statistics/downloads', query: {}, key: 'iplweb.statistics-downloads.link' };
  }
  if ((type === 'community' || type === 'collection') && isUuid(uuid)) {
    return { path: '/statistics/downloads', query: { scope: uuid }, key: 'iplweb.statistics-downloads.link' };
  }
  if (type === 'item' && isUuid(uuid)) {
    return { path: itemPath(uuid), query: {}, key: 'iplweb.statistics-downloads.item.link' };
  }
  return null;
}

/** The address of an item's downloads page. */
export function itemPath(uuid: string): string {
  return `/statistics/downloads/items/${uuid.toLowerCase()}`;
}

// ---------------------------------------------------------------- pages of the table

/** Rows per page to choose from, and the default. */
export const PAGE_SIZES = [25, 50, 100];
export const DEFAULT_PAGE_SIZE = 50;

/** A page of the table: its rows, 1-based numbers of the first and last, the page count. */
export interface TablePage<T> {
  rows: T[];
  page: number;
  size: number;
  pages: number;
  first: number;
  last: number;
  count: number;
}

/** Page and size of the URL parameters (page 1 and the default size when missing or malformed). */
export function pagingFromParams(params: Record<string, unknown>): { page: number, size: number } {
  const size = Number(params.size);
  const page = Number(params.page);
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    size: PAGE_SIZES.includes(size) ? size : DEFAULT_PAGE_SIZE,
  };
}

/** One page of the rows; a page past the end shows the last one. */
export function pageOf<T>(rows: T[], page: number, size: number): TablePage<T> {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const slice = rows.slice((p - 1) * size, p * size);
  return {
    rows: slice, page: p, size, pages,
    first: slice.length ? (p - 1) * size + 1 : 0,
    last: (p - 1) * size + slice.length,
    count: rows.length,
  };
}

/**
 * Page numbers of the pager: the first, the last and two around the current
 * one; null where pages are left out ("…").
 */
export function pagerPages(page: number, pages: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 2) {
      out.push(n);
    } else if (out[out.length - 1] !== null) {
      out.push(null);
    }
  }
  return out;
}

// ------------------------------------------------------- an item's downloads in time

/** The periods of an item's page: last month, 3, 6 and 12 months, since the start. */
export const PRESETS = ['1m', '3m', '6m', '12m', 'all'] as const;
export type Preset = typeof PRESETS[number];

function utcDay(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function isoUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Days from start to end, both included. */
export function daysBetween(start: string, end: string): number {
  return Math.round((utcDay(end).getTime() - utcDay(start).getTime()) / 86400000) + 1;
}

/**
 * The period of a preset ending today: n months back, from the day after the
 * same day n months ago (12.11–11.12 for one month to 11.12); since the start:
 * from the first download or, without one, the day the item was added.
 */
export function presetRange(preset: Preset, today: Date, first: string | null): { startDate: string, endDate: string } {
  const endDate = isoDay(today);
  if (preset === 'all') {
    return { startDate: first && first <= endDate ? first : endDate, endDate };
  }
  const months = Number(preset.slice(0, -1));
  const end = utcDay(endDate);
  const day = end.getUTCDate();
  const back = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months, 1));
  // the same day n months ago, or the month's last day (31.03 - 1 month: 28/29.02)
  const lastDay = new Date(Date.UTC(back.getUTCFullYear(), back.getUTCMonth() + 1, 0)).getUTCDate();
  back.setUTCDate(Math.min(day, lastDay) + 1);
  return { startDate: isoUtc(back), endDate };
}

/** The preset a period is, if it is one (for the active button), else null. */
export function presetOf(startDate: string, endDate: string, today: Date, first: string | null): Preset | null {
  for (const p of PRESETS) {
    const r = presetRange(p, today, first);
    if (r.startDate === startDate && r.endDate === endDate) {
      return p;
    }
  }
  return null;
}

/** Buckets for a period: days up to 45 days, weeks up to 200, months up to 3 years, else years. */
export function intervalFor(startDate: string, endDate: string): Interval {
  const days = daysBetween(startDate, endDate);
  if (days <= 45) {
    return 'day';
  }
  if (days <= 200) {
    return 'week';
  }
  if (days <= 1096) {
    return 'month';
  }
  return 'year';
}

/** The query of an item page's URL parameters (period; without one the last 12 months). */
export function itemQueryFromParams(uuid: string, params: Record<string, unknown>, today: Date): DownloadsQuery {
  const range = presetRange('12m', today, null);
  return {
    startDate: isIsoDate(params.from) ? params.from : range.startDate,
    endDate: isIsoDate(params.to) ? params.to : range.endDate,
    scope: uuid.toLowerCase(),
    zero: true,
  };
}

/** A bar of the chart, in the SVG's units. */
export interface Bar {
  x: number;
  y: number;
  width: number;
  height: number;
  start: string;
  downloads: number;
  label: string;
  /** label shown under the axis (not for every bar when there are many) */
  tick: string | null;
}

/** The label of a bucket in the page's language. */
export function bucketLabel(start: string, interval: Interval, lang: string): string {
  const d = utcDay(start);
  const fmt = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString(lang, { timeZone: 'UTC', ...o });
  switch (interval) {
    case 'day':
    case 'week':
      return fmt({ day: 'numeric', month: 'numeric', year: 'numeric' });
    case 'month':
      return fmt({ month: 'short', year: 'numeric' });
    default:
      return String(d.getUTCFullYear());
  }
}

/** The short label under the axis. */
function tickLabel(start: string, interval: Interval, lang: string): string {
  const d = utcDay(start);
  const fmt = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString(lang, { timeZone: 'UTC', ...o });
  switch (interval) {
    case 'day':
    case 'week':
      return fmt({ day: 'numeric', month: 'numeric' });
    case 'month':
      return fmt({ month: 'short' }) + (d.getUTCMonth() === 0 ? ` ${d.getUTCFullYear()}` : '');
    default:
      return String(d.getUTCFullYear());
  }
}

/** A scale's top: a round number at or above the maximum (1, 2, 3, 4, 5, 6 or 8 × 10^n). */
export function niceMax(max: number): number {
  if (max <= 0) {
    return 1;
  }
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 3, 4, 5, 6, 8, 10]) {
    if (m * p >= max) {
      return m * p;
    }
  }
  return 10 * p;
}

/**
 * Bars of a series in a width × height area: equal slots with a gap, heights
 * against niceMax of the largest; at most about 12 tick labels.
 */
export function chartBars(series: SeriesPoint[], interval: Interval, lang: string, width: number, height: number): { bars: Bar[], max: number } {
  const max = niceMax(Math.max(0, ...series.map((p) => p.downloads)));
  const slot = series.length ? width / series.length : width;
  const gap = Math.min(4, slot * 0.2);
  const every = Math.max(1, Math.ceil(series.length / 12));
  const bars = series.map((p, i) => {
    const h = (p.downloads / max) * height;
    return {
      x: i * slot + gap / 2,
      y: height - h,
      width: Math.max(1, slot - gap),
      height: h,
      start: p.start,
      downloads: p.downloads,
      label: bucketLabel(p.start, interval, lang),
      tick: i % every === 0 ? tickLabel(p.start, interval, lang) : null,
    };
  });
  return { bars, max };
}

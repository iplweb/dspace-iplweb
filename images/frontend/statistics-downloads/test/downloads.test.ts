// Unit tests of the file downloads report logic (dates, the report's address,
// its answer, export file names, scopes, links of the statistics pages).
// Run: cd images/frontend/statistics-downloads && npm ci && npm test
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  defaultRange,
  downloadsUrl,
  errorKey,
  exportName,
  filenameFromDisposition,
  isIsoDate,
  bucketLabel,
  chartBars,
  daysBetween,
  intervalFor,
  itemQueryFromParams,
  linkTarget,
  niceMax,
  pageOf,
  pagerPages,
  pagingFromParams,
  presetOf,
  presetRange,
  paramsFromQuery,
  parseReport,
  queryError,
  queryFromParams,
  safeUrl,
  sortScopes,
} from '../../overlay/src/app/iplweb-statistics-downloads/downloads.model';

const UUID = '0f2c5a1e-1b2c-4d3e-8f90-123456789abc';
const TODAY = new Date(2027, 4, 9, 23, 30); // 9 May 2027, late evening local time

describe('dates', () => {
  it('accepts real days only', () => {
    assert.ok(isIsoDate('2027-02-28'));
    assert.ok(isIsoDate('2028-02-29'));
    assert.ok(!isIsoDate('2027-02-29'));
    assert.ok(!isIsoDate('2027-13-01'));
    assert.ok(!isIsoDate('27-01-01'));
    assert.ok(!isIsoDate('2027-01-01T00:00'));
    assert.ok(!isIsoDate(undefined));
  });

  it('defaults to this year so far, in local time', () => {
    assert.deepEqual(defaultRange(TODAY), { startDate: '2027-01-01', endDate: '2027-05-09' });
  });
});

describe('query of the URL', () => {
  it('takes valid parameters', () => {
    assert.deepEqual(queryFromParams({ from: '2026-01-01', to: '2026-12-31', scope: UUID.toUpperCase(), zero: 'true' }, TODAY), {
      startDate: '2026-01-01', endDate: '2026-12-31', scope: UUID, zero: true,
    });
  });

  it('replaces malformed values with defaults', () => {
    assert.deepEqual(queryFromParams({ from: '2026-02-30', to: 'x', scope: 'not-a-uuid', zero: '1' }, TODAY), {
      startDate: '2027-01-01', endDate: '2027-05-09', scope: null, zero: false,
    });
  });

  it('round-trips through the URL parameters', () => {
    const q = { startDate: '2026-01-01', endDate: '2026-06-30', scope: UUID, zero: false };
    const params = paramsFromQuery(q);
    assert.equal(params.zero, null);
    assert.deepEqual(queryFromParams(params as Record<string, unknown>, TODAY), q);
  });

  it('says what is wrong', () => {
    assert.equal(queryError({ startDate: '2026-01-01', endDate: '2026-12-31', scope: null, zero: false }), null);
    assert.equal(queryError({ startDate: '2026-01-01', endDate: '2026-01-01', scope: null, zero: false }), null);
    assert.equal(queryError({ startDate: '2026-12-31', endDate: '2026-01-01', scope: null, zero: false }), 'range');
    assert.equal(queryError({ startDate: '', endDate: '2026-01-01', scope: null, zero: false }), 'date');
  });
});

describe('address of the report', () => {
  it('follows the endpoint contract', () => {
    const url = new URL(downloadsUrl('https://repo.example/server/api/', {
      startDate: '2026-01-01', endDate: '2026-12-31', scope: UUID, zero: true,
    }, 'xlsx', 'pl'));
    assert.equal(url.pathname, '/server/api/iplweb/statistics/downloads');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      startDate: '2026-01-01', endDate: '2026-12-31', scope: UUID, zero: 'true', format: 'xlsx', lang: 'pl',
    });
  });

  it('leaves out the defaults and odd languages', () => {
    const url = new URL(downloadsUrl('https://repo.example/server/api', {
      startDate: '2026-01-01', endDate: '2026-12-31', scope: null, zero: false,
    }, 'json', 'pt-BR'));
    assert.deepEqual([...url.searchParams.keys()], ['startDate', 'endDate', 'format']);
  });
});

describe('file name of an export', () => {
  const fallback = 'downloads-2026-01-01-2026-12-31.xlsx';

  it('reads filename and prefers filename*', () => {
    assert.equal(filenameFromDisposition('attachment; filename="pobrania-2026.xlsx"', fallback), 'pobrania-2026.xlsx');
    assert.equal(filenameFromDisposition('attachment; filename=pobrania.csv', fallback), 'pobrania.csv');
    assert.equal(filenameFromDisposition(
      'attachment; filename="pobrania.xlsx"; filename*=UTF-8\'\'pobrania-%C5%82%C4%85cznie.xlsx', fallback), 'pobrania-łącznie.xlsx');
  });

  it('drops directories and falls back', () => {
    assert.equal(filenameFromDisposition('attachment; filename="../../etc/passwd"', fallback), 'passwd');
    assert.equal(filenameFromDisposition('attachment; filename*=UTF-8\'\'%E0%A4%A.xlsx', fallback), fallback);
    assert.equal(filenameFromDisposition('attachment', fallback), fallback);
    assert.equal(filenameFromDisposition(null, fallback), fallback);
    assert.equal(filenameFromDisposition('attachment; filename=".."', fallback), fallback);
  });

  it('has a fallback per format', () => {
    assert.equal(exportName({ startDate: '2026-01-01', endDate: '2026-12-31', scope: null, zero: false }, 'csv'),
      'downloads-2026-01-01-2026-12-31.csv');
  });
});

describe('answer of the report', () => {
  const row = {
    item: { id: UUID, handle: '123/45', title: 'Tytuł', url: 'https://repo.example/handle/123/45' },
    collection: 'Monografie',
    bitstream: { id: UUID, name: 'plik.pdf', format: 'Adobe PDF', deleted: false },
    downloads: 7,
  };

  it('keeps the rows', () => {
    const r = parseReport({ startDate: '2026-01-01', endDate: '2026-12-31', scope: null, total: 7, rows: [row] });
    assert.deepEqual(r?.rows, [row]);
    assert.equal(r?.total, 7);
    assert.equal(r?.scope, null);
  });

  it('cleans what is not a row and sums when total is missing', () => {
    const r = parseReport({
      rows: [row, null, { item: {} }, { ...row, downloads: -3, item: { ...row.item, url: 'javascript:alert(1)' } }],
    });
    assert.equal(r?.rows.length, 2);
    assert.equal(r?.rows[1].downloads, 0);
    assert.equal(r?.rows[1].item.url, null);
    assert.equal(r?.total, 7);
  });

  it('refuses what is not a report', () => {
    assert.equal(parseReport(null), null);
    assert.equal(parseReport({ message: 'x' }), null);
  });

  it('links only http(s) and site addresses', () => {
    assert.equal(safeUrl('/items/x'), '/items/x');
    assert.equal(safeUrl('//evil.example/x'), null);
    assert.equal(safeUrl('data:text/html,x'), null);
  });
});

describe('errors, scopes, links', () => {
  it('maps HTTP statuses', () => {
    assert.equal(errorKey(401), 'forbidden');
    assert.equal(errorKey(403), 'forbidden');
    assert.equal(errorKey(400), 'bad-request');
    assert.equal(errorKey(404), 'scope');
    assert.equal(errorKey(500), 'server');
    assert.equal(errorKey(0), 'server');
  });

  it('sorts communities before collections, by name', () => {
    const sorted = sortScopes([
      { id: '1', name: 'Zeszyty', type: 'collection' },
      { id: '2', name: 'Łódź', type: 'community' },
      { id: '3', name: 'Akty', type: 'collection' },
      { id: '4', name: 'Lublin', type: 'community' },
    ], 'pl');
    assert.deepEqual(sorted.map((s) => s.id), ['4', '2', '3', '1']);
  });

  it('links the site, communities and collections, not items', () => {
    assert.deepEqual(linkTarget('site', UUID), { path: '/statistics/downloads', query: {}, key: 'iplweb.statistics-downloads.link' });
    assert.deepEqual(linkTarget('collection', UUID)?.query, { scope: UUID });
    assert.deepEqual(linkTarget('community', UUID)?.query, { scope: UUID });
    assert.deepEqual(linkTarget('item', UUID.toUpperCase()), {
      path: `/statistics/downloads/items/${UUID}`, query: {}, key: 'iplweb.statistics-downloads.item.link',
    });
    assert.equal(linkTarget('collection', 'x'), null);
    assert.equal(linkTarget(undefined, undefined), null);
  });
});

describe('pages of the table', () => {
  const rows = Array.from({ length: 155 }, (_, i) => i + 1);

  it('reads page and size, with defaults', () => {
    assert.deepEqual(pagingFromParams({}), { page: 1, size: 50 });
    assert.deepEqual(pagingFromParams({ page: '3', size: '25' }), { page: 3, size: 25 });
    assert.deepEqual(pagingFromParams({ page: '0', size: '7' }), { page: 1, size: 50 });
    assert.deepEqual(pagingFromParams({ page: 'x', size: '100' }), { page: 1, size: 100 });
  });

  it('cuts a page, the last one past the end', () => {
    const p1 = pageOf(rows, 1, 50);
    assert.deepEqual([p1.first, p1.last, p1.count, p1.pages, p1.rows.length], [1, 50, 155, 4, 50]);
    const p4 = pageOf(rows, 4, 50);
    assert.deepEqual([p4.first, p4.last, p4.rows.length], [151, 155, 5]);
    assert.equal(pageOf(rows, 9, 50).page, 4);
    const empty = pageOf([], 1, 50);
    assert.deepEqual([empty.first, empty.last, empty.pages], [0, 0, 1]);
  });

  it('numbers the pager with gaps', () => {
    assert.deepEqual(pagerPages(1, 4), [1, 2, 3, 4]);
    assert.deepEqual(pagerPages(6, 12), [1, null, 4, 5, 6, 7, 8, null, 12]);
    assert.deepEqual(pagerPages(1, 1), [1]);
  });
});

describe('an item over time', () => {
  const today = new Date(2026, 11, 17, 22, 0); // 17 December 2026

  it('gives the preset periods ending today', () => {
    assert.deepEqual(presetRange('1m', today, null), { startDate: '2026-11-18', endDate: '2026-12-17' });
    assert.deepEqual(presetRange('3m', today, null), { startDate: '2026-09-18', endDate: '2026-12-17' });
    assert.deepEqual(presetRange('6m', today, null), { startDate: '2026-06-18', endDate: '2026-12-17' });
    assert.deepEqual(presetRange('12m', today, null), { startDate: '2025-12-18', endDate: '2026-12-17' });
    assert.deepEqual(presetRange('all', today, '2024-03-05'), { startDate: '2024-03-05', endDate: '2026-12-17' });
    assert.deepEqual(presetRange('all', today, null), { startDate: '2026-12-17', endDate: '2026-12-17' });
  });

  it('keeps month ends inside the month', () => {
    // 31 March - 1 month: from 1 March (28 February + 1 day)
    assert.deepEqual(presetRange('1m', new Date(2027, 2, 31), null), { startDate: '2027-03-01', endDate: '2027-03-31' });
  });

  it('recognises a preset period', () => {
    assert.equal(presetOf('2026-11-18', '2026-12-17', today, null), '1m');
    assert.equal(presetOf('2024-03-05', '2026-12-17', today, '2024-03-05'), 'all');
    assert.equal(presetOf('2026-01-01', '2026-12-17', today, null), null);
  });

  it('chooses the buckets from the length', () => {
    assert.equal(daysBetween('2026-01-01', '2026-01-01'), 1);
    assert.equal(daysBetween('2026-01-01', '2026-12-31'), 365);
    assert.equal(intervalFor('2026-11-18', '2026-12-17'), 'day');
    assert.equal(intervalFor('2026-09-18', '2026-12-17'), 'week');
    assert.equal(intervalFor('2025-12-18', '2026-12-17'), 'month');
    assert.equal(intervalFor('2020-01-01', '2026-12-17'), 'year');
  });

  it('reads the period of the URL, by default the last 12 months', () => {
    assert.deepEqual(itemQueryFromParams(UUID.toUpperCase(), {}, today),
      { startDate: '2025-12-18', endDate: '2026-12-17', scope: UUID, zero: true });
    assert.equal(itemQueryFromParams(UUID, { from: '2026-02-01', to: '2026-02-28' }, today).startDate, '2026-02-01');
  });

  it('reads the series and the first download', () => {
    const r = parseReport({
      rows: [], total: 3, firstDownload: '2025-04-02T10:00:00Z',
      series: [{ start: '2026-01-01', downloads: 2 }, { start: 'x', downloads: 9 }, { start: '2026-02-01', downloads: -1 }],
    });
    assert.deepEqual(r?.series, [{ start: '2026-01-01', downloads: 2 }, { start: '2026-02-01', downloads: 0 }]);
    assert.equal(r?.firstDownload, '2025-04-02');
    assert.deepEqual(parseReport({ rows: [] })?.series, []);
    assert.equal(parseReport({ rows: [] })?.firstDownload, null);
  });

  it('adds interval only to the JSON report', () => {
    const q = { startDate: '2026-01-01', endDate: '2026-12-31', scope: UUID, zero: true };
    assert.match(downloadsUrl('/server/api', q, 'json', 'pl', 'month'), /interval=month/);
    assert.doesNotMatch(downloadsUrl('/server/api', q, 'xlsx', 'pl', 'month'), /interval/);
  });

  it('draws bars against a round top', () => {
    assert.equal(niceMax(0), 1);
    assert.equal(niceMax(7), 8);
    assert.equal(niceMax(13), 20);
    assert.equal(niceMax(22), 30);
    assert.equal(niceMax(41), 50);
    assert.equal(niceMax(1234), 2000);
    const series = Array.from({ length: 24 }, (_, i) => ({ start: `20${25 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}-01`, downloads: i }));
    const { bars, max } = chartBars(series, 'month', 'pl', 240, 100);
    assert.equal(max, 30);
    assert.equal(bars.length, 24);
    assert.equal(bars[0].height, 0);
    assert.ok(Math.abs(bars[23].height - 76.67) < 0.01);
    assert.equal(bars.filter((b) => b.tick).length, 12);
    assert.equal(bars[0].tick, 'sty 2025');
  });

  it('labels buckets in the page language', () => {
    assert.equal(bucketLabel('2026-03-01', 'month', 'en'), 'Mar 2026');
    assert.equal(bucketLabel('2026-03-09', 'day', 'pl'), '9.03.2026');
    assert.equal(bucketLabel('2026-03-09', 'year', 'pl'), '2026');
  });
});

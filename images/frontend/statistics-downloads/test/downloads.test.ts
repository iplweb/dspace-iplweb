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
  linkQuery,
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
    assert.deepEqual(linkQuery('site', UUID), {});
    assert.deepEqual(linkQuery('collection', UUID), { scope: UUID });
    assert.deepEqual(linkQuery('community', UUID), { scope: UUID });
    assert.equal(linkQuery('item', UUID), null);
    assert.equal(linkQuery('collection', 'x'), null);
    assert.equal(linkQuery(undefined, undefined), null);
  });
});

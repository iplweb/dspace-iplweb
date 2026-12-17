# Usage statistics

DSpace records every view of an item page and every file download in its
statistics core (Solr `statistics`). Its own reports (`/statistics`, REST
`/api/statistics/usagereports`) cover the whole life of the repository: the
downloads of one item's files, never those of all files at once and never for a
chosen period, and nothing can be exported.

## File downloads

The stack adds a report of file downloads in a period, for site administrators:
one row per file (item title and address, owning collection, file name,
format, downloads), the most downloaded first, as JSON or as a file for Excel
(XLSX or CSV).

    GET /server/api/iplweb/statistics/downloads?startDate=2026-01-01&endDate=2026-12-31&format=xlsx

| Parameter | Values | Default |
|---|---|---|
| `startDate`, `endDate` | `YYYY-MM-DD`, both included: whole days in the time zone of `TZ` (`Europe/Warsaw`; DSpace itself counts in UTC) | 1 January of this year, today |
| `scope` | uuid of a community (with its sub-communities), a collection or an item (that item's files) | the whole repository |
| `zero` | `true`: also the files of the items in scope with no download in the period | only downloaded files |
| `interval` | `day`, `week`, `month`, `year`: also the downloads over time ([below](#downloads-over-time)) | none |
| `format` | `json`, `csv`, `xlsx` | `json` |
| `lang` | `pl`, `en`: header, sheet and file name of CSV and XLSX | from `Accept-Language`, else `en` |

What counts, as in DSpace's own *File downloads* report of an item: download
events of files in the ORIGINAL bundle (not thumbnails, extracted text or
licences), without bots (unless `solr-statistics.query.filter.isBot = false`).
A file or item deleted since keeps its row (name empty, `deleted: true`, "(usunięty)"
/ "(deleted)" in the files), so the period's total stays right.

Answers: anonymous `401`, a user who is not a site administrator `403`
(DSpace's usual error bodies); an invalid date, a start after the end or an
unknown `format` / `lang` / `interval`, or more than 1100 buckets of the
interval `400`, a `scope` that is no community, collection or item
`404`, both with a JSON body `{"status", "error", "message"}`.

JSON:

```json
{"startDate": "2026-01-01", "endDate": "2026-12-31", "scope": null, "total": 42,
 "rows": [{"item": {"id": "…", "handle": "123456789/7", "title": "…", "url": "https://…/items/…"},
           "collection": "Monografie",
           "bitstream": {"id": "…", "name": "monografia.pdf", "format": "Adobe PDF", "deleted": false},
           "downloads": 17}],
 "firstDownload": "2025-03-04"}
```

`scope` is `{"id", "name", "type"}` (type `community`, `collection` or `item`) when given.
`firstDownload` is the day of the earliest counted download in scope, whatever
the period (`null` when there is none), so a page can offer "since the start".

CSV: UTF-8 with a byte order mark, `;` between fields, CRLF line ends, so
Excel with Polish regional settings opens it by double-click; a text cell
starting with `=`, `+`, `-` or `@` gets a leading `'` (no formulas run on
opening). XLSX: one sheet, bold frozen header with a filter, downloads as
numbers, item addresses as links, a total row. Files are named
`pobrania-<start>_<end>.csv` / `downloads-<start>_<end>.xlsx`.

The pages of the two web interfaces that show this report and offer its files
call this endpoint with the administrator's session.

How it works: one pivot facet query of the statistics core (`owningItem` →
`id`, with the filters above and `owningComm` / `owningColl` for the scope),
then the names from the database. Code: `images/backend/overlay/dspace/modules/additions/.../pl/iplweb/dspace/statistics/`
(query, report, CSV/XLSX, tested in the image build by
`images/backend/test/DownloadsReportTest.java`) and the controller in
`images/backend/overlay/dspace/modules/server/.../pl/iplweb/dspace/rest/statistics/`.

### Downloads over time

With `interval` the JSON also has `series`: one bucket per day, week (ISO,
from Monday), month or year from `startDate` to `endDate`, buckets without
downloads included, in the same time zone as the days:

```json
"series": [{"start": "2026-01-01", "downloads": 0}, {"start": "2026-01-05", "downloads": 4}]
```

A bucket's `start` is its first calendar day, or `startDate` for a first
bucket that begins before the period (a week from Thursday 1 January starts
there, the next one on Monday 5 January). The rows and total are those of
the whole period, as without `interval`. XLSX gets a second sheet *Pobrania w
czasie* / *Downloads over time* (start, downloads); CSV is unchanged. At most
1100 buckets (e.g. days of three years): a longer period needs a longer
interval. With `scope` = an item this gives the item's downloads over time.

Counted in the same query as the rows: a range facet on the event time, with
Solr's `TZ` set to the report's time zone (months and summer time follow the
repository's calendar); `firstDownload` is one more query (the earliest event,
same filters, no period).

Limitation: a statistics core sharded by year (`usage-statistics.shardedByYear
= true`, `dspace stats-util -s`) is not supported: only the current core is
counted (the backend logs a warning). The stack does not shard.

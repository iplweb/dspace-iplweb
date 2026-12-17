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
| `scope` | uuid of a community (with its sub-communities) or a collection | the whole repository |
| `zero` | `true`: also the files of the items in scope with no download in the period | only downloaded files |
| `format` | `json`, `csv`, `xlsx` | `json` |
| `lang` | `pl`, `en`: header, sheet and file name of CSV and XLSX | from `Accept-Language`, else `en` |

What counts, as in DSpace's own *File downloads* report of an item: download
events of files in the ORIGINAL bundle (not thumbnails, extracted text or
licences), without bots (unless `solr-statistics.query.filter.isBot = false`).
A file or item deleted since keeps its row (name empty, `deleted: true`, "(usunięty)"
/ "(deleted)" in the files), so the period's total stays right.

Answers: anonymous `401`, a user who is not a site administrator `403`
(DSpace's usual error bodies); an invalid date, a start after the end or an
unknown `format` / `lang` `400`, a `scope` that is no community or collection
`404`, both with a JSON body `{"status", "error", "message"}`.

JSON:

```json
{"startDate": "2026-01-01", "endDate": "2026-12-31", "scope": null, "total": 42,
 "rows": [{"item": {"id": "…", "handle": "123456789/7", "title": "…", "url": "https://…/items/…"},
           "collection": "Monografie",
           "bitstream": {"id": "…", "name": "monografia.pdf", "format": "Adobe PDF", "deleted": false},
           "downloads": 17}]}
```

`scope` is `{"id", "name", "type"}` (type `community` or `collection`) when given.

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

Limitation: a statistics core sharded by year (`usage-statistics.shardedByYear
= true`, `dspace stats-util -s`) is not supported: only the current core is
counted (the backend logs a warning). The stack does not shard.

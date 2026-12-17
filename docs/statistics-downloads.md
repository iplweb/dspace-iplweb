# File downloads in a period

Standard DSpace shows the downloads of an item's files only on that item's
statistics page, counted since the repository started, and cannot export
them. This stack adds a report of **the downloads of every file in a chosen
period**, which administrators can save for Excel (XLSX) or as CSV: the
figures a publisher or a library reports each year.

![File downloads report](img/statistics-downloads.webp)

![The same report in dark mode](img/statistics-downloads-dark.webp)

## Using it

*Administration → File downloads*, or the link *File downloads in a period*
under the heading of the statistics pages of the repository, a community or a
collection (`/statistics/downloads`, site administrators only):

| Field | |
|---|---|
| From, To | the period, both days included (days in the server's time zone, `TZ`); by default 1 January of the current year to today |
| Scope | the whole repository, one community (with its sub-communities) or one collection; the link on a community's or collection's statistics page chooses it |
| Include files without downloads | also lists the files nobody downloaded in the period (with 0) |

*Show* lists one row per file: the item (linked), its collection, the file
name, its format and the number of downloads, with the total. *Download XLSX
(Excel)* and *Download CSV* save the same rows (the XLSX file also has the total). The address keeps the choices
(`/statistics/downloads?from=2027-01-01&to=2027-12-31&scope=<uuid>`), so a
report can be bookmarked.

What is counted is what DSpace counts as a download in its statistics core:
files of the items' *ORIGINAL* bundle (not thumbnails or extracted text),
without the visits DSpace recognises as search engine robots. A file deleted
since keeps its downloads, marked *file deleted*.

## Interfaces

Both web interfaces have the page: the Angular UI (this page; code in
`images/frontend/overlay/src/app/iplweb-statistics-downloads`, wired into
upstream's statistics routes, admin menu and statistics pages by
`images/frontend/statistics-downloads/build.js`) and
[dspace-plain](frontend.md). Both read the report from the backend:

```
GET /server/api/iplweb/statistics/downloads
    ?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
    [&scope=<community or collection uuid>] [&zero=true]
    [&format=json|csv|xlsx] [&lang=pl|en]
```

Site administrators only (401 without a login, 403 for others), 400 for bad
dates, 404 for an unknown scope. `json` is what the pages show; `csv` and
`xlsx` are sent as attachments with a file name. It is an addition: no
upstream endpoint, the statistics data or the database schema change.

## Tests

`cd images/frontend/statistics-downloads && npm ci && npm test`: the dates and
defaults, the report's address, the parsing of its answer, export file names,
scopes and the statistics pages' links (also in CI).

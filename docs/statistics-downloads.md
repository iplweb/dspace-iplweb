# File downloads in a period

Standard DSpace shows the downloads of an item's files only on that item's
statistics page, counted since the repository started, and cannot export
them. This stack adds a report of **the downloads of every file in a chosen
period**, which administrators can save for Excel (XLSX) or as CSV: the
figures a publisher or a library reports each year.

![File downloads report](img/statistics-downloads.webp)

![The same report in dark mode](img/statistics-downloads-dark.webp)

![One item's downloads over time](img/statistics-downloads-item.webp)

## Using it

*Administration → File downloads*, or the link *File downloads in a period*
under the heading of the statistics pages of the repository, a community or a
collection (`/statistics/downloads`, site administrators only):

| Field | |
|---|---|
| From, To | the period, both days included (days in the server's time zone, `TZ`); by default 1 January of the current year to today |
| Scope | the whole repository, one community (with its sub-communities) or one collection; the link on a community's or collection's statistics page chooses it |
| Include files without downloads | also lists the files nobody downloaded in the period (with 0) |

*Show* lists one row per file, the most downloaded first: the item, its
collection, the file name, its format and the number of downloads, with the
total. The table shows 50 files a page (25, 50 or 100 to choose; "Files 1–50
of 155" above it, pages below). On a wide screen the columns have fixed
widths, the title at most 40 % of the table, and long texts end with "…"
(the whole text shows on hover and is read by screen readers); on a phone
the table scrolls sideways. *Download XLSX (Excel)* and *Download CSV* save
all the rows, not just the page (the XLSX file also has the total). The
address keeps the choices
(`/statistics/downloads?from=2027-01-01&to=2027-12-31&scope=<uuid>&page=2`),
so a report can be bookmarked.

## One item over time

An item's title in the table opens **its downloads over time**
(`/statistics/downloads/items/<uuid>`, site administrators only; the small
arrow next to the title opens the item's own page). The statistics page of
an item links to it as well (*Downloads over time*, for administrators).

- Periods with one click: *Last month*, *3 months*, *6 months*, *Year*
  (each ending today) and *Since the start* (from the item's first counted
  download, or the day it was added when it has none), or any from–to. The
  table's period comes along from the report.
- A bar chart of the downloads per day (periods up to 45 days), per week
  (up to 200 days; weeks from Monday), per month (up to 3 years) or per year,
  empty days, weeks and months included. Drawn as SVG with the theme's
  colours, no chart library; the bars name their period and number on hover,
  and *Chart data as a table* below gives the same figures as a table.
- The item's files with their downloads in the period, files without
  downloads included, and the same as XLSX or CSV.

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
    [&scope=<community, collection or item uuid>] [&zero=true]
    [&interval=day|week|month|year] [&format=json|csv|xlsx] [&lang=pl|en]
```

With `interval` the JSON answer also has `series` (downloads per bucket,
empty ones included), which the item page draws; `firstDownload` is the
scope's first counted download.

Site administrators only (401 without a login, 403 for others), 400 for bad
dates, 404 for an unknown scope (community, collection or item). `json` is what the pages show; `csv` and
`xlsx` are sent as attachments with a file name. It is an addition: no
upstream endpoint, the statistics data or the database schema change.

## Tests

`cd images/frontend/statistics-downloads && npm ci && npm test`: the dates and
defaults, the report's address, the parsing of its answer (also the series),
export file names, scopes, the statistics pages' links, the table's pages,
the item page's periods and buckets, and the chart's bars (also in CI).

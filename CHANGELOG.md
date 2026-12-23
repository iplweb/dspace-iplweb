# Changelog

One version for the whole stack; every image of a release is tagged
`<version>-dspace<DSpace version>`. The section of a version becomes the notes of
its GitHub release (see [docs/releasing.md](docs/releasing.md)).

## [0.5.11] - 2026-12-23

### Added

- **Two-factor login** (dspace-plain, Angular and the REST API): users turn it
  on in their profile: an authenticator app (6-digit codes), security keys
  (WebAuthn/FIDO2) and ten recovery codes. Offered when `TWO_FACTOR_KEY` is set
  in `.env`; `make init` generates it, an existing installation adds it by hand
  (`openssl rand -hex 32`). An administrator can turn it off for somebody who
  lost the phone. Not in dspace-cli: an account with the second step cannot log
  in there with a password. See docs/two-factor.md.
- **MCP with dspace-plain**: the consent page recognises users logged in to
  dspace-plain, also through OIDC (before, they had to type a password, which
  such accounts do not have), and its login form asks for the second step of
  the two-factor login (dspace-mcp 0.5.0).

### Changed

- dspace-plain-frontend 0.1.40: the two-factor login; accessibility fixes from
  a test with the NVDA screen reader; no inline scripts, so its
  Content-Security-Policy is `script-src 'self'` without hashes; `CSP_EXTRA`
  for a directive the policy does not set keeps the site's own sources; a
  download the visitor stops is no longer reported as an error.

### Fixed

- With `FRONTEND=plain` the `CADDY_CSP_*_EXTRA` origins of `.env` had no
  effect: dspace-plain-frontend sends its own Content-Security-Policy, which
  the proxy does not override. They now reach it as its `CSP_EXTRA`, each
  directive only when set; `CSP_EXTRA` in `.env` adds more in plain's syntax.

## [0.5.10] - 2026-12-19

### Changed

- dspace-plain-frontend 0.1.37: the statistics maps can be zoomed and panned
  (buttons, ctrl/⌘ + mouse wheel, double click, two fingers;
  `STATISTICS_MAP_ZOOM=false` turns it off); zoomed in, the Poland view shows
  the county borders and the names of larger places from OpenStreetMap, served
  by the site itself. On `/statistics` the map takes the whole width, with the
  lists of the view shown and its most viewed items side by side below it. Also
  the accessibility fixes of the WCAG 2.1 AA audit of dspace-plain.

## [0.5.9] - 2026-12-19

### Changed

- dspace-plain-frontend 0.1.36: on `/statistics` the lists beside the map follow
  the view shown (Poland: voivodeships and Polish cities; Europe: European
  countries and cities; World: all), and below the map come the most viewed
  items with views from that view's countries. The statistics maps show the
  name and views of the place under the pointer (`STATISTICS_MAP_TOOLTIPS=false`
  turns this off).

### Added

- Handle server: a watchdog in its entrypoint restarts it after 6 failed health
  checks in a row (3 minutes; `HANDLE_WATCHDOG_FAILURES`, `_INTERVAL`, `_GRACE`,
  `0` = off). Docker only marked the container `unhealthy` and left a hung
  server as it was
  ([docs/handle-server.md](docs/handle-server.md#keeping-it-running)).

### Fixed

- `make adopt`: an old handle server that is set up for a real prefix but not
  running at the time of the report (crashed, or stopped by an update that
  moved `[dspace]` away) gets `HANDLE_SERVER_ENABLED=1` with a warning, instead
  of 0, which stopped the prefix from resolving after the move. Its systemd unit
  is disabled as well as stopped, so it cannot take port 2641 from the stack's
  server at the next boot.
- docs/handle-server.md: restore the handle server directory with the service
  stopped; one that found its directory empty generated new, unregistered keys.

## [0.5.8] - 2026-12-19

### Added

- `dspace-geoip-backfill` (backend): country, city and coordinates for usage
  statistics events recorded without them, e.g. those of a migrated
  installation that had no GeoIP database, so that the statistics maps and the
  country and city reports cover the whole history. Run by `scripts/import.sh`
  (and `make adopt`) after the statistics import
  ([docs/configuration.md](docs/configuration.md#usage-statistics-country-and-city-geoip)).

- Angular UI, file downloads report: pages of 25, 50 or 100 files, fixed
  columns with long texts cut ("…"), and an item's downloads over time
  (`/statistics/downloads/items/<uuid>`: last month, 3, 6, 12 months or since
  the start, a bar chart per day, week, month or year, its files, XLSX/CSV),
  linked from the report and from the item's statistics page
  ([docs/statistics-downloads.md](docs/statistics-downloads.md)).

### Fixed

- `scripts/import.sh` (and `make adopt`) writes the sitemaps again after the
  reindex: those written meanwhile listed only part of the repository until the
  nightly task.
- `make adopt`: the statistics export is checked per core (rows exported against
  documents in Solr). The old `solr-export-statistics` can exit without an error
  and write nothing for a core; such cores are now exported over HTTP, and an
  export still short stops the migration before anything changes.
- `make adopt` and `make adopt-verify` count the distinct usage events: when
  yearly statistics shards overlap (the same event in two cores), the new single
  core keeps one copy and the check no longer reports it as missing.

### Changed

- dspace-plain-frontend 0.1.35 (was 0.1.34): the repository's statistics page
  (`/statistics`) shows the map first, beside the countries and the cities,
  10 of each by default (25, 50 or all to choose); the form also shows views
  from Poland only, or leaves out chosen countries (e.g. a crawler's). The
  countries and cities come from one JSON facet query instead of a pivot over
  latitude and longitude (2 s instead of 19 s on 8.7 million events, where the
  page gave up after 3 s and showed no map); a slow answer finishes in the
  background for the next pages.

- Backend: search, facet and browse requests and the lists of collections,
  sub-communities, bundles, files and relationships use a read-only database
  context (upstream [PR 10076](https://github.com/DSpace/DSpace/pull/10076),
  approved, not yet merged; `images/backend/patches/10076-readonly-context-get.patch`).
  Pages of 100 results are several times faster, most of all for logged-in
  users. Answers are unchanged.

### Security

- Backend: tokens in registration and password reset e-mails and in
  request-a-copy links are made with `SecureRandom` instead of an MD5 of the
  time, a counter and `java.util.Random` (upstream
  [PR 12677](https://github.com/DSpace/DSpace/pull/12677), approved, not yet
  merged; `images/backend/patches/12677-securerandom-keys.patch`). Same length
  and format; tokens already sent keep working.

### Fixed

- Backend: an ImageMagick or Ghostscript run making a thumbnail is stopped
  after 5 minutes (`IMAGEMAGICK_TIMEOUT` in the container environment changes
  it), so one broken PDF no longer holds up `filter-media` for good; the file
  gets an error in the log and the next one is processed.

### Changed

- The Angular UI image is built with Angular's esbuild-based application
  builder instead of upstream's webpack configuration
  (`images/frontend/esbuild/`): the build step takes about 30 s instead of
  4 minutes and needs no larger Node heap (`NODE_OPTIONS` removed; 1.5 GB is
  enough, webpack needed over 3 GB). The pages, server-side rendering included,
  are the same; the browser files have other names, and the server is
  `dist/server/server.mjs`
  ([docs/upstream-differences.md](docs/upstream-differences.md#built-with-esbuild)).

## [0.5.7] - 2026-12-18

### Added

- **Descriptors of the National Library of Poland (DBN)** in the submission
  form: `SUBJECT_DBN=true` (off by default) adds `dc.subject.dbn` right after
  the subject keywords, suggesting the descriptors of the BN catalogue (about
  103 000 subject, form/genre and chronological ones, from data.bn.org.pl,
  CC0) best match first, also by the other forms of a heading and without
  Polish letters, and taking only those. The authors' free keywords stay as
  they are. The heading is stored without an authority key, so the *Subject*
  filter, the subject browse and OAI-PMH see it as any `dc.subject.*`: one more
  registry field, no schema change, no reindex. The list is refreshed with
  `scripts/dbn-vocabulary.py`
  ([docs/site.md](docs/site.md#descriptors-of-the-national-library-dbn)).
- dspace-plain-frontend 0.1.34 (was 0.1.33): the item page shows the
  descriptors in a row *Deskryptory BN* under the keywords, each a link to the
  search by subject, and `citation_keywords` lists them after the keywords.

## [0.5.6] - 2026-12-17

### Added

- **Downloads over time** in `GET /api/iplweb/statistics/downloads`:
  `interval=day|week|month|year` adds `series` (one bucket per interval of
  the period, zeros included) to the JSON and a second sheet to the XLSX;
  `scope` may also be an item; `firstDownload` gives the earliest counted
  download in scope ([docs/statistics.md](docs/statistics.md#downloads-over-time)).
  Answers without the new parameters are unchanged apart from the added
  `firstDownload` field.
- dspace-plain-frontend 0.1.33 (was 0.1.32): the file downloads page has pages
  (25/50/100 rows), titles and file names cut with an ellipsis, and links each
  item to its downloads over time (last month, 3 and 6 months, a year, since
  the start, own dates) with a bar chart, its files and XLSX/CSV; a
  "Statistics" group in the administration sidebar.

## [0.5.5] - 2026-12-17

### Added

- **File downloads for a period** (`GET /api/iplweb/statistics/downloads`,
  site administrators): downloads of every file between two dates, for the
  repository, a community or a collection, as JSON, CSV or XLSX for Excel
  ([docs/statistics.md](docs/statistics.md)). A new endpoint; the REST API of
  standard DSpace is unchanged.
- **File downloads page in both web interfaces** (`/statistics/downloads`,
  site administrators): period from–to, a community or collection, files
  without downloads on request, a table with the total, XLSX and CSV
  downloads; linked from the statistics pages and, in Angular, from the
  administration menu ([docs/statistics-downloads.md](docs/statistics-downloads.md)).
- dspace-plain-frontend 0.1.32 (was 0.1.31): the file downloads page.

## [0.5.4] - 2026-12-17

### Added

- dspace-plain-frontend 0.1.31 (was 0.1.27):
  - in the covers and cards views of search results a community or collection
    without a logo is a sheet of its own (primary colour, the home page cards'
    icon from `site/portal.json`, name, item count) instead of a book's
    generated title page (0.1.28);
  - an accessibility panel: light/dark, high contrast, text size, reading aids
    (0.1.29);
  - an uncaught error shows the site's error page instead of the bare
    "Internal error" (0.1.30);
  - the news editor keeps hidden items in `dspace.cms.news-hidden` (0.1.31,
    see *Fixed* below).

### Fixed

- dspace-plain-frontend 0.1.29: the item page's `citation_pdf_url` (Google
  Scholar) only names a PDF anyone can download.

- **Hidden news items were public** (security). "Hidden (only administrators
  see it)" kept an item off the pages, but it stayed in the public Site field
  `dspace.cms.news`, readable by anyone through
  `/server/api/core/sites`. Hidden items now live in their own Site field
  `dspace.cms.news-hidden`, which the REST API returns to site administrators
  only (`metadata.hide.dspace.cms.news-hidden` in `dspace.cfg`); hiding or
  showing an item moves it between the two fields in one request. Unlisted
  items (info pages) stay public. See docs/news.md#who-can-read-hidden-items.

- **Cronicle could run with the password `admin`** on a published port.
  Without `CRON_ADMIN_PASSWORD` at the first start, Cronicle's own `admin`
  kept the default password, and setting the variable later changed nothing.
  Now `CRON_ADMIN_PASSWORD` is applied at every start of the `cron`
  container, and without it the container refuses to start unless the direct
  port is bound to a loopback address (`CRON_BIND`, default `127.0.0.1`, now
  also passed to the container). See docs/cronicle.md#emergency-access.

### Changed

- **Text of files that are not public is kept out of search by default**
  (`TEXT_EXTRACTION_PUBLIC_ONLY` now defaults to `true`, also when unset):
  filter-media extracts text only from files anonymous visitors may download,
  and *derivative-access* removes the text of files that are not public and
  reindexes their items, so nobody finds an item by words of a file they may
  not open nor sees them quoted in search results. `false` keeps standard
  DSpace's behaviour. See docs/configuration.md#text-of-files-that-are-not-public.

### Upgrade notes

- Text of files that are not public: on an existing installation whose `.env`
  does not set `TEXT_EXTRACTION_PUBLIC_ONLY`, the first *derivative-access*
  run (every 5 minutes) after the upgrade removes the extracted text of every
  file that is not public and reindexes those items (item by item; an
  interrupted run is continued by the next one). Those items are then found by
  their metadata only. To keep the old behaviour, set
  `TEXT_EXTRACTION_PUBLIC_ONLY=false` in `.env` before `make up`. To see the
  effect first, on the running 0.5.1+ stack, before upgrading:
  `docker compose exec -T -e iplweb__P__text__D__extraction__P__public__D__only=true
  cron /dspace/bin/dspace dsrun pl.iplweb.dspace.mediafilter.DerivativeAccessSync --dry-run`.

- News: at its first start the new backend moves hidden items from
  `dspace.cms.news` to `dspace.cms.news-hidden` (log: `news: … hidden item(s)
  moved …`); nothing to do by hand. Items hidden before the upgrade were
  readable by anyone until then. dspace-plain's news editor needs its matching
  release to show and edit hidden items (docs/news.md#upgrading-from-053-or-earlier).

- Cronicle: an installation whose `.env` has an empty `CRON_ADMIN_PASSWORD`
  and `CRON_BIND` other than `127.x.x.x`/`::1` no longer starts the `cron`
  container: set the password (`openssl rand -hex 12`) and `make up`. A
  password changed in the Cronicle panel for `admin` is replaced by the one in
  `.env` at every start.

## [0.5.3] - 2026-12-17

### Added

- dspace-plain-frontend 0.1.27 (was 0.1.26): the DSpace version in the
  footer's DSpace link (below); the header search opens as a panel over the
  page, in the form-field colours, with a hint about the `/` key.
- **Versions in the footer** of the Angular frontend too, and the DSpace
  version in both: "oprogramowanie DSpace 10.2 copyright © 2002-… LYRASIS
  wraz z poprawkami dspace-iplweb 0.5.3" ("DSpace software 10.2 … with
  dspace-iplweb 0.5.3 improvements"). On by default, as in dspace-plain;
  `CREDIT_VERSIONS=0` in `.env` leaves them out (`make up`). The Angular
  image passes its versions to the UI configuration at start
  (`footerVersions` in `config.prod.yml`); plain gets `DSPACE_VERSION`
  (`make check-version` keeps it equal to the Makefile's). "Insert the
  standard bar" in *Site texts* includes the versions. See
  docs/frontend.md#versions-in-the-footer.

## [0.5.2] - 2026-12-17

### Added

- dspace-plain-frontend 0.1.26 (was 0.1.25): with `nav.search: false` a
  magnifier in the header (and the `/` key) opens the search box.

### Fixed

- **Choosing a field in the hierarchical browse finds its items**
  (`/browse/dyscypliny`, srsc too): ticking *Dziedzina nauk humanistycznych*
  found nothing, only its disciplines (*historia*) found items. DSpace's
  *Subject* filter leaves the first level of a stored path out of the index
  (`skipFirstNodeLevel`), so the filter on a node with children had nothing to
  match. The new backend patch `hierarchical-ancestors-keyword.patch` also
  indexes the ancestors of every path; the sidebar facet is unchanged.
  **Needs a reindex** (`make dspace ARGS='index-discovery -b'`): items indexed
  before stay unfound by their field until then.

- *derivative-access* stopped after the first item it changed
  (`LazyInitializationException`: the item was uncached after its commit had
  ended the database session), so a run with several items to bring into step
  failed and changed one item per run. The live test now changes two items in
  one run.

## [0.5.1] - 2026-12-17

### Added

- **Author suggestions from BPP and ORCID** in the submission form
  (`AUTHOR_SUGGEST=bpp,orcid`, off by default): while an author or editor is
  typed, the institution's people from the BPP bibliography (`BPP_URL`; by
  default employees only, `AUTHOR_SUGGEST_BPP_AUTHORS=all` for every author)
  and people from the ORCID registry (with an ORCID public API client:
  `AUTHOR_SUGGEST_ORCID_CLIENT_ID`, `_SECRET`) are offered; the chosen one is
  stored with its key (`bpp:<id>|orcid:<iD>`, `orcid:<iD>`), anything else as
  typed. A new authority source in the overlay (`IplwebAuthor`); turns
  `AUTHOR_AUTHORITY_KEYS` on. docs/configuration.md#author-suggestions-bpp-and-orcid
- **Derivatives follow the access of their file** (DSpace issues 11017,
  13525): the new Cronicle task *derivative-access* (every 5 minutes) gives
  thumbnails made by filter-media the access of their file again after an
  editor hides it or makes it public; covers uploaded by hand are never
  touched. With `TEXT_EXTRACTION_PUBLIC_ONLY=true` (off by default)
  filter-media extracts text for search only from files anonymous visitors
  may download, and the task removes the text of files that are not public
  (whatever the access of the text itself) and reindexes the item, so search
  and hit highlighting do not show it. A file made public again gets its text
  at the next filter-media (01:00). Incremental: one database query per run,
  items are loaded only when something is out of step. An existing
  installation gets the task at the first start of the new cron image
  (tasks new in a release are now added once, see
  [docs/cronicle.md](docs/cronicle.md#tasks-added-by-an-upgrade)). See
  [docs/configuration.md](docs/configuration.md#text-of-files-that-are-not-public).

- **Google Search Console verification file** from `GOOGLE_SITE_VERIFICATION`
  (e.g. `google0123abcd.html`): the proxy answers that one address with the
  content Google expects, nothing is written to disk. See
  [docs/configuration.md](docs/configuration.md#google-search-console).

- **MCP without login** (dspace-mcp 0.4.0, `MCP_VERSION` default): with
  `MCP_PUBLIC=true` AI clients can connect to `/mcp/public` without a DSpace
  account. Read only (`search`, `get_item`, `browse`, `get_full_text`), every
  DSpace call anonymous, so only public content is visible; rate limited per
  address and in total (`MCP_RATE_PUBLIC`, `MCP_RATE_PUBLIC_TOTAL`). Off by
  default; in the configurator under *MCP*. `/mcp` with login is unchanged.
  See [docs/mcp.md](docs/mcp.md#public-access-without-login).

### Changed

- MCP `get_full_text` gives extracted text only to who may download the file it
  was extracted from (dspace-mcp 0.4.0). A file restricted after `filter-media`
  had run no longer shows through its text.
- dspace-plain-frontend 0.1.25 (was 0.1.23): author suggestions in the
  submission form (0.1.24); access types of a file (open access, lease,
  embargo, administrator only) shown with labels in the interface language;
  the submitter on the reviewers' task cards also for reviewers who are not
  administrators (taken from the search index, which they may already see).

## [0.5.0] - 2026-12-16

### Changed

- **DSpace 10.2** (was 10.1), backend and Angular UI: bug and security fixes
  of the 10.x line (backend: 341 commits; UI: 244). Among them: X-Forwarded-*
  headers are applied only from trusted proxies (`proxies.trusted.ipranges`,
  which the stack sets to its network, now also as CIDR), Solr queries are
  escaped and reject local params, Shibboleth and OIDC endpoints answer only
  when enabled, ORCID and OIDC logins require a verified e-mail address,
  hardened Process, QA event, workspace item, item template, version and
  registration endpoints, linear ReDoS-prone regular expressions, LDAP
  `starttls` and `search_scope` honoured again, CC licences from a local CSV
  instead of the retired Creative Commons API, the OAI-PMH response cache off
  by default, ORCID iDs in OpenAIRE v4 records, sitemaps with last-modified
  dates. No database migration, no Solr schema change: no reindex needed, and
  the database still runs on a standard 10.1.
- **Upgrade note for Microsoft 365 (Entra ID) logins:** DSpace 10.2 refuses an
  OIDC login unless the user info has `email_verified = true`, which Entra ID
  does not send. Set `authentication-oidc.login.disable-email-verified = true`
  (configurator *Login and accounts*, or
  `authentication__D__oidc__P__login__P__disable__D__email__D__verified=true`
  in `.env`) before upgrading, or nobody can log in with Microsoft 365.
- Site texts: as in DSpace 10.2, `homePage.editHomeHeader` and
  `homePage.editHomeNews` set to `false` take those two fields off the page.
- Proxy: requests to `/server` carry `X-Forwarded-Port` when the public
  address has a port (e.g. `http://localhost:8088`): DSpace 10.2 ignores a
  port in `X-Forwarded-Host`, so the REST API's links lost it. Default ports
  (443, 80) are unaffected.
- Backend patches rebased onto `dspace-10.2`; `oidc-login-error-redirect.patch`
  keeps only our reasons (10.2 has the redirect), the OpenAIRE v4 crosswalk's
  language mapping covers 10.2's `en_US` fix.

### Fixed

- A failed OIDC login (e.g. Microsoft 365 without a mailbox) no longer leaves
  the visitor on the REST API's bare "Whitelabel Error Page" (status 401):
  the backend redirects to the front end's `/error?status=401&code=oidc.<reason>`,
  as DSpace 10.2 does, and names more reasons than upstream: `oidc.email-missing`,
  `oidc.account-disabled`, `oidc.registration-disabled`, otherwise
  `oidc.generic-error`. Both front ends show their texts (English and
  Polish; Angular through `images/frontend/i18n`). `POST /server/api/authn/login` is unchanged
  (docs/upstream-differences.md#failed-oidc-login-on-the-uis-error-page).

## [0.4.11] - 2026-12-16

### Added

- Cards view of search results (dspace-plain): `SEARCH_VIEWS` knows `cards`,
  horizontal cards with the whole cover on a small A4 sheet beside the title,
  up to three authors, year · publisher and the abstract (faded out after five
  lines), two columns where there is room, the whole card the link. Default
  `list,cards,grid,covers`; the configurator (*Search*) offers sets with and
  without it, e.g. `list,cards,covers` without the grid
  (docs/frontend.md#views-of-search-results). A `.env` that names
  `SEARCH_VIEWS` keeps its list: add `cards` to get the new view.
- Angular UI: the profile page (`/profile`) shows the user's groups as a
  table of roles (where, role, what it allows) with a text search and
  filters by place and role, instead of `COLLECTION_<uuid>_…` group names,
  20 per page; as dspace-plain-frontend does since 0.1.16. Written for
  upstream dspace-angular ([PR 6706](https://github.com/DSpace/dspace-angular/pull/6706)), applied as `images/frontend/patches/6706-profile-groups-table.patch`.
- Angular UI: the group lists of Access Control (Groups, a person's groups,
  subgroups, the group picker of resource policies) and the group edit page
  show role groups by role and collection or community ("Final editor —
  Theses"); the generated group name moves below the id, and both can be
  copied with a button shown on hover. Written for upstream
  ([PR 6707](https://github.com/DSpace/dspace-angular/pull/6707)), applied as `images/frontend/patches/6707-role-names-in-access-control.patch`.
- Angular UI: the Groups page opens on a tree of the groups by community and
  collection; the second view is a flat list with each group's place. Both
  have filters by uuid or group name and by role or place, the latter with
  suggestions as you type. They replace the paged list with one search field.
  Written for upstream ([PR 6708](https://github.com/DSpace/dspace-angular/pull/6708)), applied as
  `images/frontend/patches/6708-role-tree-on-groups-page.patch`.

### Changed

- dspace-plain-frontend 0.1.23 (was 0.1.21): the cards view (0.1.23); after a
  failed OIDC login its `/error` page names the reason and offers *Log in
  again* (0.1.22).

## [0.4.10] - 2026-12-16

### Added

- Views of search results (dspace-plain): a covers view, the whole covers on
  A4 sheets with 2 to 5 in a row of the visitor's choice; `SEARCH_VIEWS`
  (default `list,grid,covers`, the first the default view), `COVERS_COLUMNS`
  (default `2-5`) and `COVERS_COLUMNS_DEFAULT` (default `4`) in `.env` and in
  the configurator (*Search*), passed to plain; a change recreates plain only.
  The grid shows the whole thumbnail too and its whole card is the link
  (docs/frontend.md#views-of-search-results).

### Changed

- dspace-plain-frontend 0.1.21 (was 0.1.20): the covers view and the columns
  switch; grid cards of equal height with the whole thumbnail, clickable
  anywhere, without the *View* button.

## [0.4.9] - 2026-12-16

### Changed

- dspace-plain-frontend 0.1.20 (was 0.1.19): the licence of an item has its
  own *Licence* tab in item editing, next to *Metadata*, instead of a box above
  the metadata table: radio buttons, its own *Save*, which replaces
  `dc.rights` and `dc.rights.uri` or adds them to an item without them; the
  *Metadata* tab is the raw table again.

## [0.4.8] - 2026-12-15

### Added

- Licence in the stock submission form: *Licence* and *Licence URL*
  (`dc.rights`, `dc.rights.uri`), one row at the end of `traditionalpagetwo`,
  Polish labels and hints. With `FRONTEND=plain` they are one choice from a
  licence list, which sets both; dspace-angular shows two text boxes.
  Optional, no stored data changes, no reindex. Installations with their own
  `site/dspace-config/submission-forms.xml` keep it; the XML to add is in
  [docs/site.md](docs/site.md#submission-forms-fields-for-published-works).

### Changed

- dspace-plain-frontend 0.1.19 (was 0.1.16): *Licence* in the *Metadata* tab
  of item editing, one choice from a list (CC BY … BY-NC-ND 4.0, CC BY-NC-ND
  3.0 PL, CC0, "All rights reserved", none) that sets `dc.rights` and
  `dc.rights.uri` together, the same field in the submission form, list
  replaceable with `LICENSES_FILE` (0.1.19); editors (`dc.contributor.editor`)
  on item pages as *Redakcja* / *Editors* under the authors or in their place,
  "(red.)" on result cards, `ED` in RIS (0.1.18); a language version of a news
  item can have its own address (0.1.17).

## [0.4.7] - 2026-12-15

### Fixed

- OAI-PMH `oai_openaire` (`/server/oai/openaire4`): records valid against the
  OpenAIRE Guidelines for Literature Repositories v4 schema. Editors and other
  text contributors get their `contributorType` (upstream's records of every
  item with an editor failed validation); an edited work without authors has
  its editors as creators; the item's own DOI and a book's ISBN are
  `alternateIdentifier`s instead of `relatedIdentifier IsPartOf`; languages in
  ISO 639-3 (`pol` instead of `pl`); `oaire.version` written as
  `oaire:version` with its COAR URI. Checked at build time against the
  OpenAIRE schema. After upgrading: `make dspace ARGS='oai import -c'`.
- OAI-PMH Identify: `earliestDatestamp` is the earliest `dc.date.available` or
  `dc.date.accessioned` instead of the current time in a repository without
  `dc.date.available` (DSpace 7 and later no longer set it on deposit).

### Changed

- Cron: the default *oai import* runs every hour (at :20) instead of daily at
  3:00, so new and edited items reach OAI-PMH within the hour. Only new
  installations get it; in an existing one change the task's schedule in the
  Cronicle panel.

## [0.4.6] - 2026-12-15

### Changed

- dspace-plain-frontend 0.1.16 (was 0.1.15): on the profile page
  (`/profile`) the groups of a collection or community read as the role and
  the collection's name, linked ("Redaktorzy (akceptacja, odrzucenie,
  poprawa metadanych) — kolekcja Monografie") instead of
  `COLLECTION_<uuid>_WORKFLOW_ROLE_editor`; Polish for the texts
  dspace-angular's translation leaves in English ("The submission is
  invalid, check missing fields", "Save and return", the import dialogs…);
  the user menu's "Log out" in the menu's colours.

## [0.4.5] - 2026-12-15

### Added

- Home page editor (dspace-plain's portal, Admin > Home page): every part of
  the home page as a form, texts in Polish and English, the collection cards
  with icons and order, the counters with own labels and minimums; a live
  preview of the draft; publishing to the Site (`dspace.cms.portal`) shows at
  once, without a restart; earlier versions kept (`dspace.cms.portal-history`)
  and can be restored. `site/portal.json` stays the default while nothing is
  published.
- More counters on the portal home page: people online now (counted in
  plain's memory, no cookies, nothing stored), downloads and item views (this
  year and in total, from the statistics Solr: `PORTAL_SOLR`), new items this
  year and in the last 30 days, number of collections.
- Metadata fields `dspace.cms.portal` and `dspace.cms.portal-history`
  (`iplweb-cms-types.xml`, loaded at start: existing installations get them on
  upgrade).
- "Temporarily unavailable" page: while the web interface does not answer
  (502/503/504 from it), the proxy answers its pages (GET/HEAD) with a short
  Polish and English apology, status 503, `Retry-After: 120` and
  `Cache-Control: no-store`, instead of Caddy's empty 502. Default page
  `proxy/maintenance/maintenance.html`; `site/maintenance.html` replaces it
  (self-contained HTML: the interface that would serve its styles and images
  is down). `/server` (REST, OAI-PMH), `/mcp`, `/cronicle` and other methods
  keep the plain error. The proxy now mounts `site/` read-only. See
  docs/site.md#temporarily-unavailable-page.

### Fixed

- The sitemaps that robots.txt points at (`/server/sitemaps/sitemap_index.xml`)
  answered 404 after every upgrade until the nightly run at 01:15: they lived
  inside the backend container, which an upgrade recreates. They are now on a
  volume (`sitemaps`), and the backend makes them once at start when there
  are none yet (a new installation, the first start after this upgrade).

### Changed

- dspace-plain-frontend 0.1.15 (was 0.1.11): the home page editor
  (`PORTAL_EDITOR`, `content` for the content only), more counters; browsing
  by date: a year shows that year only, the "from–to" lists offer the years
  that have items (also the Date filter of the search); and the changes of
  0.1.12 and 0.1.13.

## [0.4.4] - 2026-12-15

### Added

- Versions in the footer credit (dspace-plain): "with dspace-iplweb 0.4.3
  improvements and the dspace-plain 0.1.10 front end". On by default;
  `CREDIT_VERSIONS=0` in `.env` leaves them out. The plain service gets the
  stack's version as `DSPACE_IPLWEB_VERSION` (`make check-version` keeps it
  equal to `VERSION`). See docs/frontend.md#versions-in-the-footer.

### Changed

- dspace-plain-frontend 0.1.11.

## [0.4.3] - 2026-12-15

### Added

- Text of the OIDC login button (dspace-plain): `LOGIN_LABEL_OIDC`, e.g.
  `pl=Zaloguj przez Microsoft 365|en=Log in with Microsoft 365`, replaces
  standard DSpace's "Log in with OIDC" on the login page and in the header
  menu; empty (default) keeps it. Configurator *Accounts*; passed to the plain
  service, which `make up` recreates. See
  docs/frontend.md#text-of-the-oidc-login-button.
- Phone menu (dspace-plain's `iplweb-portal`): `"phone": "menu"` in the `nav`
  part of `site/portal.json` makes the header on a phone (below 768 px) one
  row with a search button and a menu button; the menu holds search, the
  navigation, login and the top bar's tools, and works without JavaScript.
  Default `"stack"`, as before.

### Fixed

- The OIDC/SAML login button in the header's login menu (dspace-plain,
  iplweb theme) was dark blue on dark blue in light mode, so its text could
  not be read; it now has the button's own text colour in both modes.

### Changed

- dspace-plain-frontend 0.1.10.

## [0.4.2] - 2026-12-15

### Added

- Order of community and collection pages (dspace-plain):
  `COLLECTION_SORT=dc.date.issued,DESC` lists their items by publication
  date, newest first, when the visitor has not chosen an order; any sort
  option of the discovery configuration works (e.g. `dc.title,ASC`). Default
  `dc.date.accessioned,DESC` (date added), as before. The page's sort menu
  shows it and still changes it. Configurator *Search*; passed to the plain
  service, which `make up` recreates. See
  docs/frontend.md#order-of-community-and-collection-pages.
- Collections as the home page's cards (dspace-plain's `iplweb-portal`):
  `"show": "collections"` in the `communities` part of `site/portal.json`
  shows the collections of the top communities instead of the communities
  (a repository with one community, e.g. a university press), `"auto"` does
  so when there is exactly one top community; `"order"` puts named
  collections first, and the banner's "Search in:" offers the same
  collections. Default `"communities"`, as before.

### Fixed

- The portal home page (`iplweb-portal`) shows the counters "items in the
  repository" and "items with full text" and the item count of a community
  card again: they were read from a part of DSpace's search answer that
  DSpace does not send, so they were left out.

### Changed

- dspace-plain-frontend 0.1.9.

## [0.4.1] - 2026-12-15

### Added

- Abstracts in result lists can be left out (dspace-plain):
  `HIDE_RESULT_ABSTRACTS=collections` (not on community and collection pages)
  or `all` (not in any result list: search, browse, home page); default `off`
  shows them as before. Item pages keep the abstract. Configurator
  *Appearance*; passed to the plain service, which `make up` recreates. See
  docs/frontend.md#abstracts-in-result-lists.
- Handles internal only: `HANDLE_INTERNAL_ONLY=1` (default `0`, configurator
  *Identifiers*) for repositories that cite their works by DOI. The plain
  frontend gets it and shows no handle to visitors or editors (item, full
  record, community and collection pages, citation export, share buttons,
  Signposting `cite-as` in the pages, edit screens); items are cited by DOI,
  else by `/items/<uuid>`, and old `/handle/…` links still redirect. The backend's `site-env.sh` turns
  it into `iplweb.handle.internal-only` (added to
  `message.templates.allowed-config`), and the Polish e-mails
  `submit_archive`, `request_item.author`, `request_item.granted`,
  `request_item.granted_token` and `request_item.rejected` leave the handle
  out. The REST API, OAI-PMH and the database are unchanged. See
  docs/handle-server.md#handles-internal-only.

### Changed

- Releases publish the images for `linux/amd64` only. The arm64 build job of
  the release workflow is gone, which roughly halves the time to a release.
  0.4.0 and earlier keep their arm64 images on ghcr.io. On an arm64 host set
  `FRONTEND=angular` (as before, dspace-plain has no arm64 image) and build
  the images with `make build` instead of `make pull`
  ([Installation](docs/installation.md)).

## [0.4.0] - 2026-12-15

### Added

- Statistics with a world map (FRONTEND=plain, dspace-plain-frontend PR 29):
  countries coloured by their views, months and country names in the page's
  language, and on `/statistics` the countries and cities of the whole
  repository and only the most viewed items visitors can find. The plain
  service gets `STATISTICS_SOLR` (default `http://solr:8983/solr`, the
  stack's Solr; empty in `.env` = off). Needs a plain image from that PR on.

- Authors with BPP authority keys: `AUTHOR_AUTHORITY_KEYS=true` lets
  `dc.contributor.author` and `dc.contributor.editor` carry an authority key
  (`bpp:<id>` or `bpp:<id>|orcid:<iD>`, sent by BPP's exporter), which
  upstream refuses on fields without an authority source. The submission form
  is unchanged, search, facets and the author browse still go by the name
  (new patch `browse-authority-ignore.patch` makes upstream's
  `discovery.browse.authority.ignore` work). `BPP_URL` reaches the plain
  frontend, which links such authors to their BPP page and ORCID iD. Off by
  default. See docs/configuration.md#authors-with-authority-keys-bpp.

- E-mails in Polish: a Polish version (`<name>_pl`) of each of the 32 DSpace
  e-mail templates, and Polish headings of subscription e-mails. The new
  `MAIL_LANGUAGE` (unset = the default UI language) makes the translations the
  templates DSpace falls back to, so on a site with `UI_LANGUAGES=pl,...` every
  e-mail is Polish, also those DSpace picks by the request's
  `Accept-Language` (a new workflow task sent in the submitter's interface
  language, REST clients without the header) or the server's locale
  (harvesting, DOI and QA alerts, healthcheck). English sites and
  `MAIL_LANGUAGE=en` keep upstream's templates; own templates in
  `site/dspace-config/emails/` still win. Upgrading a Polish site needs only
  the new images (`make up`). See docs/configuration.md#e-mails.

- `APPEARANCE_DESIGNER=0` reaches the plain frontend: a site whose look is
  fixed by `site/appearance` can hide the appearance designer from
  administrators.

- Submission form: *Polish* (`pl`) in the *Language* list (upstream has
  none), so Polish works can be described and imported with
  `dc.language.iso = pl`.

- robots.txt edited by administrators: the new Site field `dspace.cms.robots`
  (registry `iplweb-cms-types.xml`), shown by dspace-plain as *Site texts →
  robots.txt* once its image has it (dspace-plain-frontend after 0.1.6);
  `{sitemap}` stands for the sitemap index address, empty means the standard
  rules. The Angular UI keeps its own robots.txt.
- The proxy answers `/robots.txt` with the standard rules (search, plain's
  own pages and statistics closed, the sitemap) while the web interface does
  not answer (502/503/504), so robots never get an error for it during a start
  or restart; every other request keeps the proxy's error.
- Usage statistics get a country and city again: the backend downloads an IP
  geolocation database to the new `geoip` volume (at start when it is missing
  or older than 40 days, and monthly by the new Cronicle task *geoip-update*)
  and sets `usage-statistics.dbfile` to it. Upstream ships none, so the
  country and city reports were silently empty. Default source: DB-IP
  *IP to City Lite* (no account, CC BY 4.0, attribution in the privacy
  statement template); MaxMind GeoLite2 City with `MAXMIND_ACCOUNT_ID` and
  `MAXMIND_LICENSE_KEY`; `GEOIP_SOURCE=off` switches it off; an own
  `usage__D__statistics__P__dbfile` is left alone. Lookups run on the server.
  See [docs/configuration.md](docs/configuration.md#usage-statistics-country-and-city-geoip).
- Footer credit: after the upstream "DSpace software copyright © 2002-…
  LYRASIS" (unchanged), the Angular UI says "with dspace-iplweb improvements"
  ("wraz z poprawkami dspace-iplweb", link to https://dspace.iplweb.pl), also
  in the bar that *Site texts → Insert the standard bar* fills in. The plain
  service gets `CREDIT_DSPACE_IPLWEB=1`, so dspace-plain says "with
  dspace-iplweb improvements and the dspace-plain front end" once its image
  has the setting (dspace-plain-frontend 0.1.6). A custom bottom bar
  (`dspace.cms.footer-bottom`) still replaces the whole line.
- The stock submission form in Polish: every label, hint and "required"
  message of the forms of the default submission (`traditionalpageone`,
  `traditionalpagetwo`, the upload step's `bitstream-metadata`) and the
  displayed values of their value pairs (types, languages, identifier types,
  audio/video types) have Polish translations in
  `images/frontend/i18n/pl.overrides.json5`, with the English text as the key
  as the UIs look them up. Upstream DSpace has none. The Angular UI translates
  the labels, hints and messages; dspace-plain also the list entries. Stored
  values (`dc.type`, `dc.language.iso`) do not change; no schema change, no
  reindex ([docs/site.md](docs/site.md#submission-forms-fields-for-published-works)).
- The stock submission form (`traditionalpageone`) takes the editors
  (`dc.contributor.editor`, repeatable, right after *Author*) and the volume,
  issue and first and last page of the work (`oaire.citation.volume`,
  `.issue`, `.startPage`, `.endPage`, after the journal), with Polish labels in
  the Angular UI. The journal field (`dc.relation.ispartof`) is now *Journal or
  book* (*Czasopismo lub książka*), as it is also the book of a chapter. No
  field is hidden by type. All are fields of DSpace's default registries; no
  schema change, no reindex. Installations without their own
  `submission-forms.xml` get them with the new backend image; those with their
  own keep it unchanged (the XML to add is in
  [docs/site.md](docs/site.md#submission-forms-fields-for-published-works)).
- Polish fields and disciplines of science and the arts (regulation of
  11 October 2022, Dz.U. 2022 poz. 2202, consolidated Dz.U. 2025 poz. 211) as a
  controlled vocabulary, `dyscypliny`: Polish names with the English ones as
  notes, POL-on codes as ids. New setting `SUBJECT_VOCABULARY` (`.env`): the
  vocabulary of the stock form's subject keywords (`dc.subject`) and of the
  hierarchical browse. `.env.example` sets `dyscypliny` for new installations;
  unset means upstream's `srsc`, so existing installations (and `make adopt`)
  keep it. Translations for Angular (built in) and dspace-plain
  (`site.example/i18n/{pl,en}.json`). No schema change, no reindex
  ([docs/site.md](docs/site.md#subject-vocabulary)).
- Security headers on the web interface (`proxy/Caddyfile`): a
  Content-Security-Policy that keeps the UI's scripts, styles, fonts and
  connections on its own origin — a backstop that stops injected markup or a
  `javascript:` link from executing even if it reaches the page — plus
  `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff` and a
  `Referrer-Policy`. Applied to the UI only, not to `/server` (REST, OAI-PMH) or
  `/mcp` (its own policy). Extra allowed origins are added per directive with
  `CADDY_CSP_{CONNECT,SCRIPT,STYLE,FONT,IMG,MEDIA,FRAME}_EXTRA` in `.env`
  (e.g. `CADDY_CSP_CONNECT_EXTRA` for an off-site GlitchTip/Sentry).
- Configurator: the OIDC settings Microsoft 365 (Entra ID) needs — the
  authorize, token and userinfo addresses (DSpace builds them in Keycloak's
  layout from `authentication-oidc.auth-server-url`), creating accounts at
  first login and a group for OIDC users — and the login method
  "OpenID Connect + password + ORCID". Not yet tried against a live tenant.

### Changed

- MCP server 0.3.0 (`MCP_VERSION` default): it presents itself with the
  repository's name instead of "DSpace repository" — in `serverInfo.title`,
  the OAuth protected resource metadata (`resource_name`) and on the consent
  and upload pages — so several repositories connected to one Claude can be
  told apart. The name is DSpace's (`dspace.name`, or the Site's `dc.title` in
  the page language), refreshed hourly; the new `MCP_SERVER_TITLE` overrides
  it. See docs/mcp.md.

- Thumbnails made by ImageMagick (PDF first page through Ghostscript at
  144 dpi, flattened), up to 600 × 800 px instead of PDFBox at 175 × 175 px,
  which were blurry and unreadable. The backend image now has ImageMagick and
  Ghostscript. Existing thumbnails are replaced by `dspace filter-media -f`.

- dspace-plain-frontend 0.1.7 (`PLAIN_VERSION`, `PLAIN_IMAGE`): robots.txt
  edited by administrators, the same header on every page, full record as a
  table, metadata, keywords and quick search in the page's language, "Popular"
  keywords from the repository's data (never visitors' searches), DOI under
  the abstract, BPP and ORCID links for authors with authority keys, news
  entries kept off the lists, page width steps and a large top bar for the
  portal, statistics with a world map and Poland / Europe / World views, and a
  result thumbnail that links to the item (dspace-plain-frontend PR 11–34).

- dspace-plain-frontend 0.1.6 (`PLAIN_VERSION`, `PLAIN_IMAGE`): submission form
  labels, hints and list entries in the interface language; portal plugin
  `iplweb-portal` (home page like a repository portal: top bar, banner with
  search, counters, collection cards, recent items, browse and authors boxes,
  footer columns), collapsed admin sidebar as an icon rail, header search kept
  usable on narrow screens, footer credit (`CREDIT_DSPACE_IPLWEB`).
- Backend patch `metadata-security-once-per-item.patch`: the check of hidden
  metadata fields (such as `dc.description.provenance`) runs once per field and
  the item edit permission once per item, instead of once per value. Search and
  browse lists are up to 2× faster (70% fewer resource policy queries); the
  fields returned are the same. See [docs/upstream-differences.md](docs/upstream-differences.md#hidden-metadata-checked-once-per-item).
- Faster image builds, same images (the `/dspace` tree of the backend and the
  `/app` tree of the UI are identical file for file): the UI's npm installs
  depend only on the package files, so a change to the overlay or a build
  script no longer re-runs `npm ci`; Angular's build cache is kept between
  builds; the backend's configuration edits and the overlay's `dspace/config`
  are applied to the Maven build's installer after the build, so a
  configuration change no longer recompiles DSpace; package installs (ant,
  xmllint, curl, PM2) come before the layers that change. CI skips deleting
  preinstalled SDKs when the runner has enough free disk.
- Proxy: pages of the web interface asked for under a host name other than
  the one of `DSPACE_PUBLIC_URL` (an alias, the server's IP address) are
  redirected with 301 to `DSPACE_PUBLIC_URL`. The Angular UI renders on the
  server only for its own host and fell back to the bare client-side page for
  any other, so robots (Google Scholar too) got no content and no
  `citation_*` meta tags there. New `CADDY_HOST_ALIASES` in `.env` adds host
  names (with certificates) to the site. `/server`, `/mcp` and `/cronicle` are
  not redirected. Behind another reverse proxy, it must pass the `Host` header
  (`proxy_set_header Host $host`, as documented) or the UI redirects to
  itself. See [docs/configuration.md](docs/configuration.md#host-name-aliases).
- PostgreSQL runs with `jit = off` by default (`postgres/entrypoint.sh`).
  DSpace's queries are short; once a Hibernate query's estimated cost crosses
  `jit_above_cost` (e.g. the item-mapper count of a collection on a repository
  of a few tens of thousands of items), JIT compilation would add tens of
  milliseconds to it. `POSTGRESQL_CONF_jit=on` in
  `postgres/postgresql.local.env` restores it.

- dspace-plain-frontend 0.1.4 (`PLAIN_VERSION`, `PLAIN_IMAGE`): closer to
  dspace-angular after a side-by-side comparison — saving a collection no longer
  sets an entity type and submission form it did not have; selections survive
  paging (registries, processes, mappers, relationships, bulk access); Item
  Mapper as a tab of the collection editor; relationship name variants and a
  pager on the Relationships tab; vocabulary lookup in group fields of the
  submission form; the system-wide alert switch saves at once; item editing
  breadcrumbs with community and collection. Includes 0.1.3: security
  fixes — redirects only within the site (`next=`, language and no-JS
  switches), request-a-copy, feedback and statistics beacons only from the
  site's own pages, no page cache for addresses taken from the request's
  `Host` when `PUBLIC_URL` is unset, links from metadata only with a safe
  scheme, Creative Commons licence recognised by host, a limit on the
  multipart preamble, and `/submit?collection=` asks before it creates a
  submission.
- The proxy's Content-Security-Policy is set only when the UI sends none:
  dspace-plain-frontend sends its own with the hashes of its inline scripts,
  and with both policies the browser blocked them.

### Fixed

- Error reporting (backend): one error logged for many objects is now one
  issue in GlitchTip/Sentry instead of one per object. Every report carries a
  fingerprint made of the logger, the log message template (before its
  parameters are filled in), the exception classes and the place in DSpace
  code where it was thrown; UUIDs, numbers, file paths and quoted values in
  messages built by string concatenation are replaced by placeholders. The
  default grouping (title and request URL) split, for example, a missing
  metadata field into one issue per item page and a missing assetstore file
  into one issue per file, which could also use up the event quota. See
  [docs/error-reporting.md](docs/error-reporting.md#grouping).
- The web interface's Content-Security-Policy (`proxy/Caddyfile`) no longer
  allows inline event handlers wholesale: `script-src-attr 'unsafe-inline'` is
  replaced by `'unsafe-hashes'` and the hash of the one handler the Angular UI
  needs, the `onload="this.media='all'"` of its async-loaded stylesheet. An
  injected `<img src=x onerror=...>` that reached the page is now blocked by
  the browser instead of running. The frontend image build fails if the built
  UI gains any other inline handler (`images/frontend/csp/`); tested in headless
  Chromium. dspace-plain-frontend sends its own policy and is not affected.
- Visual HTML editor (*Site texts*, *End user agreement*, *News*): stored
  HTML is now parsed in an inert document. The editor compared and cleaned
  the stored value in an element of the page's own document, where markup
  such as `<img src=x onerror=...>` saved in a Site text (by an administrator
  or through the REST API) ran its handler in the browser of the
  administrator opening the editor (stored XSS in the administration pages).
  Public pages were not affected: they show these texts through Angular's
  sanitizer. Tested in headless Chromium (`images/frontend/html-editor`).
- Backend patch `bitstream-inline-mime-case.patch`: the REST bitstream
  `Content-Disposition` deny-list (formats never served inline, such as HTML,
  SVG and XML) is now matched case-insensitively. A bitstream format registered
  by an administrator with a mixed-case MIME Type such as `Text/Html` previously
  bypassed the deny-list and, with an inline-eligible extension and a size under
  `webui.content_disposition_threshold`, was served inline and executed on the
  UI origin (stored XSS). Behaviour only, more restrictive; being reported
  upstream. See [docs/upstream-differences.md](docs/upstream-differences.md#bitstream-inline-mime-type-matched-case-insensitively).
- The appearance post-build step now actually removes the Google Fonts import
  from the built theme stylesheet, so no request goes to Google on page load
  (as the feature tour already promised). It previously missed both the
  minified `@import"…"` string form and the hashed `…-theme.<hash>.css`
  filename that the page actually loads, and reported "nothing to replace".

### Upgrade notes

- GeoIP: the backend downloads about 60 MB from download.db-ip.com at its
  first start after the upgrade (allow outgoing HTTPS, or set
  `GEOIP_SOURCE=off`). The Cronicle task *geoip-update* is added only to new
  installations (`jobs.json` is read on Cronicle's first start); existing ones
  still refresh the database at every backend start once it is older than 40
  days, or add the task by hand (script: `exec dspace-geoip-update`, monthly).
  Copy the DB-IP paragraph of `site.example/texts/privacy.*.html`
  (*Recipients*) into your `site/texts/` (CC BY 4.0 attribution).

## [0.3.0] - 2026-12-09

### Added

- Choice of the web interface at configuration time, `FRONTEND` in `.env`:
  `plain` runs [dspace-plain-frontend](https://github.com/iplweb/dspace-plain-frontend)
  (server-rendered, no Angular, with the `iplweb-*` plugins for this stack's
  additions; image `ghcr.io/iplweb/dspace-plain-frontend:0.1.2`, `PLAIN_IMAGE`),
  `angular` the stock Angular UI as before. Exactly one runs: the new `plain`
  service and `frontend` take their replica count from `frontend-choice.yml`,
  both answer as `ui` on the network, and Caddy proxies the site to `ui:4000`.
  plain gets the public and internal REST addresses, site name, languages,
  `site/`, the published look (`PLAIN_THEME`, default `iplweb`), the plugins
  (`PLAIN_PLUGINS`) and the UI settings it shares with Angular, but not the
  whole `.env`. The web configurator asks it on the start page (*Web
  interface*), the terminal one lists both values with their help; `make up`
  switches. See [docs/frontend.md](docs/frontend.md).
- `make check-version` also checks the pinned dspace-plain-frontend release
  (`PLAIN_VERSION`) in `docker-compose.yml`, `.env.example` and the docs.
- The scheduled tasks panel (`/cronicle/`) accepts administrators logged in
  through dspace-plain. cron-auth sends the visitor's `plain_session` cookie,
  and only that, to plain's `GET /_iplweb/session-info` inside the stack's
  network (`PLAIN_SESSION_URL`, plugin `iplweb-session-info`, now in the
  default `PLAIN_PLUGINS`); plain checks the session's DSpace token
  (`administratorOf` on the Site) and answers with the user, never the token.
  Caddy answers that path with 404 from outside. Panel login page: its *Log
  in* link goes through plain's `/login?next=` back to the panel. Tests of
  the bridge: `node --test images/cron/sso/test/*.test.js` (also in CI).
  See [docs/cronicle.md](docs/cronicle.md).
- dspace-plain reads Angular's yes/no settings `DSPACE_MARKDOWN_ENABLED`,
  `DSPACE_INFO_ENABLECOOKIECONSENTPOPUP`, `DSPACE_INFO_ENABLEENDUSERAGREEMENT`
  and `DSPACE_RATELIMITRETRY_ENABLED` when its own name is unset, and takes
  `true`/`false` as well as `1`/`0`; an empty value means the default
  (dspace-plain-frontend 0.1.2).
- On an arm64 host (dspace-plain is published for `linux/amd64` only)
  `make init` and the configurator's *create `.env`* write `FRONTEND=angular`,
  and the configurator warns when `FRONTEND=plain` is set there.

### Changed

- **A new installation gets dspace-plain**: `.env.example` (and so `make init`
  and the configurator's "create `.env`") has `FRONTEND=plain`, except on
  arm64 hosts (above).
- **An adopted installation keeps Angular**: `make adopt-propose` writes
  `FRONTEND=angular` (the old site's UI settings are Angular's).
- `make error-reporting-test` sends the frontend's test event from the
  frontend that runs.

### Upgrade notes

- An existing `.env` has no `FRONTEND`, which means `angular`: upgrading keeps
  the Angular UI. To try dspace-plain, set `FRONTEND=plain` (`make configure`)
  and `make up`; `FRONTEND=angular` and `make up` go back. Before switching,
  read the limits in [docs/frontend.md](docs/frontend.md): Angular UI settings
  in `site/ui/config.yml` and most `DSPACE_*` variables are not read by plain.
  dspace-plain's image is `linux/amd64` only: arm64 hosts stay on Angular.
- A `PLAIN_PLUGINS` of your own should include `iplweb-session-info`, or
  plain users get an error page at `/cronicle/`.
- The plain login for `/cronicle/` needs the new cron image (cron-auth) of
  this release and dspace-plain-frontend 0.1.2.
- Copy `frontend-choice.yml` along with `docker-compose.yml` if you keep the
  compose files outside a git checkout: `docker-compose.yml` extends it.

## [0.2.0] - 2026-12-09

### Added

- The stock submission form (`traditionalpageone`) takes the DOI and the
  address of the work's record in BPP, as two more types of its *Identifiers*
  list (`dc.identifier.doi`, `dc.identifier.bpp`), and the journal
  (`dc.relation.ispartof`, *Journal* / *Czasopismo*), edited into the upstream
  `submission-forms.xml` at build time (`images/backend/patch-submission-forms.sh`).
  New metadata field `dc.identifier.bpp` (registry file `iplweb-types.xml`,
  loaded at every start). Installations with their own
  `site/dspace-config/submission-forms.xml` keep it unchanged; the XML to add
  is in [docs/site.md](docs/site.md#submission-forms-fields-for-published-works).
- Facet value search and browse "starts with" ignore diacritics, including
  letters that Unicode does not decompose (`ł`, `ø`, `đ`, `ß`...): *lodz* finds
  *Łódź* in `GET /server/api/discover/facets/<facet>?prefix=` (a facet's search
  box, quick search's authors and subjects) and in
  `GET /server/api/discover/browses/<index>/entries?startsWith=`, and *Ł* sorts
  among the *L*s in browse lists. Displayed values and filters are unchanged.
  Backend patch `images/backend/patches/11521-fold-diacritics-facet-prefix.patch`
  (DSpace#11521, not yet proposed upstream), with the setting
  `discovery.fold-diacritics` (`discovery__P__fold__D__diacritics`, on by
  default; `false` restores the standard DSpace behaviour).

### Upgrade notes

- Rebuild the search index once after upgrading, so that items indexed
  before get the folded keys: `make dspace ARGS='index-discovery -b'`. Until
  then *lodz* does not find their *Łódź*, and browse lists may sort them out
  of order. See [docs/operations.md](docs/operations.md#upgrading-between-stack-versions).

## [0.1.1] - 2026-12-07

### Added

- Upstream feature applied to the DSpace 10.1 sources as a patch file
  (`images/backend/patches/13469-authn-login-auth-cookie.patch`): a password or
  LDAP login through `POST /server/api/authn/login` with `setCookie=true` can
  also return the auth token in the temporary `Authorization-cookie`, so a login
  page on another host can hand the session over to the UI (DSpace#13469,
  PR 13470). Off by default: setting `rest.authn.login.allow-auth-cookie`
  (`rest__P__authn__P__login__P__allow__D__auth__D__cookie`), in the
  configurator's *Login and accounts* group; without it, or without the
  parameter, the login is unchanged.
- [docs/upstream-differences.md](docs/upstream-differences.md): every
  difference of the backend image from upstream DSpace (patches, build-time
  edits, overlay files, start-up steps), with when each patch can be removed.

### Changed

- `make check-version` also checks that README.md and docs/ name the current
  release (the tag to clone, the configurator image).

### Fixed

- `make web-configure` (and the other configurator targets) failed on a fresh
  clone without `.env` ("docker pull requires 1 argument"): the configurator
  image name came from `docker compose config`, which refuses to run without
  the required variables. The name now comes from `VERSION` and
  `DSPACE_VERSION`, so the quick start works as documented: the configurator
  creates `.env` on the first run. When the image cannot be pulled (a checkout
  of `main` between releases) and there is no `.env` to build it with, make
  says what to do instead of printing compose's errors.

## [0.1.0] - 2026-12-06

First release: DSpace 10.1 as a versioned Docker Compose stack, with images
published on `ghcr.io/iplweb` (`linux/amd64` and `linux/arm64`).

### Added

- Documentation site at <https://iplweb.github.io/dspace-iplweb/> (MkDocs
  Material, published by `.github/workflows/docs.yml`), with a three-step
  [quick start](docs/quick-start.md), a [feature tour](docs/features.md) with
  screenshots, and `scripts/docs-screenshots.py`, which takes them in any of the
  ready-made looks without publishing anything.
- Upstream fixes applied to the DSpace 10.1 sources as patch files
  (`images/*/patches/`, the build fails if they stop applying):
  - UI retries REST requests that get HTTP 429 (Too Many Requests), with a
    notice (dspace-angular#6365); setting `rateLimitRetry`.
  - OAI-PMH file links can point to the REST API: `oai.bitstream.url.type =
    rest` (DSpace#12987, PR 13468); the default `ui` is unchanged.
  - DOI lookups no longer leak memory (DSpace#13130, PR 13466).
  The two new settings are in the configurator (*Address and proxy* and *OAI-PMH*).
- Citation export ([docs/citation.md](docs/citation.md)): a *Cite* button
  next to the title of item pages (publications, datasets, plain items; simple
  and full page) opens a dialog with the reference in APA 7, MLA 9, Chicago
  (author-date), Harvard, IEEE, Vancouver or ISO 690 (PN-ISO 690), with a live
  preview, copy (formatted and plain text) and download, and BibTeX, RIS and
  CSL-JSON files for reference managers. Edited volumes are cited under their
  editors; missing title, authors or date are pointed out. Polish terms with
  the Polish UI. citation-js and the CSL styles are bundled and loaded only
  when the dialog opens, no requests to other sites. Settings
  `citationExport.enabled`, `citationExport.defaultStyle` and
  `citationExport.styles` (also in the configurator's *Appearance* group).
- Optional error reporting to GlitchTip or Sentry
  ([docs/error-reporting.md](docs/error-reporting.md)), off until a DSN is set:
  `SENTRY_DSN` (or `SENTRY_DSN_BACKEND` / `SENTRY_DSN_FRONTEND`),
  `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE`, `SENTRY_RELEASE`, in the
  configurator's new *Error reporting* group (DSNs validated, all nine
  languages). The REST API and the `dspace` command line / Cronicle jobs report
  `ERROR` log lines and uncaught exceptions (Sentry Java SDK, log4j2 appender,
  request URL attached); the UI reports browser errors (`@sentry/angular`, loaded
  only with a DSN) and SSR errors (`@sentry/node-core`, light mode). Release
  `dspace-iplweb@<version>`; e-mails, IP addresses, tokens, cookies, request
  bodies and the user are removed before sending; client errors, 404s,
  authorization failures, broken pipes, chunk load errors after a deploy and
  browser extension errors are not reported. `make error-reporting-test` sends
  a test error from both. The privacy statement template has a paragraph for it.

- Quick search ([docs/quick-search.md](docs/quick-search.md)): the `/` key or
  the header magnifier opens a search window; while typing, results appear in
  groups (items, authors with Person entities, communities and collections,
  subjects) with the matched words underlined, keyboard navigation, recent
  searches, and a full-screen sheet on phones. Settings
  `search.quickSearch.enabled` and `search.quickSearch.resultsPerGroup` (also in
  the configurator's *Search* group).
- Follow button ([docs/follow.md](docs/follow.md)): *Follow* next to the
  title of communities and collections. Its menu offers e-mail notifications
  about new items (DSpace's own subscriptions and subscription dialog; logged
  out: a hint and *Log in*, back to the same page) and *Copy RSS feed address*
  (with a selectable field where the browser does not allow copying). Feed
  autodiscovery tags (`<link rel="alternate">`, RSS and Atom) for the
  community or collection, now also in the server-rendered HTML. New UI
  settings `follow.enabled` (default on, `DSPACE_FOLLOW_ENABLED`) and
  `follow.rssIcon` (default off, `DSPACE_FOLLOW_RSSICON`), featured in the
  configurator's *Search* group in all its languages.

- Appearance designer: eight more presets (scientific journal, national
  heritage, brutalist, Scandinavian, high contrast (WCAG AAA), open science
  lab, avant-garde, editorial).
- Light/dark switch for visitors in the header (next to the language menu), for
  every theme: the opposite palette is derived from the theme's colours, single
  colours can be set by hand in the designer, which previews both modes. The
  theme sets what visitors see first (its own mode, light, dark or the
  device's setting) and whether the switch is shown; the choice is kept in the
  `dsColorScheme` cookie and rendered by the server without a flash. Tables
  (statistics), forms, modals, dropdowns and the HTML editor follow the mode.
  Themes saved before keep working unchanged.
- Appearance designer in two stages: *page layout* (13 named layouts with
  schematic thumbnails: menu position, banner, results, item page, footer,
  width, density, shape) and *colour scheme* (16 palettes, light and dark,
  each suggesting a font set). Any layout works with any palette; the 16
  presets stay as ready-made sets of the three. Saved themes load unchanged
  and show which layout and palette they use, or "custom".
- Contrast checks of every text/background pair the theme CSS paints, in both
  modes (unit tests for every preset and layout × palette, and
  `scripts/appearance-contrast.py` for a running site).
- UI setting `search.pageSize` (`DSPACE_SEARCH_PAGESIZE`): results per page of
  the search pages (upstream fixed at 10).
- Configurator, *Search* group: results per search page.
- News ("Aktualności", [docs/news.md](docs/news.md)): administrators write
  news items in *Administration → News* (visual editor, date, language or all
  languages, address, pin, hide, delete); the home page shows the latest ones
  (pinned first; no block when there are none), `/news` lists all of them and
  `/news/<address>` shows one, with its own title, description and OpenGraph
  tags rendered by the server. Stored as JSON values of the new Site field
  `dspace.cms.news` (backend registry file), the HTML sanitised on every
  display. New UI setting `homePage.news.pageSize` (default 5, 0 hides the
  block; `DSPACE_HOMEPAGE_NEWS_PAGESIZE`), in the configurator's *Appearance*
  group in all its languages.
- Appearance designer: the news block is a home page section (*News* in the
  *Home page* step) that can be moved or hidden; themes saved before show it
  before the community list, all layouts include it.
- Share button ([docs/share.md](docs/share.md)): *Share* next to the title of
  items (every entity type, simple and full page), collections, communities
  and news items. Where the browser has a system share sheet (phones, Safari
  on macOS/iOS, Chrome/Edge on Windows, ChromeOS, Android) it opens it with the
  title and the persistent (handle) address; elsewhere (desktop Firefox,
  Chrome on Linux) a small menu copies the link (or shows it selected when
  copying is not allowed) or opens an e-mail. Self-hosted: no third-party
  script, no tracking. New UI setting `shareButton.enabled` (default on;
  `DSPACE_SHAREBUTTON_ENABLED`), featured in the configurator's *Appearance*
  group in all its languages instead of AddToAny.

### Changed

- Configurator: AddToAny (`addToAnyPlugin.socialNetworksEnabled`, still off)
  is no longer featured; its page in the full list warns that it loads a
  third-party script and needs a mention in the privacy policy and cookie
  consent, and points to the share button.

### Changed

- Upstream's RSS icon (search results, recent items, community and
  collection lists) is hidden by default (`follow.rssIcon`); the feeds and the
  OpenSearch service stay on. The configurator no longer calls
  `websvc.opensearch.enable` "RSS icon": it is *RSS/OpenSearch feed service*,
  with help saying that switching it off stops the feeds for everyone.
- `ds-rss` removes only its own feed `<link>` tags from the page head
  (upstream removed every `rel="alternate"` link).

### Fixed

- Dark mode: green/red text of success and error notifications (e.g. "Link
  copied", "Saved") and alerts was a fixed dark colour from upstream, 2.9:1 on
  the dark alert background; it now uses Bootstrap's dark-mode emphasis
  colours.
- Header search: the field the magnifier expanded slid off the screen to the
  left in the side-menu, bottom-menu and centered header layouts; the
  magnifier now opens the quick search window (or the search page when it is
  switched off).
- Appearance designer, *Admin panel* step: colours of the administrators'
  left sidebar — like the site (default: from the palette, light in light
  mode and dark in dark mode), neutral greys, dark, the classic DSpace navy,
  or custom background/text/highlight. Hover, open sections, the current page,
  the focus ring and the title bar are derived and contrast checked in both
  modes; the preview shows the sidebar in that step. Themes saved before use
  the palette-based style.
- The current page is marked in the admin sidebar and in the top menu
  (`aria-current="page"`).

### Fixed

- Admin sidebar: links got dimmer on hover and stayed dim after a click; an
  open section kept a navy background whatever the theme.
- Browse by subject / author: each value was drawn as a separate card with
  misaligned text in the cards and gallery results layouts; values are now an
  even list (term, count on the right, columns on wide screens) in every
  layout. The results layouts no longer restyle the lists of the page-size
  drop-down.
- Header drop-downs (language, log in, user menu) were cut off when the menu
  is at the bottom of the window or in a side column; they now open where
  there is room. Drop-down items keep their highlight inside rounded menus.
  The e-mail address in the user menu was grey on the menu colour (now a
  muted menu colour, contrast checked).
- The side or bottom menu of a published theme covered the appearance
  designer.
- Phones: on pages rendered in the browser (browse, search, admin) the header
  stayed in desktop mode and the page was wider than the screen, and the page
  did not make room for the collapsed admin sidebar. DSpace read its CSS
  variables (breakpoints, sidebar widths) before the theme stylesheet had
  loaded; they are read again when a stylesheet loads.
- Other things that made the page wider than a phone screen: hidden
  screen-reader texts of the recent items scroller, the side shades of the
  home banner (300px beyond the content), the bottom footer links (now wrap),
  a hidden button of the date range filter, the pagination with large type
  (now wraps).
- Admin menu entries *Appearance* and *News* have fixed section ids (one entry
  each even if registered twice); the build fails if either is listed twice.

- Statistics pages (site, item, collection) in dark themes: light text on white
  table rows (DSpace's `--bs-table-accent-bg: #fff` painted the cells).
  Also readable: hover colours, links and muted text on surfaces, badges,
  outline buttons and facet titles in the derived light/dark palettes, and the
  footer of the minimal variant.

### Images

- `dspace-backend`: REST API built from the upstream `dspace-10.1` tag, with an
  `overlay/` copied over the source tree; the entrypoint waits for the database,
  runs migrations and honours `JAVA_OPTS`. The default deposit licence, privacy
  statement and end user agreement are editable in the UI and prefilled once
  from `site/`.
- `dspace-frontend`: Angular UI with server-side rendering, built from the
  upstream `dspace-10.1` tag; Polish translation fixes; "Site texts" admin page
  with readable field names and a visual (TipTap) editor for the CMS texts.
- `dspace-solr`: Solr 9.8 with the configsets of the same DSpace release.
- `dspace-cron`: Cronicle scheduler on top of the backend image, with the usual
  DSpace jobs; its panel at `<site>/cronicle/` for DSpace administrators (login
  with DSpace, 1 hour session by default; the `cron-auth` service).
- `dspace-configurator`: settings editor for `.env` and `site/`, in the browser
  (`make web-configure`) or the terminal (`make configure`), over the settings
  of this DSpace release; Polish and English plus seven machine-translated
  languages; configuration history with diff and restore
  (`make config-history`, `config-diff`, `config-restore`).
- The MCP server comes from [iplweb/dspace-mcp](https://github.com/iplweb/dspace-mcp)
  (`MCP_VERSION`, default 0.2.0).

### Stack

- `site/` directory: logo, favicon, texts, licence, translations, CSS and DSpace
  configuration files per installation, applied at container start.
- UI languages from `.env` (`UI_LANGUAGES`, `UI_DEFAULT_LANGUAGE`); backend
  languages follow them (localized licence and e-mails).
- Caddy in front (automatic HTTPS), or behind an existing reverse proxy
  (`docker-compose.behind-proxy.yml`).
- PostgreSQL 17 with tuning in `postgres/postgresql.env`: `make db-autotune`
  for `DB_MEM_LIMIT` / `DB_CPU_LIMIT` and the disk.
- `make import`: import an existing DSpace database, assetstore and statistics.
- `make adopt-report`, `adopt-propose`, `adopt`, `adopt-verify`: take over a
  DSpace 7, 8 or 9 installed the classic way on the same server.
- Documentation in `docs/` (mkdocs-material), including a reference of all
  DSpace and UI settings generated from the release (`make config-reference`).

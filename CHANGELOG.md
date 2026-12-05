# Changelog

One version for the whole stack; every image of a release is tagged
`<version>-dspace<DSpace version>`. The section of a version becomes the notes of
its GitHub release (see [docs/releasing.md](docs/releasing.md)).

## [Unreleased]

### Added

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
- Configurator, *Search* group: results per search page and the RSS icon
  (`websvc.opensearch.enable`, which also switches the OpenSearch/RSS service).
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

## [0.1.0] - unreleased

First release: DSpace 10.1 as a versioned Docker Compose stack, with images
published on `ghcr.io/iplweb` (`linux/amd64` and `linux/arm64`).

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

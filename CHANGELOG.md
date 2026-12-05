# Changelog

One version for the whole stack; every image of a release is tagged
`<version>-dspace<DSpace version>`. The section of a version becomes the notes of
its GitHub release (see [docs/releasing.md](docs/releasing.md)).

## [Unreleased]

### Added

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

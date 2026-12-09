# dspace-iplweb

**The simplest way to run a complete, ready-made DSpace 10**, and to run it
comfortably for years.

dspace-iplweb is standard [DSpace](https://dspace.org/) with two aims:

1. **Stay compatible with DSpace.** It is built from the official release
   tags, keeps the upstream database, REST API and OAI-PMH, and can be handed
   back to a plain DSpace at any time. No fork, no lock-in.
2. **Add simple, convenient features** that institutions running a repository
   need every day: an appearance designer with ready-made looks, light and
   dark mode, quick search, citation export, share and follow buttons, news,
   and a configurator instead of hand-edited configuration files.

It is a versioned Docker stack: REST API, Angular UI with server-side
rendering, Solr, PostgreSQL, a scheduler with a web panel (Cronicle), an MCP
server for AI clients and Caddy as the HTTPS front, released as a whole.

![Home page in the University look](img/home-university.webp)

**Start here:** [Quick start in three steps](quick-start.md) ·
[Feature tour](features.md) · [Appearance designer](appearance.md)

## Documentation

- [Quick start](quick-start.md) — download, configure in the browser, start
- [Feature tour](features.md) — what it adds to standard DSpace, with pictures
- [Appearance designer](appearance.md) — the look of the site, in the browser
- [News](news.md) — announcements on the home page and at `/news`
- [Quick search](quick-search.md) — `/` or the magnifier, results as you type
- [Installation](installation.md) — first start on a new server
- [Configuration](configuration.md) — `.env`: DSpace and UI settings, languages,
  mail, public URL, running behind another reverse proxy
- [Site content](site.md) — `site/`: logo, favicon, texts, licence, CSS
- [Share button](share.md) — self-hosted *Share* on item, collection, community and news pages (no AddToAny)
- [Citation export](citation.md) — *Cite* on item pages: APA, MLA, Chicago, Harvard, IEEE, Vancouver, ISO 690, BibTeX, RIS, CSL-JSON
- [Configurator](configurator.md) — `make web-configure` (browser: `.env` and `site/`), `make configure` (terminal)
- [Web interface](frontend.md) — Angular or dspace-plain (`FRONTEND`), what each covers, switching
- [Database](database.md) — PostgreSQL resources and tuning (`make db-autotune`)
- [Scheduled tasks](cronicle.md) — the Cronicle panel at `/cronicle/`
- [Follow and RSS](follow.md) — *Follow* on community and collection pages: e-mail notifications, RSS feed address; the RSS icon hidden, feeds kept
- [MCP server](mcp.md) — AI clients acting as a DSpace user
- [Handle server](handle-server.md) — hdl.handle.net resolution for a registered prefix (optional)
- [Operations](operations.md) — backup, import, upgrades, logs
- [Taking over an existing DSpace 7/8/9](adopt.md) — `make adopt` on a server with a classic installation
- [Differences from upstream DSpace](upstream-differences.md) — every patch, edit and addition of the backend image, and when each patch can go
- Reference: [settings reference](reference/index.md) (all DSpace and UI settings,
  generated from the release)

## Services

| Service | Image | Role |
|---|---|---|
| `proxy` | `caddy:2` | HTTPS, routes `/server`, `/mcp`, `/cronicle/`, UI (`ui`: the frontend that runs) |
| `plain` | `dspace-plain-frontend` | web interface with `FRONTEND=plain` (the default of a new installation): server-rendered, no Angular; `linux/amd64` only ([Web interface](frontend.md)) |
| `frontend` | `dspace-frontend` | web interface with `FRONTEND=angular`: Angular UI (SSR), applies `site/` at start |
| `backend` | `dspace-backend` | REST API, OAI-PMH; migrates the database at start |
| `solr` | `dspace-solr` | search, statistics, OAI indexes |
| `db` | `postgres:17` | database; tuning from `.env` |
| `cron` | `dspace-cron` | Cronicle + DSpace CLI for scheduled tasks |
| `cron-auth` | `dspace-cron` | DSpace login for the Cronicle panel |
| `mcp` | `dspace-mcp` | MCP server with OAuth on behalf of DSpace users |
| `handle` | `dspace-backend` | CNRI handle server, optional (`HANDLE_SERVER_ENABLED=1`) |
| `configurator` | `dspace-configurator` | `make web-configure` / `make configure` only (profile `tools`) |

All images of a release carry the same tag, `<stack version>-dspace<DSpace
version>` (e.g. `0.1.0-dspace10.1`). Code-level customisations (themes, Java
code) go into `images/*/overlay/` and make a new stack version; everything
per-installation stays outside the images, in `.env` and `site/`.

## Roadmap

Not done yet:

- the configurator for administrators of a running site, behind the DSpace login;
- reading PDFs aloud with highlighting;
- OIDC single sign-on for DSpace itself;
- import of Solr usage statistics; imports from DSpace 6;
- MCP: an admin view of grants;
- an Ansible role for the host (Docker, firewall, backups).

# dspace-iplweb

A versioned Docker stack for running [DSpace](https://dspace.org/) 10 in
production: REST API, Angular UI with server-side rendering, Solr, PostgreSQL,
a scheduler with a web panel (Cronicle), an MCP server for AI clients and Caddy
as the HTTPS front, built from upstream release tags and released as a whole.

- [Installation](installation.md) — first start on a new server
- [Configuration](configuration.md) — `.env`: DSpace and UI settings, languages,
  mail, public URL, running behind another reverse proxy
- [Site content](site.md) — `site/`: logo, favicon, texts, licence, CSS
- [Share button](share.md) — self-hosted *Share* on item, collection, community and news pages (no AddToAny)
- [Citation export](citation.md) — *Cite* on item pages: APA, MLA, Chicago, Harvard, IEEE, Vancouver, ISO 690, BibTeX, RIS, CSL-JSON
- [Configurator](configurator.md) — `make web-configure` (browser: `.env` and `site/`), `make configure` (terminal)
- [Database](database.md) — PostgreSQL resources and tuning (`make db-autotune`)
- [Scheduled tasks](cronicle.md) — the Cronicle panel at `/cronicle/`
- [Follow and RSS](follow.md) — *Follow* on community and collection pages: e-mail notifications, RSS feed address; the RSS icon hidden, feeds kept
- [MCP server](mcp.md) — AI clients acting as a DSpace user
- [Handle server](handle-server.md) — hdl.handle.net resolution for a registered prefix (optional)
- [Operations](operations.md) — backup, import, upgrades, logs
- [Taking over an existing DSpace 7/8/9](adopt.md) — `make adopt` on a server with a classic installation
- Reference: [settings reference](reference/index.md) (all DSpace and UI settings,
  generated from the release)

## Services

| Service | Image | Role |
|---|---|---|
| `proxy` | `caddy:2` | HTTPS, routes `/server`, `/mcp`, `/cronicle/`, UI |
| `frontend` | `dspace-frontend` | Angular UI (SSR), applies `site/` at start |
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
- a theme editor on top of `site/css/` (colours, fonts) without rebuilding;
- OIDC single sign-on for DSpace itself;
- import of Solr usage statistics; imports from DSpace 6;
- MCP: an admin view of grants;
- CI: build and push the images from a git tag;
- an Ansible role for the host (Docker, firewall, backups).

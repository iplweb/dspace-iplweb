# dspace-iplweb

A versioned Docker stack for running [DSpace](https://dspace.org/) in production,
built from upstream release tags.

Upstream DSpace says its published Docker images are "not production ready" and
recommends building your own. This repository builds its own images and releases
the stack as a whole.

## Versioning

One version for the whole stack. Every image of a release carries the same tag:

    <stack version>-dspace<DSpace version>      e.g. 0.1.0-dspace10.1

| Image | Contents |
|---|---|
| `dspace-backend` | REST API (runnable jar), built from `DSpace/DSpace` tag `dspace-<ver>` |
| `dspace-frontend` | Angular UI with SSR, built from `DSpace/dspace-angular` tag `dspace-<ver>` |
| `dspace-solr` | Solr with the configsets of the same DSpace release |
| `dspace-cron` | Cronicle (scheduler with a web UI) on top of the backend image |

PostgreSQL (`postgres:17`) and Caddy (`caddy:2`) are used as published.

Rules:
- A pushed tag is never overwritten; any change means a new stack version.
- Bump the major version when the DSpace major changes. DSpace migrates the
  database at startup (Flyway) and does not migrate it back: rolling back after a
  major upgrade means restoring the database backup, not just the old tag.
- `VERSION`, the `DSPACE_VERSION` in the `Makefile` and the tags in
  `docker-compose.yml` change together; `make check-version` verifies it.

## Quick start

    make init            # .env with generated secrets
    $EDITOR .env         # DSPACE_PUBLIC_URL, ADMIN_EMAIL, mail
    make build           # or pull the images from the registry
    make up
    make create-admin    # asks for the password

The first backend start creates the database schema. It takes a few minutes.

Local test without a domain, in `.env`:

    DSPACE_PUBLIC_URL=http://localhost:8088
    CADDY_SITE_ADDRESS=:80
    HTTP_PORT=8088
    HTTPS_PORT=8443

## Configuration

Everything site-specific lives in `.env`, which is passed whole to the backend,
frontend and cron containers:

- **Backend** (`dspace.cfg`, `local.cfg`, `modules/*.cfg`): any key, with dots written
  as `__P__` and dashes as `__D__`: `dspace.name` → `dspace__P__name`.
  Environment variables override `local.cfg` and `dspace.cfg`.
- **Frontend** (`config.yml`): `DSPACE_` + the config path in upper case, e.g.
  `DSPACE_DEFAULTLANGUAGE=pl`. The REST settings are derived from `DSPACE_PUBLIC_URL`.

Code-level customisations (a theme, extra Java code, a custom `item-submission.xml`)
go into `images/*/overlay/`, which is copied over the upstream source tree before the
build, and therefore into a new stack version.

## Scheduled tasks

The `cron` container runs [Cronicle](https://github.com/jhuckaby/Cronicle). On its first
start it is set up with the usual DSpace tasks (`images/cron/jobs.json`):
filter-media, OAI import, subscription e-mails, cleanup, process-cleaner, checksum
checker. Mail-dependent reports and the full reindex start disabled.

Changes made in the panel persist in the `cronicle_data` volume. The jobs file is
only read on the first start.

The panel listens on `127.0.0.1:3012` only, so it is reachable through an SSH tunnel
(`ssh -L 3012:localhost:3012 host`). The user is `admin`, the password is
`CRON_ADMIN_PASSWORD` from `.env`.

## Importing an existing DSpace

    make import DB=dspace.dump ASSETSTORE=user@oldhost:/dspace/assetstore

See `scripts/import.sh`: it replaces the database, copies the assetstore, lets DSpace
migrate the schema and rebuilds the search and OAI indexes. Usage statistics (Solr
`statistics` core) and the handle server are not covered yet.

## Backup

`make backup` writes a `pg_dump` to `backups/`. The assetstore volume has to be backed
up separately (it is the repository's files).

## Roadmap

- **Configurator** (TUI first): edits `.env`, lists every DSpace setting with its
  description and default (parsed from the `*.cfg` files of the release), validates
  values, shows what differs from the defaults.
- **SSO**: an OIDC identity provider for DSpace itself (DSpace supports OIDC login),
  and the same login in front of the Cronicle panel and the configurator (e.g.
  oauth2-proxy), so that DSpace administrators can manage scheduled tasks.
- **Import**: Solr statistics, handle server, imports from DSpace 6 (statistics UUID
  migration).
- **MCP server** with OAuth, acting on behalf of an authenticated DSpace user.
- **CI**: build and push the images to the registry from a git tag.
- **Ansible role** for the host (Docker, firewall, backups) and deploying a release.

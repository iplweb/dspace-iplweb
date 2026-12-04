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
| `dspace-mcp` | MCP server for AI clients, acting as the logged-in DSpace user (`images/mcp`) |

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

## MCP server (AI clients)

The `mcp` service lets AI clients (e.g. Claude as a remote MCP connector) use the
repository at `https://<host>/mcp` (Streamable HTTP). It is never anonymous: every
DSpace REST call is made with the DSpace token of the user who authorized the client,
so DSpace itself decides what the client may see.

- **OAuth 2.1**: the service is its own authorization server (metadata, dynamic client
  registration, PKCE, refresh tokens, revocation), per the MCP authorization spec.
  Issuer and resource are `https://<host>/mcp`; Caddy routes `/mcp*` and the
  `/.well-known/oauth-*/mcp` metadata paths to it.
- **Login**: the consent page recognizes a user logged in to the DSpace UI on the same
  host (the UI's `dsAuthInfo` cookie). Otherwise it links to the DSpace login page and
  also offers an e-mail + password form (checked by DSpace).
- **Sessions**: DSpace tokens last 30 minutes; the service renews each grant's token
  before it expires, also for idle grants. Refresh tokens last 30 days
  (`MCP_REFRESH_TOKEN_TTL`), a grant at most 90 days (`MCP_GRANT_MAX_AGE`). A grant ends
  when the client revokes it, when the user logs out of DSpace (DSpace logout invalidates
  all of the user's tokens) or when the token could not be renewed in time (e.g. the
  service was down for 30 minutes); the client then asks the user to log in again.
  State is kept in SQLite in the `mcp_data` volume.
- **Tools** (read-only): `search` (Discovery, with filters, scope, sorting, facets),
  `get_item` (metadata and files), `browse` (communities and collections),
  `get_full_text` (text extracted by filter-media, TEXT bundle), `whoami`.

`MCP_PUBLIC_URL` (default `${DSPACE_PUBLIC_URL}/mcp`) must be the public address, as
clients see it. Development: `images/mcp` is a uv project (`uv run pytest`,
`uv run python scripts/e2e.py --help` for an end-to-end check of the OAuth flow).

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
- **MCP server**: write tools (submissions, edits), an admin view of grants.
- **CI**: build and push the images to the registry from a git tag.
- **Ansible role** for the host (Docker, firewall, backups) and deploying a release.

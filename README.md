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
- **Scopes**: `dspace.read` and `dspace.write` (advertised in both metadata documents).
  The consent page (Polish or English, from the browser's `Accept-Language`, with a
  PL/EN switch) lets the user choose *read only* (default) or *read and write*. Write
  tools refuse a token without `dspace.write`. Tokens issued by version 0.1 (scope
  `dspace`) count as read only.
- **Read tools**: `search` (Discovery, with filters, scope, sorting, facets),
  `get_item` (metadata in all languages and files), `browse` (communities and
  collections), `get_full_text` (text extracted by filter-media, TEXT bundle), `whoami`,
  `list_submission_collections`, `describe_submission_form` (fields of a collection's
  submission form: labels, required, input type, hints, allowed values),
  `get_history`.
- **Write tools**, always preview first: a preview tool returns the exact change and a
  single-use `confirm_token` (bound to the grant, valid 15 minutes, `MCP_CONFIRM_TTL`);
  the apply tool takes only the token, so what is written is what the user was shown.
  Tools carry MCP annotations (`readOnlyHint`, `destructiveHint`), so clients ask the user.
  - `preview_metadata_edit` → `apply_metadata_edit`: add / replace / remove values of
    fields (value chosen by `old_value` or `position`, optional language), for up to
    100 items at once (e.g. normalising an author's name). Applied as DSpace JSON Patch
    on `/api/core/items/{uuid}`; DSpace has no ETag/If-Match for items, so before
    writing the server re-reads each item and skips it (`conflict`) if the changed
    fields differ from the preview. Provenance, accession dates, `dc.identifier.uri`,
    `relation.*` and relationship-derived values are not editable.
  - `prepare_submission` → `submit_submission`: creates a draft (workspace item) in a
    collection, sets the metadata (checked against the submission form), attaches the
    file and returns a preview with DSpace's validation errors and the license excerpt;
    with `workspace_item` it corrects an existing draft. `submit_submission` accepts the
    deposit license on the user's behalf and submits: the item goes to the review
    workflow, or is archived at once if the collection has none. A draft that is never
    confirmed stays in the user's DSpace workspace (*My DSpace*).
  - Nothing can be deleted (items, files); removing a single metadata value is an edit.
- **Files for submissions**, three ways: `file_base64` in the tool call (for agents with
  file access, e.g. Claude Code; limit `MCP_MAX_BASE64_MB`, 10 MB), `file_url` (http/https,
  public addresses only — every resolved address is checked, the connection goes to the
  checked address, redirects are checked too; limit `MCP_MAX_FILE_MB`, 100 MB), or
  `create_upload_link`: a one-time page `https://<host>/mcp/upload/<token>` (valid 30
  minutes, `MCP_UPLOAD_LINK_TTL`, bound to the grant) where the user drops the file in the
  browser — the way for Claude.ai, where the model cannot pass file bytes. The model reads
  the document itself and proposes the metadata.
- **History**: DSpace keeps no history of metadata edits (provenance notes cover
  submission and workflow; versioning makes whole new item versions), so the server logs
  every write in SQLite (table `audit`): time, DSpace user, OAuth client, tool, item
  UUID/handle, workspace item, full metadata before and after (JSON), the diff, the
  patch, result (`ok`/`conflict`/`error`) and error. `get_history` shows it per item or
  recent changes; administrators see everyone's, other users their own. Export:
  `docker compose exec mcp dspace-mcp-history [--format jsonl|csv] [--since 2026-12-01] [--item UUID]`.
  Applied edits also add a `dc.description.provenance` note ("Metadata edited via MCP by
  … using … on …"), like DSpace's own provenance; `MCP_PROVENANCE=false` turns it off.

`MCP_PUBLIC_URL` (default `${DSPACE_PUBLIC_URL}/mcp`) must be the public address, as
clients see it. Development: `images/mcp` is a uv project (`uv run pytest`;
`uv run python scripts/e2e.py --help` checks the OAuth flow and read tools,
`scripts/e2e_write.py` the write tools against a DSpace with the demo data).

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

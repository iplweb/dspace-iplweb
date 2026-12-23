# MCP server (AI clients)

The `mcp` service lets AI clients (e.g. Claude as a remote MCP connector) use the
repository at `https://<host>/mcp` (Streamable HTTP). There every DSpace REST call is
made with the DSpace token of the user who authorized the client, so DSpace itself
decides what the client may see. Optionally (`MCP_PUBLIC=true`) a second address,
`https://<host>/mcp/public`, serves anonymous clients, read only, with public content
only: see [Public access (without login)](#public-access-without-login).

- **OAuth 2.1**: the service is its own authorization server (metadata, dynamic client
  registration, PKCE, refresh tokens, revocation), per the MCP authorization spec.
  Issuer and resource are `https://<host>/mcp`; Caddy routes `/mcp*` and the
  `/.well-known/oauth-*/mcp` metadata paths to it.
- **Login**: the consent page recognizes a user logged in to the DSpace UI on the same
  host (the UI's `dsAuthInfo` cookie). Otherwise it links to the DSpace login page and
  also offers an e-mail + password form (checked by DSpace), with a second step (code
  or security key) for accounts with the [two-factor login](two-factor.md). A user
  logged in to dspace-plain is recognised too, however they logged in (password, OIDC,
  two-factor login): the MCP server asks plain inside the stack's network
  ([Web interface](frontend.md#cronicle-and-mcp-with-plain)).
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
  collections), `get_full_text` (text extracted by filter-media, TEXT bundle; only of
  files the caller may download, see below), `whoami`,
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

## Public access (without login)

With `MCP_PUBLIC=true` in `.env` (configurator: *MCP → Access without login*; off by
default) the service also answers at `https://<host>/mcp/public`, without OAuth:

- **Who**: anyone, without a DSpace account. Claude.ai / Claude Desktop: *Settings →
  Connectors → Add custom connector*, URL `https://<host>/mcp/public`, no
  authentication step. Claude Code:
  `claude mcp add --transport http repo-public https://<host>/mcp/public`. Any client
  with Streamable HTTP works, with or without OAuth support.
- **What**: `search`, `get_item`, `browse`, `get_full_text` only. No `whoami`, no
  history, no write tools.
- **As whom**: every DSpace REST call is made without a token, whatever the client
  sends, so DSpace answers as to an anonymous visitor of `/server/api`. An item or file
  without READ for Anonymous (embargo, restricted access, a policy removed by an
  administrator) is reported as not found or not public. It adds no data beyond
  DSpace's own anonymous REST API.
- **Limits**: per client address `MCP_RATE_PUBLIC` (default `300/600`, i.e. 300
  requests in 10 minutes) and in total `MCP_RATE_PUBLIC_TOTAL` (default `3000/600`);
  over a limit the answer is HTTP 429 with `Retry-After`. Claude.ai calls from a few
  shared addresses for all its users, so the total limit is the one that protects
  the backend. Client addresses come from Caddy (`MCP_FORWARDED_ALLOW_IPS`).
- **Routing**: nothing to change; Caddy already sends `/mcp/*` to the service.
  `/mcp` with login stays as it is, also for the same users.

Why a separate address and not a "continue without logging in" button on the consent
page: MCP clients decide about login from the server's first answer (401 starts
OAuth, 200 connects), so only a separate address serves clients without OAuth, needs
no client registration or consent page, and keeps `/mcp` meaning "the logged-in user".

Check it: `curl -s https://<host>/mcp/healthz` shows `"public": true`; the
[dspace-mcp](https://github.com/iplweb/dspace-mcp) repository has
`scripts/e2e_public.py`, which connects anonymously, lists the tools and checks that a
given restricted item or file gives no text.

### Extracted text (TEXT bundle)

`get_full_text` gives the text extracted from a file only if the caller may download
that file (DSpace's `canDownload`), on both addresses. This matters because DSpace
copies a file's policies to its text when `filter-media` runs: a file restricted
afterwards keeps a public text file, which DSpace's REST API serves anonymously, but
the MCP server withholds.

By default DSpace keeps the TEXT bundle for administrators only
(`core.authorization.restricted-bundle = TEXT, LICENSE, SWORD`). Then `/mcp/public`,
and logged-in users who are not administrators, get no extracted text; `search` still
finds words of the full text. For public full text, in `.env`:

```
core__P__authorization__P__restricted__D__bundle=LICENSE,SWORD
```

and recreate `backend` and `cron`. Text extracted from then on gets the policies of its
file. Items extracted before the change keep a TEXT bundle that only administrators
can read: delete that bundle (Angular UI: *Edit item → Bitstreams*, or the REST API) and run
`filter-media` for the item again. Decide this per repository: it makes the text of
every public file readable over the REST API, as the files themselves are.

## Settings

`MCP_PUBLIC_URL` (default `${DSPACE_PUBLIC_URL}/mcp`) must be the public address, as
clients see it. `MCP_SECRET_KEY` (generated by `make init`) encrypts the DSpace tokens
the service stores; `MCP_DEFAULT_LANGUAGE` (default `pl` here) sets the language of its
pages.

The server presents itself with the repository's name, so several repositories
connected to one AI client can be told apart: in the MCP `initialize` answer
(`serverInfo.title`), as `resource_name` in
`/.well-known/oauth-protected-resource/mcp`, and in the title and header of the
consent and upload pages. By default the name is DSpace's own: the Site's `dc.title`
in the page's language if the Site has one, otherwise `dspace.name`. It is read from
the public REST API (`/server/api/core/sites`) at startup and every hour, so renaming
the repository needs no restart of `mcp`; while DSpace cannot be reached the server
shows "DSpace repository". `MCP_SERVER_TITLE` in `.env` sets the name explicitly.
The technical name (`serverInfo.name`) stays `dspace`. The server is a separate project with its own releases and documentation of every
`MCP_*` setting: [iplweb/dspace-mcp](https://github.com/iplweb/dspace-mcp). The stack
uses its published image `ghcr.io/iplweb/dspace-mcp`, version `MCP_VERSION` (default
`0.5.0`).

# MCP server (AI clients)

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
clients see it. `MCP_SECRET_KEY` (generated by `make init`) encrypts the DSpace tokens
the service stores; `MCP_DEFAULT_LANGUAGE` (default `pl` here) sets the language of its
pages. The server is a separate project with its own releases and documentation of every
`MCP_*` setting: [iplweb/dspace-mcp](https://github.com/iplweb/dspace-mcp). The stack
uses its published image `ghcr.io/iplweb/dspace-mcp`, version `MCP_VERSION` (default
`0.2.0`).

## Connecting an AI client

**Claude.ai and Claude Desktop connectors** (*Settings → Connectors → Add custom
connector*, address `https://<host>/mcp`) connect from Anthropic's servers, not from
your computer. The repository must therefore be reachable from the internet. A
repository on a private network (an intranet, a VPN such as Tailscale, or a local test
installation) cannot be added as a connector.

**On a private network**, run the connection from your own computer instead:

- **Claude Desktop** through the `mcp-remote` bridge (needs Node.js). In
  *Settings → Developer → Edit Config* (`claude_desktop_config.json`):

  ```json
  {
    "mcpServers": {
      "repository": {
        "command": "npx",
        "args": ["-y", "mcp-remote", "https://<host>/mcp",
                 "--resource", "https://<host>/mcp"]
      }
    }
  }
  ```

  Restart Claude Desktop; it opens the consent page in the browser. `--resource` is
  required: without it `mcp-remote` asks for the site address (`https://<host>/`)
  instead of the MCP server's, and the consent page answers *unknown resource*.

- **Claude Code**: `claude mcp add --transport http repository https://<host>/mcp`,
  then `/mcp` in a session to log in.

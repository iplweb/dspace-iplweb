# Choosing the web interface (Angular or dspace-plain)

The public site can be served by one of two frontends. Exactly one of them
runs; the choice is the `FRONTEND` setting in `.env`:

| `FRONTEND` | Frontend | Service |
|---|---|---|
| `plain` | [dspace-plain-frontend](https://github.com/iplweb/dspace-plain-frontend): pages rendered on the server by a small Node.js program, no Angular, with the `iplweb-*` plugins that bring this stack's additions | `plain` |
| `angular` | the stock DSpace UI (dspace-angular 10.1) with every dspace-iplweb addition, as in earlier releases | `frontend` |

- **A new installation gets `plain`**: `make init`, `make web-configure` (when
  it creates `.env`) and `make adopt-propose` copy `FRONTEND=plain` from
  `.env.example`.
- **An installation from before this setting keeps Angular**: an `.env`
  without `FRONTEND` means `angular` (the default in `docker-compose.yml`), so
  upgrading the stack never changes the interface by itself. The configurator
  shows such an installation as *Angular*.

Everything else is the same with both: the REST API at `/server`, OAI-PMH,
sitemaps, Cronicle at `/cronicle/`, the MCP server, the database, the
assetstore, `site/` and the texts and looks saved in DSpace. DSpace's
`dspace.ui.url` stays `DSPACE_PUBLIC_URL` (links in e-mails). Both frontends
use the same addresses (`/items/<uuid>`, `/entities/…`, `/handle/<handle>`,
`/search`, `/browse/…`, `/communities/…`), so links and bookmarks keep working
after a switch.

## Choosing and switching

- **In the browser** (`make web-configure`): the start page asks it under
  *Web interface*; it is also in the *General* group.
- **In the terminal** (`make configure`): the setting `FRONTEND` on the
  *Stack* tab; its dialog lists the two values with what each means. An
  installation without the setting is told on start that it runs Angular.
- **By hand**: `FRONTEND=plain` or `FRONTEND=angular` in `.env`.

Then:

    make up            # = docker compose up -d

Compose starts the chosen frontend and removes the other one's container;
nothing else restarts. The configurator offers to do this at the end (it
recreates the `frontend` and `plain` services). Switching back works the same
way. Logged-in users have to log in again (the two frontends keep sessions
differently); nothing stored in DSpace changes.

Any other value fails at once with
`service "angular-<value>" not found in frontend-choice.yml`.

### How it works

Compose has no conditions, so `docker-compose.yml` makes the switch with a
small table: the `frontend` and `plain` services extend
`angular-${FRONTEND:-angular}` and `plain-${FRONTEND:-angular}` from
[`frontend-choice.yml`](https://github.com/iplweb/dspace-iplweb/blob/main/frontend-choice.yml),
which gives the chosen one one replica (`deploy.replicas`) and the other none.
The same mechanism as the handle server's `HANDLE_SERVER_ENABLED`: a plain
`docker compose up -d` creates or removes containers to match. It works with
the `docker-compose.behind-proxy.yml` and `docker-compose.adopt.yml`
overlays, which do not touch the frontends.

Both services carry the network alias `ui`, and Caddy
([`proxy/Caddyfile`](https://github.com/iplweb/dspace-iplweb/blob/main/proxy/Caddyfile))
sends everything that is not `/server`, `/mcp`, `/.well-known/…` or
`/cronicle/` to `ui:4000`. Plain listens on port 4000 inside the network too.

## What dspace-plain gets from the stack

The `plain` service does not read the whole `.env` (no database or Cronicle
secrets reach it). `docker-compose.yml` passes what it needs:

| plain setting | From |
|---|---|
| `REST` | `http://backend:8080/server` (inside the network) |
| `PUBLIC_REST`, `PUBLIC_URL` | `DSPACE_PUBLIC_URL` + `/server`, `DSPACE_PUBLIC_URL` |
| `SITE_NAME` | `dspace__P__name` (*Repository name*) |
| languages | `UI_LANGUAGES`, `UI_DEFAULT_LANGUAGE` (plain knows `en` and `pl`; other codes are reported in its log and left out) |
| `SITE_DIR` | the same `site/` directory, mounted read-only: logo, favicon, banner, `css/`, `i18n/` overrides, privacy and end user agreement texts, `appearance/theme.json` |
| `THEME` | `PLAIN_THEME`, default `iplweb`: the look published in the appearance designer (`dspace.cms.theme`); `dspace` = the stock DSpace look, `plain` = plain's own |
| `PLUGINS` | `PLAIN_PLUGINS`, default `iplweb-site,iplweb-site-texts,iplweb-news,iplweb-quick-search,iplweb-share,iplweb-follow,iplweb-citation`: site content, site texts, news, quick search, share, follow and cite, as in the Angular frontend. Error reporting is always loaded |
| `WORKERS` | `UI_INSTANCES` (processes, as for Angular's SSR) |
| `PAGE_SIZE`, `HOME_RECENT` | `DSPACE_SEARCH_PAGESIZE`, `DSPACE_HOMEPAGE_RECENTSUBMISSIONS_PAGESIZE` |
| `QUICK_SEARCH`, `QUICK_SEARCH_PER_GROUP` | `DSPACE_SEARCH_QUICKSEARCH_ENABLED`, `…_RESULTSPERGROUP` |
| share, follow, cite, news | `DSPACE_SHAREBUTTON_ENABLED`, `DSPACE_FOLLOW_ENABLED`, `DSPACE_FOLLOW_RSSICON`, `DSPACE_CITATIONEXPORT_ENABLED`, `…_STYLES`, `…_DEFAULTSTYLE`, `DSPACE_HOMEPAGE_NEWS_PAGESIZE` (same names) |
| error reporting | `SENTRY_DSN`, `SENTRY_DSN_FRONTEND`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` ([Error reporting](error-reporting.md)) |
| `TRUST_PROXY` | `private` (Caddy, on the stack's network) |

plain's own settings can be put in `.env` under their names and are passed on
when set: `INSTANT_NAV`, `COLOR_SCHEME`, `MARKDOWN_ENABLED`, `COOKIE_CONSENT`,
`END_USER_AGREEMENT`, `SESSION_IDLE_MS`, `CACHE_MAX`, `CACHE_TTL_MS`,
`ANGULAR_URL`, `ACCESS_LOG` (meanings in plain's README, *Configuration*).
Unset, plain's defaults apply. Another variable needs a line in the `plain`
service of `docker-compose.yml`.

The image is `PLAIN_IMAGE`, by default
`ghcr.io/iplweb/dspace-plain-frontend:0.1.1`, the release this stack version
is tested with (`make check-version` keeps the default and the docs in step).
`make pull` fetches it with the other images.

## What dspace-plain does differently, and its limits

plain covers what dspace-angular 10.1 offers to visitors and, after login,
MyDSpace, submission and workflow, editing of items, bitstreams, communities
and collections, and the administration sidebar
([parity: anonymous](https://github.com/iplweb/dspace-plain-frontend/blob/main/docs/parity-anonymous.md),
[authenticated](https://github.com/iplweb/dspace-plain-frontend/blob/main/docs/parity-authenticated.md)),
and the additions of this stack: appearance designer (*Administration →
Appearance*), news and its editor, site texts editor, quick search, share,
cite and follow ([parity with dspace-iplweb](https://github.com/iplweb/dspace-plain-frontend/blob/main/docs/parity-iplweb.md)).
Some parts are tested only without a real backend configuration (advanced
workflow, ORCID, request-a-copy, DOI registration, external login methods): try
them on a test copy before relying on them.

Differences that matter in this stack:

- **The scheduled tasks panel (`/cronicle/`) needs the Angular login.** Its
  login bridge (cron-auth, [Scheduled tasks](cronicle.md)) recognises the
  Angular UI's session cookie; plain's session is kept on its server. With
  plain, administrators reach Cronicle through its direct port with Cronicle's
  own login (`CRON_PORT`, bound to `127.0.0.1`: an SSH tunnel,
  `ssh -L 3012:127.0.0.1:3012 server`, then `http://localhost:3012`, user
  `admin`, password `CRON_ADMIN_PASSWORD`), or switch to Angular for the
  task.
- **The MCP server's consent page** recognises an Angular login too; with
  plain it asks for the DSpace e-mail and password instead ([MCP server](mcp.md)).
- **Angular's UI settings are mostly not read**: `site/ui/config.yml` and the
  `DSPACE_*` variables other than those in the table above have no effect.
  Their counterparts are plain's own variables (e.g. `MARKDOWN_ENABLED=1`
  for `DSPACE_MARKDOWN_ENABLED=true`, `COOKIE_CONSENT=0` for
  `DSPACE_INFO_ENABLECOOKIECONSENTPOPUP=false`). If you set such a UI setting
  for Angular, set plain's one too before switching.
- **Looks are close, not identical.** The appearance designer's layouts and
  palettes are re-implemented on plain's HTML; custom CSS written for
  Angular's markup (`#main-site-header`, `ds-…` elements) does nothing there.
  The quick search is a list under the header field instead of a dialog.
- **Other operations**: `make error-reporting-test` sends its frontend test
  from the frontend that runs. The contrast checks of the appearance
  engine (`scripts/appearance-contrast.py`) are written for the Angular pages.

### Do administrators still need Angular?

Not for repository work: submission, workflow, editing and the administration
pages are in plain. The one stack feature tied to an Angular login is the
Cronicle panel at `/cronicle/` (above). Running Angular next to plain, for
example on a separate address for staff, is not offered: only one frontend
runs, DSpace knows one UI address (`dspace.ui.url`, used in e-mail links),
and a second public UI would need its own host name, certificate and CORS
settings. When something is only possible in Angular, switch to it
(`FRONTEND=angular`, `make up`, about a minute until its server-side
rendering is ready) and back.

# Choosing the web interface (Angular or dspace-plain)

The public site can be served by one of two frontends. Exactly one of them
runs; the choice is the `FRONTEND` setting in `.env`:

| `FRONTEND` | Frontend | Service |
|---|---|---|
| `plain` | [dspace-plain-frontend](https://github.com/iplweb/dspace-plain-frontend): pages rendered on the server by a small Node.js program, no Angular, with the `iplweb-*` plugins that bring this stack's additions | `plain` |
| `angular` | the stock DSpace UI (dspace-angular 10.2) with every dspace-iplweb addition, as in earlier releases | `frontend` |

- **A new installation gets `plain`**: `make init` and `make web-configure`
  (when it creates `.env`) copy `FRONTEND=plain` from `.env.example`.
- **An adopted installation keeps Angular**: `make adopt-propose` writes
  `FRONTEND=angular`, since the site being taken over ran dspace-angular and
  its UI settings are Angular's ([Adopting](adopt.md)). Switch afterwards if
  you want plain.
- **plain's image is built for amd64 (x86-64) only**, and no arm64 build is
  planned. On an arm64 host (Ampere, Graviton, Raspberry Pi, Apple silicon in
  a Linux VM) choose `angular`; the configurator warns there and proposes
  Angular for a new `.env`.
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
| `PLUGINS` | `PLAIN_PLUGINS`, default `iplweb-site,iplweb-site-texts,iplweb-news,iplweb-quick-search,iplweb-share,iplweb-follow,iplweb-citation,iplweb-session-info`: site content, site texts, news, quick search, share, follow and cite, as in the Angular frontend, and the session check for the Cronicle login (below). Error reporting is always loaded. A list of your own should keep `iplweb-session-info`, or `/cronicle/` shows an error to plain users |
| `WORKERS` | `UI_INSTANCES` (processes, as for Angular's SSR) |
| `PAGE_SIZE`, `HOME_RECENT` | `DSPACE_SEARCH_PAGESIZE`, `DSPACE_HOMEPAGE_RECENTSUBMISSIONS_PAGESIZE` |
| `QUICK_SEARCH`, `QUICK_SEARCH_PER_GROUP` | `DSPACE_SEARCH_QUICKSEARCH_ENABLED`, `…_RESULTSPERGROUP` |
| share, follow, cite, news | `DSPACE_SHAREBUTTON_ENABLED`, `DSPACE_FOLLOW_ENABLED`, `DSPACE_FOLLOW_RSSICON`, `DSPACE_CITATIONEXPORT_ENABLED`, `…_STYLES`, `…_DEFAULTSTYLE`, `DSPACE_HOMEPAGE_NEWS_PAGESIZE` (same names) |
| error reporting | `SENTRY_DSN`, `SENTRY_DSN_FRONTEND`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` ([Error reporting](error-reporting.md)) |
| `BPP_URL` | the same name: authors with a `bpp:` authority key link to their BPP page ([Configuration](configuration.md#authors-with-authority-keys-bpp)) |
| `HANDLE_INTERNAL_ONLY` | the same name: `1` = no handles shown to people, items cited by DOI or `/items/<uuid>` ([Handles internal only](handle-server.md#handles-internal-only)) |
| `HIDE_RESULT_ABSTRACTS` | the same name: `off`, `collections` or `all` ([Abstracts in result lists](#abstracts-in-result-lists)) |
| `COLLECTION_SORT` | the same name: the order of community and collection pages, e.g. `dc.date.issued,DESC` ([Order of community and collection pages](#order-of-community-and-collection-pages)) |
| `SEARCH_VIEWS`, `COVERS_COLUMNS`, `COVERS_COLUMNS_DEFAULT` | the same names: the views of search results and the covers in a row ([Views of search results](#views-of-search-results)) |
| `STATISTICS_SOLR` | the same name, default `http://solr:8983/solr` (the stack's Solr): `/statistics` shows the countries, with a world map, and cities of the whole repository from the statistics core, which DSpace's usage reports do not give for the Site. `STATISTICS_SOLR=` (empty) in `.env` leaves them out |
| `TRUST_PROXY` | `private` (Caddy, on the stack's network) |
| yes/no settings | `MARKDOWN_ENABLED`, `COOKIE_CONSENT`, `END_USER_AGREEMENT`, `RATE_LIMIT_RETRY`, or when unset Angular's `DSPACE_MARKDOWN_ENABLED`, `DSPACE_INFO_ENABLECOOKIECONSENTPOPUP`, `DSPACE_INFO_ENABLEENDUSERAGREEMENT`, `DSPACE_RATELIMITRETRY_ENABLED` |

plain's own settings can be put in `.env` under their names and are passed on
when set: `INSTANT_NAV`, `COLOR_SCHEME`, `MARKDOWN_ENABLED`, `COOKIE_CONSENT`,
`END_USER_AGREEMENT`, `SESSION_IDLE_MS`, `CACHE_MAX`, `CACHE_TTL_MS`,
`ANGULAR_URL`, `ACCESS_LOG` (meanings in plain's README, *Configuration*).
Unset or empty, plain's defaults apply. Yes/no settings take `true`/`false`
as well as `1`/`0` (also `yes`/`no`, `on`/`off`). Another variable needs a line in the `plain`
service of `docker-compose.yml`.

The image is `PLAIN_IMAGE`, by default
`ghcr.io/iplweb/dspace-plain-frontend:0.1.40`, the release this stack version
is tested with (`make check-version` keeps the default and the docs in step).
`make pull` fetches it with the other images. It exists for `linux/amd64`
only: on an arm64 host `make pull` fails for it (*no matching manifest*), so
use `FRONTEND=angular` there. Releases after 0.4.0 publish the stack's own
images for `linux/amd64` only too, so an arm64 host also builds them with
`make build` ([Installation](installation.md)).

### Abstracts in result lists

Under each result the list shows the cover, the type, the title, the authors,
the year and publisher and, by default, two or three lines of the abstract.
`HIDE_RESULT_ABSTRACTS` in `.env` (configurator *Appearance*) leaves the
abstract out, the rest of the card stays as it is:

| Value | Abstract in result lists |
|---|---|
| `off` (default) | shown everywhere, as in standard DSpace |
| `collections` | not on community and collection pages (their search and browse tabs); search, browse and the home page still show it |
| `all` | not in any result list: also `/search`, browse by title or date, the home page's recent items, list and grid view |

Item pages always keep the abstract; so do MyDSpace, the workflow and the
administrators' search. The short descriptions of communities and collections
in a list are not abstracts and stay. Apply with `make up` (recreates `plain`).
Only dspace-plain has it (the Angular frontend shows the abstract as before),
since dspace-iplweb 0.4.1 (dspace-plain-frontend 0.1.8).

### Order of community and collection pages

A community or collection page lists its items by the date they were added to
the repository, newest first, as standard DSpace does. `COLLECTION_SORT` in
`.env` (configurator *Search*) picks another order for a visitor who has not
chosen one:

| Value | Items listed by |
|---|---|
| `dc.date.accessioned,DESC` (default) | date added, newest first, as in standard DSpace |
| `dc.date.issued,DESC` | publication date, newest first |
| `dc.title,ASC` | title, A–Z |

Any `<field>,ASC` or `<field>,DESC` that DSpace's discovery configuration
offers as a sort option works (they are the entries of the page's sort menu);
another field or order means the date added, and a malformed value is
reported in plain's log at start. The sort menu shows the order in use and
still changes it, and `/search` keeps sorting by relevance. Apply with
`make up` (recreates `plain`). Only dspace-plain has it (the Angular frontend
lists by date added as before), since dspace-iplweb 0.4.2
(dspace-plain-frontend 0.1.9).

### Views of search results

Search results, and the item lists of community and collection pages, come in
views the visitor switches between with the buttons above the filters:

| View | What it shows |
|---|---|
| `list` | the list, as standard DSpace |
| `cards` | not in standard DSpace: horizontal cards, the whole cover on a small A4 sheet on the left (or the generated title page), the title, up to three authors, year · publisher and the abstract on the right, a long abstract faded out after five lines; two columns where there is room; the whole card is the link |
| `grid` | cards as in standard DSpace: thumbnail, title, date and authors, abstract; plain shows the whole thumbnail and makes the whole card the link |
| `covers` | not in standard DSpace: the whole covers on sheets of A4 proportions, the title and "year · first author" under them; an item without a thumbnail gets a title page of its authors, title and year |

Three settings in `.env` (configurator *Search*):

- `SEARCH_VIEWS` — the views of the switch, in its order; the first is the
  default. Default `list,cards,grid,covers`. `list,cards,covers` drops the grid;
  `covers,list` opens the results as covers; one view alone hides the switch.
- `COVERS_COLUMNS` — how many covers a row may have; the covers view shows a
  *Covers in a row* choice of them. A range `2-5` (default) or a list `3,4,5`,
  from 2 to 6; one number, e.g. `4`, means no choice. A narrow screen shows
  fewer, a cover is at least 8 rem wide (two on a phone).
- `COVERS_COLUMNS_DEFAULT` — covers in a row before the visitor chooses
  (default 4); one of `COVERS_COLUMNS`, else the nearest.

The choice of view (`?view=`) and of columns (`?cols=`) stays in the address
while filtering, sorting and paging. Apply with `make up` (recreates `plain`).
Only dspace-plain has them; the Angular frontend has its list and grid as
before. Since dspace-iplweb 0.4.10 (dspace-plain-frontend 0.1.21); the cards view since
0.4.11 (dspace-plain-frontend 0.1.23).

### Text of the OIDC login button

With OIDC login on (e.g. Microsoft 365 through Entra ID,
[reference/backend/authentication-oidc.md](reference/backend/authentication-oidc.md)),
the login page and the header's login menu show standard DSpace's "Log in
with OIDC" button, which means little to the people of the institution.
`LOGIN_LABEL_OIDC` in `.env` (configurator *Accounts*) gives it the site's own
text:

    LOGIN_LABEL_OIDC=pl=Zaloguj przez Microsoft 365|en=Log in with Microsoft 365

Texts by language are separated by `|`; one text without `lang=` is used for
every language; a language left out, and an empty value, keep "Log in with
OIDC". Apply with `make up` (recreates `plain`). Only dspace-plain has it (in
the Angular frontend the text is the translation key `login.form.oidc` in
`site/i18n/<lang>.json`), since dspace-iplweb 0.4.3 (dspace-plain-frontend
0.1.10).

### Failed OIDC login

When the OIDC login fails after the provider's page (the account has no email
address, the DSpace account is blocked, no account and self-registration off,
an expired code…), the backend sends the visitor to the front end's `/error`
page with the reason instead of leaving them on the REST API's bare 401 page
([upstream-differences.md](upstream-differences.md#failed-oidc-login-on-the-uis-error-page)).
Both front ends show the reason in English and Polish; dspace-plain also offers
*Log in again*. The texts name no provider ("the external login service"); a
site can reword them in `site/i18n/<lang>.json`, e.g. for Microsoft 365:

    { "plain:auth.error-page.oidc.email-missing": "Logowanie przez Microsoft 365 nie powiodło się: konto nie ma adresu e-mail. Skontaktuj się z administratorem repozytorium." }

for dspace-plain (keys `plain:auth.error-page.oidc.<reason>`), or
`"error-page.oidc.email-missing": "…"` for Angular. Reasons:
`email-missing`, `account-disabled`, `registration-disabled`, `generic-error`
and `email-unverified` (DSpace 10.2's check; Microsoft 365 needs
`authentication-oidc.login.disable-email-verified = true`). Since dspace-plain-frontend 0.1.23.

### Versions in the footer

The footer's line "DSpace software copyright © 2002-… LYRASIS" goes on with
the stack's credit, and the names carry the versions the site runs: "DSpace
software 10.2 copyright © 2002-… LYRASIS with dspace-iplweb 0.5.2
improvements", in plain "… and the dspace-plain 0.1.28 front end" (in Polish
"oprogramowanie DSpace 10.2 … wraz z poprawkami dspace-iplweb 0.5.2 i
front-endem dspace-plain 0.1.28"). The Angular image knows both versions;
`docker-compose.yml` gives plain the stack's as `DSPACE_IPLWEB_VERSION` and
DSpace's as `DSPACE_VERSION`, plain knows its own. `CREDIT_VERSIONS=0` in
`.env` leaves the versions out (apply with `make up`, recreates the
frontend). "Insert the standard bar" in *Site texts* puts the versions in
too; a custom bottom bar has only what it says. Versions in plain since
dspace-iplweb 0.4.4 (dspace-plain-frontend 0.1.11); the DSpace version and
the versions in the Angular footer since 0.5.3 (the DSpace one in plain with
dspace-plain-frontend 0.1.28).

### Home page editor

With the portal home page (`iplweb-portal` in `PLAIN_PLUGINS`), site
administrators edit the home page in the browser: **Administration → Home
page** (`/admin/home-page`). Every part is a form: the banner, the
"Popular" chips, the counters, the collection cards, recent items, Browse,
the "For authors" box, the top bar, the name next to the logo, the header
menu, the footer and the page width. Texts have a Polish and an English
field. The preview on the right shows the home page with the draft;
**Publish** makes it the site's, at once, without restarting anything.

- The cards are the repository's own collections (or communities): pick an
  icon, move them up and down. Their names and descriptions stay in DSpace
  (the link "name and description in DSpace" opens the collection's edit
  page); a new collection shows by itself.
- The counters: tick, order, own label, "hide below". "Online now" counts
  people who opened a page in the last 15 minutes (5–60), in plain's memory
  only: a salted hash of address and browser, no cookie, nothing written,
  reset on a restart. Downloads and views come from the statistics Solr
  (`PORTAL_SOLR`, the stack's Solr by default; empty in `.env` = these
  counters are off). The address is a server setting: the editor cannot
  change it.
- **History, file, JSON**: earlier published versions to load back, the
  draft as JSON or a file in the format of `site/portal.json`, and "Remove
  the settings from DSpace", after which the site shows `site/portal.json`
  again.

Storage: the Site object's `dspace.cms.portal` (one JSON value), the
earlier versions on the Administrator group's `dspace.cms.portal-history`
(not sent to visitors), as the appearance designer keeps the theme. Both
fields come from `iplweb-cms-types.xml`, loaded at every start, so an
upgraded installation has them. While nothing is published the site shows
`site/portal.json`, as before; a published version replaces the file as a
whole. `PORTAL_EDITOR=false` hides the editor; `PORTAL_EDITOR=content` keeps it to the content (texts, links, chips, cards, counters, which parts show) and leaves the look as it is (page width, style and size of the top bar and the menu, the phone header, colours: as in `site/portal.json`), for a site whose look is fixed, e.g. with the appearance designer off (`APPEARANCE_DESIGNER=0`). Details: dspace-plain's
`docs/portal.md`.

## Cronicle and MCP with plain

Administrators logged in through plain open `/cronicle/` as with Angular. The
login bridge (cron-auth, [Scheduled tasks](cronicle.md)) cannot read plain's
session itself: plain keeps the DSpace token on its server and gives the
browser only an opaque cookie, `plain_session`. So cron-auth sends that
cookie, and nothing else, to plain's `GET /_iplweb/session-info` (plugin
`iplweb-session-info`) at `http://plain:4000` inside the stack's network.
plain checks the session's token with DSpace, as cron-auth does for Angular
(the logged-in user, and `administratorOf` on the Site object, fresh on each
call), and answers with the e-mail, name and whether the user is a site
administrator, without the token. cron-auth then issues its own
panel cookie as before.

- Not an administrator, not logged in or a stale cookie: refused as with
  Angular. While an administrator impersonates another user (*Impersonate*
  on an e-person) plain answers *not an administrator*.
- The endpoint is not public: Caddy answers `/_iplweb/session-info` with 404,
  and plain refuses any request that came through a proxy (it carries
  `X-Forwarded-For`).
- The *Log in* link of the panel's login page goes to plain's login with a
  return address, so after logging in the browser comes back to `/cronicle/`.

The [MCP server](mcp.md) acts in DSpace as the user, so it needs the token
itself: its consent page sends the same cookie to
`/_iplweb/session-info/token` (plain's `SESSION_TOKEN_HANDOVER=1`, set by the
stack) and then gets a token of its own from DSpace. That address is refused to
browsers as well as through the proxy, so a script in a page cannot read the
token, and it gives none while an administrator impersonates another user.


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

- **The MCP server's consent page** recognises an Angular login too; with
  plain it asks for the DSpace e-mail and password instead ([MCP server](mcp.md)).
- **Angular's UI settings are mostly not read**: `site/ui/config.yml` and the
  `DSPACE_*` variables other than those in the table above have no effect.
  Their counterparts are plain's own variables (e.g. `COLOR_SCHEME`,
  `INSTANT_NAV`). If you set such a UI setting for Angular, look for plain's
  one before switching.
- **Looks are close, not identical.** The appearance designer's layouts and
  palettes are re-implemented on plain's HTML; custom CSS written for
  Angular's markup (`#main-site-header`, `ds-…` elements) does nothing there.
  The quick search is a list under the header field instead of a dialog.
- **Other operations**: `make error-reporting-test` sends its frontend test
  from the frontend that runs. The contrast checks of the appearance
  engine (`scripts/appearance-contrast.py`) are written for the Angular pages.

### Do administrators still need Angular?

Not for repository work: submission, workflow, editing and the administration
pages are in plain, and the Cronicle panel accepts plain's login. Running Angular next to plain, for
example on a separate address for staff, is not offered: only one frontend
runs, DSpace knows one UI address (`dspace.ui.url`, used in e-mail links),
and a second public UI would need its own host name, certificate and CORS
settings. When something is only possible in Angular, switch to it
(`FRONTEND=angular`, `make up`, about a minute until its server-side
rendering is ready) and back.

# Configuration

Everything site-specific is in two places next to `docker-compose.yml`:

- **`.env`** — settings (key = value), created by `make init` from `.env.example`;
- **`site/`** — content files (logo, texts, licence, CSS), see [Site content](site.md).

Neither needs an image rebuild. After a change:

| Changed | Apply with |
|---|---|
| `.env` | `docker compose up -d` (recreates the services whose settings changed) |
| `site/` frontend files | `docker compose restart frontend` (with `FRONTEND=plain`: `restart plain`) |
| `site/` licence, `dspace-config/` | `docker compose restart backend cron` |

`make web-configure` (in the browser) and `make configure` (in the terminal) edit
`.env` interactively, with every setting described (see
[Configurator](configurator.md)).

## How `.env` reaches the services

`.env` is used in two ways:

1. **Compose variables** (`${VAR}` in `docker-compose.yml`): image registry, ports,
   resource limits, the public URL. These are the stack's own settings, all
   listed with comments in `.env.example`.
2. **Container environment**: the whole file is passed (`env_file`) to the
   `backend`, `frontend`, `cron` and `db` containers. This is how any DSpace or UI
   setting can be set without a file in the image. (The `plain` frontend, used
   with `FRONTEND=plain`, gets only selected variables, mapped from these: see
   [Web interface](frontend.md#what-dspace-plain-gets-from-the-stack).)

### DSpace backend (`dspace.cfg`, `modules/*.cfg`)

Any configuration key, as an environment variable with **dots written as `__P__`
and dashes as `__D__`**:

| `dspace.cfg` key | `.env` |
|---|---|
| `dspace.name` | `dspace__P__name=Repozytorium` |
| `mail.server.port` | `mail__P__server__P__port=587` |
| `handle.prefix` | `handle__P__prefix=123456789` |
| `webui.supported.locales` | `webui__P__supported__P__locales=pl, en` |

Environment variables win over `local.cfg` and `dspace.cfg`. Multi-valued keys take
a comma-separated list. A `$` in a value must be written `$$` (Compose expands
`$VAR` in `.env`); the configurator does this for you. The reference of all keys
with their defaults and descriptions: [settings reference](reference/index.md).

The values that wire the containers together (database URL, Solr URL,
`dspace.dir`, `dspace.server.url` and `dspace.ui.url` derived from
`DSPACE_PUBLIC_URL`) are set in `docker-compose.yml` and should not be overridden.

For long or multi-line values, a `local.cfg` can be put in
`site/dspace-config/local.cfg` ([Site content](site.md#dspace-configuration-files)).

### UI (Angular `config.yml`)

`DSPACE_` + the path in `config.yml`, upper case, levels joined with `_`:

| `config.yml` | `.env` |
|---|---|
| `markdown.enabled: true` | `DSPACE_MARKDOWN_ENABLED=true` |
| `cache.serverSide.anonymousCache.max: 100` | `DSPACE_CACHE_SERVERSIDE_ANONYMOUSCACHE_MAX=100` |

Only single values (text, numbers, true/false) can be set this way; lists (themes,
languages, ...) go into `site/ui/config.yml`. The REST address of the UI is
derived from `DSPACE_PUBLIC_URL` and needs nothing else.

## UI languages

    UI_LANGUAGES=pl,en          # languages in the menu, in this order
    UI_DEFAULT_LANGUAGE=pl      # optional; default = the first one

The language switcher shows exactly these languages, in this order. Visitors get
the language of their browser if it is in the list, else the default; logged-in
users get the language of their profile. Unset `UI_LANGUAGES` = all ~35 languages
of the release. Codes are those of dspace-angular (`pl`, `en`, `de`, `uk`, `cs`,
`pt-BR`, `sr-lat`, ...); an unknown code is reported in the frontend log and
skipped. Apply with `docker compose up -d frontend`.

DSpace 10 has no separate "default language": the default is the UI's
`fallbackLanguage`, which is also used for translations missing in the current
language. At start the frontend writes `config/config.prod.yml` (read after
`config.yml`) with the language list and `fallbackLanguage`; `site/ui/config.yml` and `DSPACE_*` variables
are read after it. (The variable is not called `DSPACE_UI_LANGUAGES` because
`DSPACE_UI_*` is the UI's own namespace for its `ui:` section.)

On the backend side the stack derives `webui.supported.locales` (the
languages users can choose in their profile) from `UI_LANGUAGES` and
`default.locale` (the language of licences and e-mails when a request asks for
none) from `UI_DEFAULT_LANGUAGE`, else the first of `UI_LANGUAGES`;
`webui__P__supported__P__locales` / `default__P__locale` in `.env` win.
`default__P__language` is something else: the language code given to new
metadata values.

## Mail

    mail__P__server=smtp.example.com
    mail__P__server__P__port=587
    mail__P__server__P__username=repozytorium@example.edu.pl
    mail__P__server__P__password=...
    mail__P__extraproperties=mail.smtp.starttls.enable=true
    mail__P__from__P__address=repozytorium@example.edu.pl
    mail__P__admin=admin@example.edu.pl
    feedback__P__recipient=admin@example.edu.pl

Test: `make dspace ARGS=test-email`.

## E-mails

The backend image has a Polish version of every DSpace e-mail template
(`/dspace/config/emails/<name>_pl`, 32 of them: new workflow task, submission
approved or rejected, registration, password change, request for a copy, export
and import, subscriptions, COAR Notify, and the alerts for administrators). The
language of the e-mails is set with

    MAIL_LANGUAGE=pl            # optional; default = the default UI language

- **Unset**: the language of `default.locale`, i.e. `UI_DEFAULT_LANGUAGE`, else
  the first of `UI_LANGUAGES`. With `UI_LANGUAGES=pl,en` every e-mail is
  Polish; with `en` first, or without `UI_LANGUAGES`, nothing changes.
- **`pl`**: at every start of `backend` and `cron` the Polish versions become
  the templates DSpace falls back to (`<name>_pl` copied over `<name>`; the
  originals are saved and restored when the setting changes), and the field
  labels of subscription e-mails (*Title*, *Author(s)*) become *Tytuł*,
  *Autor(zy)*. Every e-mail is then Polish, whoever triggers it, including
  English-speaking users of a bilingual site.
- **`en`**: upstream's behaviour: English, Polish only when DSpace picks the
  locale `pl` for that e-mail (below).

Upstream DSpace chooses `<name>_<lang>` by a locale that depends on the e-mail;
without the setting above, an English template is sent whenever that locale is
not Polish:

| Locale | E-mails (templates) |
|---|---|
| The request: `Accept-Language` of the browser or client, if it is one of `webui.supported.locales`, else the logged-in user's language, else `default.locale` | `submit_task` (to the reviewers, in the language of the person whose action started the task), `register`, `change_password`, `orcid`, `validation_orcid`, `welcome`, `registration_notify`, `feedback`, `request_item.author`, `request_item.admin`, `request_item.granted`, `request_item.granted_token`, `request_item.rejected`, `internal_error` (workflow) |
| The recipient's language (profile), if it is one of `webui.supported.locales`, else `default.locale` | `submit_archive`, `submit_reject`, `flowtask_notify`, `subscriptions_content`, `export_success`, `export_error`, `batch_import_success`, `batch_import_error` |
| The current user's language, else `default.locale` (LDN processing) | `coar_notify_accepted`, `coar_notify_endorsed`, `coar_notify_rejected`, `coar_notify_rejected_resubmission`, `coar_notify_relationship`, `coar_notify_reviewed` |
| The JVM's locale (`en_US` in the image), not `default.locale` | `harvesting_error`, `doi_maintenance_error`, `qaevent_admin_notification`, `internal_error` (search index) |
| None: always the base file | `healthcheck` |

That is why the setting replaces the base files instead of relying on
`default.locale` alone: a REST client without `Accept-Language`, a reviewer
whose submitter used the English interface and the alerts of the scheduled
tasks would otherwise still get English.

A few texts come from DSpace's code, not from a template; the Polish templates
translate the known ones: the task description `New task available.`
(`submit_task`), the DOI actions `Register`/`Reserve`/`Update`
(`doi_maintenance_error`), and the subscription headings (*New items*, ...,
`Messages_pl.properties` in the additions module). Values such as a curation
task's result or a QA topic stay as DSpace writes them.

Own templates: a file in `site/dspace-config/emails/` replaces the image's
(see [Site content](site.md#dspace-configuration-files)), and an own
`<name>` there is kept as it is with `MAIL_LANGUAGE=pl` too; put an own
Polish text in `<name>_pl` to have it used in both roles. Copy the image's
version first: `docker compose cp backend:/dspace/config/emails/submit_task_pl
site/dspace-config/emails/`. Apply with `make up` (recreates `backend` and
`cron`).

With `HANDLE_INTERNAL_ONLY=1` the Polish templates that DSpace gives the item's
handle (`submit_archive`, `request_item.author`, `request_item.granted`,
`request_item.granted_token`, `request_item.rejected`) leave it out; upstream's
English ones do not ([Handles internal only](handle-server.md#handles-internal-only)).

## Usage statistics: country and city (GeoIP)

DSpace puts a country and city on every view and download it records in the
usage statistics (Solr core `statistics`) by looking up the visitor's IP
address in a local MMDB database (`usage-statistics.dbfile`). Upstream ships
no database, and without one the country and city reports stay empty. The
stack downloads one to the `geoip` volume (`/dspace/geoip/city.mmdb`):

- at backend start, when the file is missing or older than 40 days
  (`dspace-geoip-update`, about 60 MB to download, 125 MB on disk); a failed
  download (no Internet access) does not stop the backend, an older file stays
  in use;
- monthly, on the 3rd, by the Cronicle task *geoip-update*
  ([Scheduled tasks](cronicle.md)). DSpace reads the file when the REST API
  starts, so a refreshed database is used from the next backend restart.

The lookup runs on the server: IP addresses are not sent anywhere.

Sources (`GEOIP_SOURCE` in `.env`):

- `dbip` (the default): [DB-IP](https://db-ip.com) *IP to City Lite*, free,
  no account. Its licence, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/),
  requires attribution: the privacy statement template
  (`site.example/texts/privacy.*.html`, *Recipients*) has a paragraph with the
  link; keep it in your `site/texts/` (installations made before this release:
  copy it there).
- `maxmind`: MaxMind GeoLite2 City, with a free MaxMind account; chosen
  automatically when `MAXMIND_LICENSE_KEY` is set:

        MAXMIND_ACCOUNT_ID=123456
        MAXMIND_LICENSE_KEY=...

- `off`: nothing is downloaded and `usage-statistics.dbfile` is not set
  (statistics without country and city).

An own database (e.g. a commercial GeoIP2 City file kept up to date by
MaxMind's `geoipupdate`): mount it into `backend` and `cron` and set
`usage__D__statistics__P__dbfile=/path/in/the/container.mmdb`; the stack then
downloads nothing.

Refresh by hand: `docker compose exec backend dspace-geoip-update`, then
`docker compose restart backend`. Check that the database is in use: the
backend log has no `GeoLite Database file is missing` error, and new records
in the `statistics` core have `countryCode` and `city`.

Records made before the database was installed have no country or city
(DSpace looks the IP address up only when the view is recorded). Add them
afterwards with

    docker compose exec backend dspace-geoip-backfill [--dry-run]

It reads every event of the `statistics` core that has an `ip` and no
`countryCode`, looks the address up in the same database with the same library
as DSpace, and writes the event back with the fields DSpace sets (`countryCode`,
`continent`, `city`, `latitude`, `longitude`); nothing else changes, as every
field of the statistics schema is stored. Addresses the database does not know
are left as they are. Run again, it continues with the events still without a
country. `scripts/import.sh` (and so `make adopt`) runs it after importing
statistics, once the site is up again. Measured: 8.7 million events, 260,000
distinct addresses, about 25 minutes for the reading alone.

## Authors with authority keys (BPP)

A repository fed from the BPP bibliography (Bibliografia Publikacji
Pracowników) gets its authors with BPP's identifiers, so that each author can
link to their page in BPP. DSpace keeps such an identifier as the *authority
key* of the metadata value, next to the name. Upstream refuses a key on a
field that is not authority controlled (*"is not authority controlled but
authorities were provided"*), and `dc.contributor.author` is not, unless an
authority source (an ORCID lookup, a list of people) is configured for it.

    AUTHOR_AUTHORITY_KEYS=true     # backend and cron: authors and editors take keys
    BPP_URL=https://bpp.example.edu.pl   # plain frontend: links to BPP

`AUTHOR_AUTHORITY_KEYS=true` makes `dc.contributor.author` and
`dc.contributor.editor` accept a key (`authority.controlled.<field> = true`),
without an authority source and without requiring one: the submission form is
unchanged (no lookup, names typed by hand, no key needed), and a value without
a key is stored as before. Search, facets and the author browse keep going by
the name only (`discovery.index.authority.ignore.<field>` and
`discovery.browse.authority.ignore.author` = `true`), so *Kowalski, Jan* with
a BPP key and the same name typed by hand stay one facet value and one browse
entry, and no key is shown there. The backend and cron add these keys to
`config/modules/authority.cfg` at start, so the command line
(`make dspace ARGS=…`) uses them too. (The browse setting needs the stack's
[patch](upstream-differences.md#author-browse-without-authority-keys):
with upstream's code the setting still files a value with a key under its key, and one without as `…###null`.) Any of these keys set
explicitly in `.env` or `local.cfg` wins, e.g. `discovery__P__index__P__authority__P__ignore__P__dc__P__contributor__P__author=false`
for facets by key once an authority source is configured. Unset or `false`:
upstream's behaviour.

The key BPP sends is `bpp:<BPP author id>`, or
`bpp:<id>|orcid:<ORCID iD>` when the author has one, with confidence 600
(*accepted*), e.g. as a REST patch of an item:

    [{"op": "add", "path": "/metadata/dc.contributor.author/-",
      "value": {"value": "Kowalski, Jan", "authority": "bpp:123|orcid:0000-0002-1825-0097",
                "confidence": 600}}]

The REST API returns the key with the value (`authority`, `confidence`), so do
OAI-PMH formats that carry keys (`xoai`); `oai_dc` and the other crosswalks
give the name only. With `BPP_URL` set, the plain frontend shows a small
*w BPP* / *in BPP* link after each author with a `bpp:` key, to
`<BPP_URL>/bpp/autor/<id>/`, and the ORCID iD icon linking to
`https://orcid.org/<id>` when the key has one; the name still searches the
repository. Without `BPP_URL` no link is shown. Apply both with `make up`. No
reindex is needed to turn it on (no value can have a key before). Turning it
off later keeps the stored keys, which upstream's author browse then lists as
separate entries: remove the keys first, or reindex after turning it back on.

## Author suggestions (BPP and ORCID)

While someone types an author or an editor in the submission form, a list
under the field offers people from the BPP bibliography of the institution
and from the ORCID registry. Choosing one stores the name with its key, as
the BPP export does (see [above](#authors-with-authority-keys-bpp)); a name
that is not on the lists is kept as typed, without a key.

    AUTHOR_SUGGEST=bpp            # or bpp,orcid, or orcid; unset = off
    BPP_URL=https://bpp.example.edu.pl
    # AUTHOR_SUGGEST_BPP_AUTHORS=employees   # or all
    # AUTHOR_SUGGEST_ORCID_CLIENT_ID=APP-XXXXXXXXXXXXXXXX
    # AUTHOR_SUGGEST_ORCID_CLIENT_SECRET=…

![The author list of the submission form (dspace-plain): people from BPP with their unit and ORCID iD, and the option that keeps what was typed](img/author-suggest.png)

Then `make up`. `AUTHOR_SUGGEST` turns on the authority keys of
`AUTHOR_AUTHORITY_KEYS` too (it needs them), and adds the authority source
`IplwebAuthor` (`pl.iplweb.dspace.authority.BppOrcidAuthorAuthority`) for
`dc.contributor.author` and `dc.contributor.editor`, with
`choices.presentation = suggest` and an open vocabulary
(`choices.closed = false`), in `config/modules/authority.cfg`. The form
definition in the REST API then names the vocabulary for these fields, and
both interfaces suggest from
`/server/api/submission/vocabularies/IplwebAuthor/entries?filter=…` (logged-in
users only): dspace-plain with its own list (keyboard, screen readers, the
last option keeps what was typed), dspace-angular with its typeahead.

What is suggested, in this order, at most 10:

| Source | Request | Who | Key | Shown |
|---|---|---|---|---|
| BPP (`bpp`) | `GET <BPP_URL>/api/v1/autor/?nazwisko=<first 3 letters>&limit=500`, kept 10 minutes; the units from `GET <BPP_URL>/api/v1/jednostka/`, kept an hour | `employees` (default): authors whose current unit groups employees (*skupia pracowników* in BPP); `all`: every author BPP shows, employees first. Authors BPP hides from its API are never shown | `bpp:<id>`, `bpp:<id>\|orcid:<iD>` | *Kowalski, Jan — Instytut … — ORCID 0000-…* |
| ORCID (`orcid`) | `GET https://pub.orcid.org/v3.0/expanded-search/?q=…` with a `/read-public` token of the client credentials, kept 10 minutes | anyone in the registry matching every word typed as the start of a name, or the iD typed; at most 5; not repeated when BPP already gave that iD | `orcid:<iD>` | *Kowalska, Ewa — institutions — ORCID 0000-…* |

The BPP names are matched in DSpace: every word typed must start a word of
"surname first names", case and Polish letters ignored ("kow" finds
*Kowalski* and *Nowak-Kowalska*, "jan kowal" finds *Kowalski, Jan*). One BPP
request serves all the letters typed after the first three, because BPP
limits anonymous searches to 60 a minute per address and every user of the
repository comes from the backend's address. ORCID needs at least three
letters.

ORCID needs the institution's **ORCID public API** client (free, registered
by an ORCID account at *Developer tools*); without both
`AUTHOR_SUGGEST_ORCID_CLIENT_ID` and `_SECRET` only BPP is asked (the start
logs a warning). The id and secret stay in the backend's environment, not in a
file. Other addresses (the ORCID sandbox, for tests):
`iplweb__P__author__D__suggest__P__orcid__P__token__D__url=https://sandbox.orcid.org/oauth/token`
and `…__P__orcid__P__api__D__url=https://pub.sandbox.orcid.org/v3.0`; the
timeout of each request is `iplweb.author-suggest.timeout` (seconds, 4).

A source that does not answer in time or answers with an error is logged and
left out of that list (not cached); the other source still answers and typing
by hand always works. No key is added automatically: a name stored without a
key (typed, imported, sent through the REST API) stays without one, and no
request is made for it — a namesake must not get someone else's key. Search,
facets and the author browse go by the name, as with `AUTHOR_AUTHORITY_KEYS`.
Turning it off removes the suggestions; the keys already stored stay.

## Text of files that are not public

filter-media (Cronicle, every night at 01:00) extracts the text of files
(PDF, DOCX, ODT, PPTX, RTF, TXT and the other formats of *Text Extractor*)
into the TEXT bundle of the item, and Discovery indexes it with the item. In
standard DSpace that happens for every file, public or not, and nothing
changes when an editor later restricts a file: whoever may see the item finds
it by words of the file and sees them quoted in search results (hit
highlighting), and the thumbnail made of the file keeps the access the file
had when it was made (DSpace issues
[11017](https://github.com/DSpace/DSpace/issues/11017) and
[13525](https://github.com/DSpace/DSpace/issues/13525)).

**Thumbnails follow their file (always on).** The Cronicle task
*derivative-access* (every 5 minutes) gives every file filter-media made from
a file of the ORIGINAL bundle (its thumbnail `<file>.jpg`, preview, kept text
`<file>.txt`) the policies of that file whenever they differ: an editor hides
the PDF, its thumbnail is hidden within 5 minutes; the PDF is public again,
so is the thumbnail. Files in `core.authorization.restricted-bundle` (by
default TEXT, LICENSE, SWORD: administrators only) are left as they are, like
derivatives of filters in `filter.org.dspace.app.mediafilter.publicPermission`.
A file counts as made by filter-media when its name is the filter's name for
the source file and its *source* (`dc.source`) is "Written by FormatFilter …",
which filter-media writes. Anything uploaded by hand, such as a cover in the
THUMBNAIL bundle ("Okładka …"), is never touched and keeps its own access.

**Text of public files only: `TEXT_EXTRACTION_PUBLIC_ONLY=true`.** On by
default (since 0.5.4; also when the variable is unset). `false` is standard
DSpace's behaviour, for repositories that want restricted files found by their
content, with a "request a copy" button. With it on:

- filter-media extracts text only from files an anonymous visitor may
  download: READ for Anonymous (directly or through a group), valid today
  (an embargo with a future start date counts as not public), in an archived
  item anonymous visitors may read. DSpace's own authorisation decides, as for
  a download through the REST API. Files that are not public are listed as
  `SKIPPED: … because it is not public` in the filter-media log;
- *derivative-access* removes the text of every file that is not public,
  whatever the access of the text itself (also with TEXT made public, i.e.
  `core.authorization.restricted-bundle` without TEXT), and reindexes the
  item: the words of the file no longer find the item, nor appear in hit
  highlighting, nor in the REST API;
- a file that becomes public again (an editor's change, an embargo that
  ends) gets its text at the next filter-media run, which checks every file
  without text each night; until then the item is found by its metadata only.
  To have it at once, run *filter-media* in the panel (*Run Now*), or
  `docker compose exec -T cron /dspace/bin/dspace filter-media -i <handle>`.

To turn it off, the `.env` line, then `make up` (recreates backend and cron):

```
TEXT_EXTRACTION_PUBLIC_ONLY=false
```

With `false`, text already removed is not brought back by itself: run
`docker compose exec -T cron /dspace/bin/dspace filter-media` (it extracts
text of every file without it), or wait for the nightly run.

**Turning it on (the upgrade to 0.5.4 does) on a repository with text of
files that are not public:** the first *derivative-access* run after the
start removes that text and reindexes each item it changes. It works item by
item, committing each one, so an interrupted run loses nothing and the next
one (5 minutes later) carries on; Cronicle never starts a second run while one
is going (`max_children` 1), and a run is stopped after 6 hours at the
latest. Each item it changes is reindexed once; see beforehand how many
there are with `--dry-run` (below).

To see what the task would do without changing anything:
`docker compose exec -T cron /dspace/bin/dspace dsrun pl.iplweb.dspace.mediafilter.DerivativeAccessSync --dry-run`
(`--all` checks every archived item instead of only those the database query
picks, `--verbose` also lists derivatives already in step). Its log in the
Cronicle panel names each item, file and change, then a summary
(`done: N item(s) checked, M changed …`).

How it stays cheap: each run is one database query (about 0.2 s on 13,000
items with 50,000 files) that picks only the items where a derivative's READ
policies differ from its file's, or where a file without READ for Anonymous
has text. Only those items are loaded and checked; a run with nothing to do
changes nothing and reindexes nothing. A whole run takes about 4 seconds,
nearly all of it the start of the DSpace command line (about 5% of one CPU
core on average at every 5 minutes); make the schedule longer in the panel
if that matters more than how soon a hidden file disappears from search.

To check it on a local test stack (never on a production site: it creates
test content), `scripts/derivative-access-test.py` hides and unhides a test
PDF and checks search, the indexed text, thumbnail and cover at each step.

## Public URL and the proxy

`DSPACE_PUBLIC_URL` is the address users see (UI at `/`, REST API at `/server`,
OAI at `/server/oai`, MCP at `/mcp`, Cronicle at `/cronicle/`). Caddy (the
`proxy` service) serves it and gets a Let's Encrypt certificate for a real
domain automatically (ports 80 and 443 must be reachable).

Local test without a domain:

    DSPACE_PUBLIC_URL=http://localhost:8088
    CADDY_SITE_ADDRESS=:80
    HTTP_PORT=8088
    HTTPS_PORT=8443

### Behind an existing reverse proxy (shared server)

When ports 80/443 already belong to another web server (e.g. the nginx of a BPP
installation on the same machine), Caddy runs without published ports and joins
that proxy's Docker network:

    COMPOSE_FILE=docker-compose.yml:docker-compose.behind-proxy.yml
    CADDY_SITE_ADDRESS=:80
    UPSTREAM_PROXY_NETWORK=bpp_default

The upstream virtual host for the DSpace hostname terminates TLS and proxies
everything to `http://dspace-proxy:80`, with `Host`, `X-Forwarded-For` and
`X-Forwarded-Proto` set, and with WebSocket upgrades allowed (needed by the
Cronicle panel). For nginx:

```nginx
location / {
    proxy_pass http://dspace-proxy:80;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;   # map $http_upgrade in http {}
    client_max_body_size 2g;                           # uploads
    proxy_read_timeout 600s;
}
```

`DSPACE_PUBLIC_URL` stays the public `https://` address. `proxy_set_header
Host $host` is required: Caddy redirects web interface pages asked for under
any other host name to `DSPACE_PUBLIC_URL` (see below), so without it every
page would redirect to itself.

### Host name aliases

The web interface has one address, the host of `DSPACE_PUBLIC_URL`. A page
(GET/HEAD of the UI) asked for under any other host name — an alias, the
server's IP address, a second domain pointed at the server — is redirected by
Caddy with `301 Moved Permanently` to the same path under `DSPACE_PUBLIC_URL`
(`proxy/Caddyfile`, matcher `@noncanonical_host`; the port is not compared).

Why: the Angular UI renders pages on the server (SSR) only for the host of its
base URL (upstream's `allowedHosts`, set from `DSPACE_PUBLIC_URL`). Under any
other host it falls back to the bare client-side page, so robots, Google
Scholar included, would see no content and no `citation_*` meta tags, and
search engines would index the same pages under two addresses.

The REST API and OAI-PMH (`/server`), `/mcp` and `/cronicle` are not
redirected: they answer under any host name that reaches the proxy, as
upstream does, so a service calling the REST API by an internal name keeps
working.

To add an alias with a real domain (Caddy serving HTTPS itself), point the
name's DNS at the server and list it in `.env`, space-separated:

    CADDY_HOST_ALIASES=www.repozytorium.example.edu.pl repo.example.edu.pl

then `make up` (Caddy gets certificates for the aliases too). Behind another
reverse proxy (`CADDY_SITE_ADDRESS=:80`) leave `CADDY_HOST_ALIASES` empty: add
the names to the upstream virtual host (`server_name` in nginx) and Caddy
redirects them anyway, as any host other than the canonical one.

Check (the alias should get a 301 to the canonical address, the canonical host
the full page with `citation_title` on an item page):

    curl -sI -H 'Host: www.repozytorium.example.edu.pl' http://localhost:8088/items/<uuid>
    curl -s https://repozytorium.example.edu.pl/items/<uuid> | grep -c citation_title

### Google Search Console

To add the repository to Google Search Console, choose the property type
"URL prefix" (`https://<host>/`) and the verification method "HTML file".
Instead of uploading the file, put its name in `.env`:

    GOOGLE_SITE_VERIFICATION=google0123456789abcdef.html

then `make up`. Caddy answers `/google0123456789abcdef.html` with the content
Google expects (`google-site-verification: <name>`), so you can press
"Verify". Keep the setting afterwards: Google checks the file again from time
to time and drops the verification when it is gone. Only a name of the form
`google<hex>.html` is answered; with the setting empty nothing is.

Check:

    curl https://<host>/google0123456789abcdef.html

The sitemap to submit there is `https://<host>/sitemap_index.xml`.

## Resources

    BACKEND_JAVA_OPTS=-Xmx2g     # REST API heap
    CLI_JAVA_OPTS=-Xmx1g         # heap of each scheduled DSpace CLI task
    UI_INSTANCES=2               # UI server processes (each ~300–500 MB)
    DB_MEM_LIMIT=4g              # PostgreSQL container, see Database
    DB_CPU_LIMIT=2

Rough sizing for a small repository: 8 GB RAM (backend 2–3 GB, Solr 1–2 GB, UI
1 GB, PostgreSQL 1–2 GB, cron 1 GB while a task runs).

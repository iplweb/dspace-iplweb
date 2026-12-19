# Taking over an existing DSpace 7, 8 or 9

For a server that already runs DSpace **7, 8 or 9 installed the classic way**:
the backend in `[dspace]` under Tomcat (or the runnable `server-boot.jar`), the
Angular UI under node/pm2, a system Solr 8/9 and a system PostgreSQL. The stack is
installed next to it on the same disk, takes over its data and replaces it with
DSpace 10.2.

DSpace 5 and 6 (XMLUI/JSPUI) are refused: they need the official upgrade to 7
first. A DSpace 10 is moved with [`make import`](operations.md#importing-an-existing-dspace).

| Part of the old installation | What happens |
|---|---|
| PostgreSQL database | `pg_dump -Fc`, restored into the stack's PostgreSQL 17; DSpace migrates the schema to 10 at the first start (Flyway) |
| Assetstore (files) | **stays where it is**, bind-mounted into the stack (`docker-compose.adopt.yml`); optionally copied into the Docker volume |
| Solr `statistics` (+ yearly `statistics-YYYY` shards) | exported with `solr-export-statistics` of the old instance, imported with `solr-import-statistics` (shards go into the one `statistics` core) |
| Solr `authority` | the same, if it has documents |
| Solr `search`, `oai`, `suggestion`, `qaevent` | not copied: rebuilt from the database (`index-discovery -b`, `oai import -c`) |
| `local.cfg`, changes in `dspace.cfg` and `modules/*.cfg` | settings that differ from upstream DSpace of the same version become `dspace__P__…` lines in `.env` |
| e-mail templates, controlled vocabularies | copied into `site/dspace-config/` (active) when they differ from upstream |
| `submission-forms.xml`, `item-submission.xml` | copied into `site/dspace-config/` as `*.example` (**inactive**), with a warning: review before enabling ([below](#submission-forms)) |
| other changed config files (Spring XML, crosswalks, …) | copied into `site/dspace-config/` as `*.example` (inactive), with diffs |
| `default.license` | `site/license/default.license` |
| Angular UI `config.prod.yml` | languages → `UI_LANGUAGES`, `UI_DEFAULT_LANGUAGE` |
| custom Angular theme | reported only: code, not configuration |
| crontab of the DSpace user | compared with the default Cronicle tasks; the rest is reported |
| handle server (`[dspace]/handle-server`) | keys and `config.dct` copied into `handle-server/`; the stack's `handle` service runs it if the old one ran ([below](#handle-server)) |
| LDAP / Shibboleth / OIDC / ORCID | settings copied, reported for manual checks |
| Apache/nginx in front | reported, two options ([below](#front-proxy)) |

**Nothing of the old installation is changed or deleted.** Its services are
stopped (after confirmation) and can be started again ([rollback](#rollback)).

The tool is `scripts/adopt.py` (Python 3.6+, standard library only: the server
needs `python3`, `docker` and `make`, nothing else). Its messages and the report
are in English, like the rest of the stack.

## Steps

As root (the old configuration, crontabs and process list are often readable only
by root), in a fresh clone of the stack on the same server:

    git clone https://github.com/iplweb/dspace-iplweb.git && cd dspace-iplweb
    git checkout <release tag>
    docker compose pull                  # or make build

    make adopt-report                    # 1. read-only: what is there, what happens to it
    make adopt-propose                   # 2. proposal in adopt/proposal/ (.env, site/, README.txt, diffs/)
    make adopt-propose INSTALL=1         #    ... and put it in place (only if .env and site/ do not exist)
    make web-configure                   # 3. review and adjust (URL, mail, languages, logo, texts)
    make adopt                           # 4. stop old services, dump, export, import, verify (asks first)
    make create-admin                    #    not needed: the old accounts came with the database

Pass options with `ADOPT_ARGS`, e.g. `make adopt-report ADOPT_ARGS='--dspace-dir /opt/dspace'`.

### 1. Report (`make adopt-report`)

Discovery, without changing anything:

- the `[dspace]` directory: `--dspace-dir`, else `dspace.dir` of a running Tomcat
  or `server-boot.jar` (`/proc/*/cmdline`), systemd units, `/etc/default/tomcat*`,
  Tomcat contexts and `webapps/*/WEB-INF/classes/application.properties`, then the
  usual places (`/dspace`, `/opt/dspace`, …);
- the version: `dspace-api-<version>.jar` in `[dspace]/lib`, the webapp or inside
  `server-boot.jar`; the database `schema_version` as a cross-check;
- the configuration: `local.cfg` over `dspace.cfg` and its includes; differences
  from upstream DSpace of **that** version (downloaded from GitHub and cached in
  `adopt/upstream/`; `--offline` uses `local.cfg` only);
- the database (`db.url`): PostgreSQL version, size, numbers of items, files,
  handles, users;
- the assetstore (`assetstore.dir`): size, number of files; S3 and DSpace 6 style
  extra stores are reported as not supported;
- Solr (`solr.server`): version, cores and documents, the statistics shards;
- handle prefix and handle server, authentication methods, mail, the Angular UI
  (`config.prod.yml` found through pm2, node processes or the usual places),
  crontabs, Apache/nginx virtual hosts and certificates for the site's host name;
- free space, an estimate of the downtime and of the space needed.

The report groups everything into *found*, *migrated automatically*, *needs a
decision* and *not supported*. The machine-readable version is
`adopt/discovery.json` (mode 600: it contains the old database password).

### 2. Proposal (`make adopt-propose`)

Writes `adopt/proposal/`:

- `.env` — from `.env.example` with new secrets, `DSPACE_PUBLIC_URL` (old
  `dspace.ui.url`), `dspace__P__name`, `ADMIN_EMAIL` (old `mail.admin`), UI
  languages, mail, handle prefix, `COMPOSE_FILE` + `ASSETSTORE_DIR` for the
  assetstore bind mount, `FRONTEND=angular`: the adopted site keeps the
  Angular UI it had, and its UI settings carry over (switch to dspace-plain
  later with `FRONTEND=plain`, see [Web interface](frontend.md)), and a section *Adopted from the old installation* with
  every other changed setting as `dspace__P__…`. Settings that point into the old
  file system or that DSpace 10 does not know are there commented out, with the
  reason. Wiring settings (`db.*`, `solr.server`, `dspace.dir`, URLs, …) are left
  to the stack.
- `site/` — `site.example/` plus the customised configuration files
  (customised submission forms as inactive `*.example`, [below](#submission-forms)).
- `handle-server/` — a copy of the old handle server directory, if there is one
  ([below](#handle-server)); `.env` then has `HANDLE_SERVER_ENABLED`.
- `README.txt` — what was taken over and what was not, and why; `diffs/` — what
  was changed in each customised file compared with upstream.

`INSTALL=1` copies `.env`, `site/` and `handle-server/` into the stack directory
if they do not exist yet (otherwise merge by hand). Then review everything in
`make web-configure`: the public URL (keep the old host name), mail, languages,
logo and texts. **Customised submission forms are not enabled**: check them
against DSpace 10 first ([Submission forms](#submission-forms)).

### 3. Migration (`make adopt`)

Shows the report and the plan, asks, then:

1. **stops the old DSpace services** — prints the `systemctl stop …` / `pm2 stop`
   commands and waits until you have run them; `ADOPT_ARGS=--stop-old` runs them
   itself, `--stop-old-cmd '…'` (repeatable) runs your own. The old Solr and
   PostgreSQL keep running;
2. **exports the usage statistics** with the old `[dspace]/bin/dspace
   solr-export-statistics` (as the owner of `[dspace]`, into `[dspace]/solr-export/`,
   the CLI's default directory), all `statistics*` cores and `authority` if it has
   documents. `--stats-export http` reads the old Solr directly instead (the same
   CSV format; for when the old CLI no longer starts), `--old-dspace-cmd` gives
   another way to run the old CLI. The rows exported are counted per core
   against the documents of the core: the old CLI can exit without an error and
   write nothing for a core (seen when it could not write its log file), and such
   cores are exported again over HTTP; an export still short stops the migration
   before anything is changed. Yearly shards (`statistics-YYYY`) of some
   installations overlap (the same event, the same `uid`, in two cores): the
   distinct events are counted too, and those are what the new single
   `statistics` core holds;
3. counts objects in the old database (`adopt/work/old-counts.json`, also a random
   sample of handles and files for step 6);
4. `pg_dump -Fc` of the old database into `adopt/work/` (the password goes through
   `PGPASSWORD`, never the command line; a local `pg_dump` older than the server
   is replaced by the one of the `postgres:17` image);
5. `scripts/import.sh --skip-assetstore --statistics adopt/work/solr-export`:
   replaces the stack's database with the dump, starts the backend (Flyway
   migrates the schema to DSpace 10), rebuilds the search and OAI indexes, imports
   the statistics, writes the sitemaps again (those written during the reindex
   list only part of the repository), starts everything, then adds country and
   city to statistics events recorded without them (`dspace-geoip-backfill`,
   [configuration](configuration.md#usage-statistics-country-and-city-geoip)).
   With `--copy-assetstore` the assetstore is
   copied into the `assetstore` volume instead of being bind-mounted;
6. **verifies** (also on its own: `make adopt-verify`): numbers of items
   (archived, withdrawn, all), communities, collections, files and their total
   size, handles, users, groups — old vs new; statistics documents (the
   distinct events of the export); items in the
   search index; a sample of 20 handles resolving through the REST API
   (`/server/api/pid/find`) and, with `HANDLE_SERVER_ENABLED=1`, through the
   stack's handle server; md5 of 20 random files in the assetstore against the
   database checksums; 10 public files downloaded through the REST API, md5
   checked. Result in `adopt/work/verify.json`.

Downtime is from step 1 until the stack serves the site; the report estimates it
(most of it is the search reindex).

Then:

- stop and disable the old Solr and PostgreSQL (and Tomcat, pm2, the handle
  server's unit or the `start-handle-server` line of a boot script) so that they do not start at boot — but keep them installed until the
  new installation has run for a while;
- switch the front proxy ([below](#front-proxy));
- set up what the report marked as *needs a decision*.

## Assetstore in place

`docker-compose.adopt.yml` mounts `ASSETSTORE_DIR` (the old `assetstore.dir`)
into the backend and cron containers instead of the `assetstore` volume:

    COMPOSE_FILE=docker-compose.yml:docker-compose.adopt.yml
    ASSETSTORE_DIR=/dspace/assetstore

(with `docker-compose.behind-proxy.yml` too, list all three). The containers run
as root, so the file ownership does not matter for them; files they add belong to
root. Back up this directory as before; `make backup` covers only the database.

Two DSpace instances must never write to the same assetstore: do not start the
old Tomcat while the stack runs. The stack's *cleanup* task (Cronicle) removes
files of bitstreams deleted in the **new** database; after a rollback the old
database may still reference them. Disable *cleanup* in the Cronicle panel until
the old installation is retired, if a rollback must stay possible.

## Front proxy

If Apache or nginx serves the repository's host name now (the report shows the
virtual host and its certificates), either:

- **Caddy takes over** (simplest): stop and disable the old web server for this
  host; the stack's Caddy listens on 80/443 and gets a Let's Encrypt certificate
  for `DSPACE_PUBLIC_URL` by itself. If the web server serves other sites too,
  this is not an option; or
- **the old web server stays in front**: publish the stack on local ports only and
  proxy to it, keeping the existing certificates:

      CADDY_SITE_ADDRESS=:80
      HTTP_PORT=127.0.0.1:8080
      HTTPS_PORT=127.0.0.1:8443

  nginx: `proxy_pass http://127.0.0.1:8080;` with the headers shown in
  [Configuration → behind an existing reverse proxy](configuration.md#behind-an-existing-reverse-proxy-shared-server)
  (replace the old `location /server` → Tomcat and `location /` → node rules with
  this one). Apache: `ProxyPass / http://127.0.0.1:8080/` + `ProxyPassReverse`,
  `ProxyPreserveHost On`, `RequestHeader set X-Forwarded-Proto https`.

## Handle server

The stack runs the handle server as the optional service `handle`
([Handle server](handle-server.md)). When the old installation has one
(`handle.dir`, usually `[dspace]/handle-server/` with `config.dct`):

- `make adopt-propose` copies the directory (keys `privkey.bin`, `admpriv.bin`,
  `config.dct`, `siteinfo`, `sitebndl.zip`; not the logs) into
  `adopt/proposal/handle-server/` (`INSTALL=1`: to `./handle-server`), sets
  `HANDLE_SERVER_ENABLED=1` when the old server was running (`0` otherwise) and
  `HANDLE_PORT` / `HANDLE_HTTP_PORT` when it used other ports than 2641 / 8000;
- `make adopt` stops the old server with the other services (its systemd unit,
  or `kill <pid>` when it was started with `bin/start-handle-server`): it holds
  port 2641, which the new one needs. Rollback starts it again;
- the verification resolves the sample handles through the new handle server.

The same keys, prefix and site record are used, so nothing has to be
registered again as long as the public address and the ports stay the same.
If the server moves to another address, see
[Changing the address](handle-server.md#changing-the-address-or-the-ports).
A `config.dct` that does not use `org.dspace.handle.HandlePlugin` is reported:
the stack's handle server does not start with it.

## Submission forms

Customised `submission-forms.xml` and `item-submission.xml` are proposed as
`site/dspace-config/submission-forms.xml.example` /
`item-submission.xml.example`, **not enabled**. DSpace 10 validates the forms at
startup and the backend does not start with an invalid one; forms written for
7/8/9 often are (input types, steps or vocabularies that changed). Review them
against the DSpace 10 defaults (`adopt/proposal/diffs/` shows what was changed
on the old installation), try them on a test copy, then enable them by renaming:

    mv site/dspace-config/submission-forms.xml.example site/dspace-config/submission-forms.xml
    mv site/dspace-config/item-submission.xml.example site/dspace-config/item-submission.xml
    docker compose restart backend cron

If the backend then does not become healthy, `docker compose logs backend`
names the problem; renaming the files back restores the default forms.

## Rollback

Nothing was deleted, so going back means stopping the stack and starting the old
services:

    docker compose down                  # the stack's data stays in its volumes
    systemctl start postgresql solr      # if they were stopped
    systemctl start tomcat9              # or the DSpace unit; the report lists them
    sudo -u dspace pm2 resurrect         # or the pm2 unit
    # and the old web server, if it was stopped

The old database and Solr cores were only read. The assetstore may have new
files (uploads made in the new stack, owned by root) that the old database does
not know: harmless, but `chown -R <dspace user>: <assetstore>` if the old DSpace
must write there again. Changes made in the new stack after the switch are not
in the old installation.

## Testing the procedure

`--root DIR` reads a copy of the server's file tree instead of `/` (configuration,
crontabs, systemd units, nginx/Apache; processes from `DIR/proc` or `--proc`).
Database and Solr are reached at the addresses of the old configuration. This is
how the procedure is tested: a copy of `/dspace` (and the UI, `/etc`) from the
server, its database dump and Solr in containers, and the stack under another
project name and ports (`COMPOSE_PROJECT_NAME`, `HTTP_PORT`, `DSPACE_NET_SUBNET`,
`CRON_PORT` in `.env`).

Do a full test run on a copy of the real installation before the real migration:
it shows the real downtime and which customised files DSpace 10 rejects.

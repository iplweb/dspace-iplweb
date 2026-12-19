# Handle server

DSpace gives every community, collection and item a handle, `<prefix>/<n>`. The
repository itself always resolves them (`<site>/handle/<prefix>/<n>`). The
**handle server** is what makes them resolve worldwide, through
`https://hdl.handle.net/<prefix>/<n>`: the Global Handle Registry (GHR) sends
every question about your prefix to your handle server, which answers with the
item's URL from the DSpace database.

The stack runs the CNRI Handle server that comes with DSpace (Handle.Net 9),
from the backend image, as the optional service `handle`. It reads the handles
through DSpace's handle plugin (`org.dspace.handle.HandlePlugin`), straight from
the database: nothing has to be exported or synchronised.

## When you need it

Only with a **prefix registered at [handle.net](https://www.handle.net/)**
(a paid service of CNRI / a multi-primary administrator). With the default
prefix `123456789` handles work inside the repository only, and a handle server
is pointless. Leave it off. A repository that cites its works by DOI only can
also hide the handles altogether ([Handles internal only](#handles-internal-only)).

You need it when:

- the repository has (or will have) its own prefix, and handle links
  (`hdl.handle.net/…`) are printed in citations, catalogues, PDFs, ORCID, …;
- you take over an installation that ran a handle server: keep the same keys and
  prefix, see [Adopting an existing handle server](#adopting-an-existing-handle-server).

## Handles internal only

A repository that identifies its works by **DOI only** can keep handles out of
sight: `HANDLE_INTERNAL_ONLY=1` in `.env` (configurator: *Identifiers →
Handles internal only*). DSpace still gives every object a handle and keeps
using it inside (the REST API, `/handle/…` lookups, curation tasks), nothing
in the database changes, and the mode can be switched off again at any time.
Run it with the handle server off (`HANDLE_SERVER_ENABLED=0`): handles that
nobody is shown need no worldwide resolution.

What people no longer see (with `FRONTEND=plain`, from the next
dspace-plain-frontend release on):

- **Item page**: the *URI* field leaves out handle addresses
  (`<site>/handle/<prefix>/<n>`, `hdl.handle.net/…`, `hdl:…`, a value ending in
  the item's own handle) and keeps other URIs (`https://doi.org/…`). The full
  record leaves out those `dc.identifier.uri` values too, and does not link bare
  handles to hdl.handle.net. No `123456789/…` anywhere.
- **Citations**: citation export (BibTeX, RIS, the CSL styles) and the share
  buttons use `https://doi.org/<DOI>` when the item has `dc.identifier.doi`,
  else its own address `<site>/items/<uuid>`.
- **Signposting** in the item page (`Link` header and `<link>` elements): a
  `cite-as` pointing to a handle becomes the DOI address or the item's address.
- **Community and collection pages**: no URI/handle paragraph.
- **Editors' screens**: the item's status tab, the headers of the edit pages
  (*Edit item: …*) and the administrators' reports show no handle numbers
  (the title or UUID instead).
- **Old links keep working**: `/handle/<prefix>/<n>` and `/id/…` addresses
  still redirect (301) to `/items/<uuid>`; the "identifier not found" page no
  longer repeats the handle it was given.
- **E-mails**: the Polish templates that get the item's handle (*submission
  approved and archived*, the request-a-copy e-mails to the author and the
  requester) leave it out; *submission archived* gives the repository's
  address instead (`site-env.sh` sets the DSpace key
  `iplweb.handle.internal-only`, which the templates read).

What deliberately stays as in standard DSpace:

- **REST API** (`/server/api`, also `handle` in the JSON and
  `/server/api/pid/find`) and the backend's own **Signposting endpoint**
  (`/server/signposting/…`, whose `cite-as` is `dc.identifier.uri`): they are
  interfaces for programs, and the plain frontend builds its pages from them.
- **OAI-PMH**: `dc.identifier.uri` (the handle address, written by DSpace when
  an item is archived) stays in `oai_dc`, `oai_openaire` and `xoai`.
  Harvesters (OpenAIRE, BASE, national aggregators) use it to match records
  they already have; removing it would change the identifiers they see. The
  address resolves (it redirects to `/items/<uuid>`), and the DOI is in the
  records alongside it.
- **Sitemaps**: already by UUID in DSpace 10.1 (`/items/<uuid>`,
  `/entities/<type>/<uuid>`, `/communities/<uuid>`, `/collections/<uuid>`);
  nothing to change.
- **MCP server**: an interface for AI clients like the REST API; its answers
  may name the handle (and it accepts handles as input).
- **The e-mail to the administrator** asking to open access to a file
  (`request_item.admin`): DSpace passes it only the handle to identify the
  item, so it stays.
- **Upstream's English e-mail templates** (an English site, or
  `MAIL_LANGUAGE=en`) still contain the handle address. Workaround: own
  templates in `site/dspace-config/emails/` ([E-mails](configuration.md#e-mails)).
- **The Angular frontend** (`FRONTEND=angular`) is not covered: it shows
  handles as upstream. The mode is for `FRONTEND=plain`.
- **The stored metadata**: `dc.identifier.uri` still holds the handle
  address in the database; the mode changes what is shown, not what is stored.
  Editors see it in plain's metadata editor (raw values, so that saving keeps
  them), and the curation form keeps its *Handle* field (DSpace's curation
  tasks take a handle).

Switching it on:

1. dspace-iplweb 0.4.1 or later (dspace-plain-frontend 0.1.8 or later, also
   when `PLAIN_IMAGE` is set);
2. in `.env`: `HANDLE_INTERNAL_ONLY=1` and `HANDLE_SERVER_ENABLED=0`;
3. `make up` (recreates `backend`, `cron` and `plain`; the configurator does
   the same when the setting is saved there);
4. check an item page with a DOI and one without: no `/handle/` or
   `hdl.handle.net` in the page source (`curl -s <site>/items/<uuid> | grep -E
   '/handle/|hdl\.handle\.net'`), *Cite* gives the DOI or `/items/<uuid>`, and an old
   `<site>/handle/<prefix>/<n>` still redirects.

## Settings

In `.env`, or in the configurator (`make web-configure`; search for `HANDLE`):

| Setting | Default | Meaning |
|---|---|---|
| `HANDLE_SERVER_ENABLED` | `0` | `1` runs the handle server, `0` removes its container |
| `HANDLE_INTERNAL_ONLY` | `0` | `1` shows no handles to people ([Handles internal only](#handles-internal-only)) |
| `handle__P__prefix` | `123456789` | the prefix (DSpace's `handle.prefix`); extra prefixes: `handle__P__additional__P__prefixes` |
| `HANDLE_PUBLIC_ADDRESS` | host of `DSPACE_PUBLIC_URL` | public IPv4 address (or a host name, resolved) written into the site record |
| `HANDLE_PORT` | `2641` | handle protocol port, TCP and UDP |
| `HANDLE_HTTP_PORT` | `8000` | HTTP interface (`/api/handles/…`) |
| `HANDLE_CONTACT_EMAIL` | `mail.admin`, then `ADMIN_EMAIL` | contact in the site record |
| `HANDLE_SERVER_DIR` | `./handle-server` | keys and configuration (see below) |
| `HANDLE_JAVA_OPTS` | `-Xmx512m` | JVM options |

`HANDLE_SERVER_ENABLED` is the number of replicas of the service
(`deploy.replicas` in `docker-compose.yml`), so `make up` (`docker compose up -d`)
starts it at `1` and removes it at `0`; saving the setting in `make configure` /
`make web-configure` and confirming "apply" does the same right away
(`docker compose up -d --no-deps handle`).

The ports are published on the host **as they are** (`2641:2641`), because they
are part of the site record registered at handle.net: clients connect to exactly
these ports. If another process (an old handle server) holds the port,
`docker compose up` fails for this service.

After registration, let DSpace print the global links:

    handle__P__canonical__P__prefix=https://hdl.handle.net/

## First start: keys and the site record

On its first start with an empty `HANDLE_SERVER_DIR`, the service generates the
server configuration the way DSpace's `bin/make-handle-config` does it
(`net.handle.server.SimpleSetup`, non-interactive):

| File | What |
|---|---|
| `config.dct` | server configuration: ports, the DSpace plugin (`"storage_class" = "org.dspace.handle.HandlePlugin"`), no transaction queue, admin `0.NA/<prefix>` |
| `siteinfo.json` | the site record: public address, ports, the server's public key |
| `sitebndl.zip` | the site record and contact data to **send to handle.net** |
| `privkey.bin`, `admpriv.bin` | the server's and the administrator's private keys (unencrypted, mode 600) |
| `pubkey.bin`, `admpub.bin`, `contactdata.dct`, … | public keys, contact data |

The log says so:

    docker compose logs handle | grep handle-server
    handle-server: no config.dct in HANDLE_SERVER_DIR: generating ... (address 192.0.2.10, ports 2641/tcp+udp, 8000/http, prefix 12345)

Before the first start set `handle__P__prefix` and check `HANDLE_PUBLIC_ADDRESS`
(the public address of the server: behind NAT, the router's public address, with
the ports forwarded). The values are written into `siteinfo.json` and
`sitebndl.zip` once; changing the settings later does not change them (see
[Changing the address](#changing-the-address-or-the-ports)).

The directory is **what the registered prefix is tied to**: the GHR knows the
server's public key from `sitebndl.zip`. Lose `privkey.bin` and the prefix can no
longer be served without a new registration. It survives upgrades and `docker
compose down -v` (it is a host directory, not a volume), and `make backup` copies
it (below).

### Registering at handle.net

1. Start the service once (`HANDLE_SERVER_ENABLED=1`, `make up`), so that
   `sitebndl.zip` exists.
2. Copy it out of `HANDLE_SERVER_DIR` (it belongs to root:
   `sudo cp handle-server/sitebndl.zip ~/`).
3. New prefix: request one at handle.net and upload `sitebndl.zip` there. An
   existing prefix moved to this server: send the new `sitebndl.zip` to your
   prefix administrator (handle.net) and ask them to update the prefix's site
   record (`0.NA/<prefix>`, HS_SITE).
4. Once they confirm, test from outside ([Testing](#testing)).

## Firewall

Open on the host (and forward on a NAT router):

- `HANDLE_PORT` (2641) **TCP and UDP** — the handle protocol; the GHR and
  hdl.handle.net use it;
- `HANDLE_HTTP_PORT` (8000) TCP — the HTTP interface, used by some clients.

## Testing

On the server (the HTTP interface, through the plugin and the database):

    curl http://localhost:8000/api/handles/<prefix>/<n>
    # {"responseCode":1,"handle":"<prefix>/<n>","values":[{"index":100,"type":"URL",
    #   "data":{"format":"string","value":"https://repo.example.edu.pl/handle/<prefix>/<n>"}, ...}]}

`responseCode` 1 is a hit, 100 "handle not found". The healthcheck of the
service asks for `<prefix>/0`, the Site object every DSpace database has
(`docker compose ps handle` shows `healthy`).

From outside, after the registration (this goes through the GHR and the native
protocol on port 2641):

    curl 'https://hdl.handle.net/api/handles/<prefix>/<n>'
    curl -sI https://hdl.handle.net/<prefix>/<n> | grep -i location

or open `https://hdl.handle.net/<prefix>/<n>?noredirect` in a browser. Check
`http://<public address>:8000/api/handles/<prefix>/<n>` from outside too: it
shows whether the firewall lets the ports through.

## Keeping it running

A handle server that is down is easy to miss: the repository itself works, only
`hdl.handle.net/<prefix>/...` links (in citations, OpenAIRE, Google Scholar,
older papers) stop resolving.

- **Restart**: `restart: unless-stopped`. The server also stops by itself when
  the file `delete_this_to_stop_server` in its directory disappears (e.g. the
  directory is moved or replaced during a restore); the container then exits and
  Docker starts it again.
- **Watchdog**: Docker only *marks* a container `unhealthy`, it does not restart
  it. So the entrypoint asks the server the healthcheck question itself, every
  `HANDLE_WATCHDOG_INTERVAL` seconds (default 30) once
  `HANDLE_WATCHDOG_GRACE` seconds (default 180) have passed since the start, and
  stops it after `HANDLE_WATCHDOG_FAILURES` failures in a row (default 6, i.e.
  3 minutes; `0` turns the watchdog off). The container exits with status 1 and
  Docker starts it again; `docker compose logs handle` shows
  `health check failed (n/6)` before that.
- **From outside**: the healthcheck runs inside the server's container, so it
  does not see a closed firewall, a changed public address or a broken site
  record. Add a monitor that asks the global resolver for a handle of a real
  item, e.g. in Uptime Kuma a keyword monitor on
  `https://hdl.handle.net/api/handles/<prefix>/<n>` with the keyword
  `"responseCode":1,"handle"`. Not just `"responseCode":1`: that also matches
  `"responseCode":100` (not found).

## Adopting an existing handle server

`make adopt-propose` (see [Taking over an existing DSpace](adopt.md)) finds the
old `[dspace]/handle-server/` (`handle.dir`) and whether the server runs, and:

- copies the directory (keys, `config.dct`, `siteinfo`, `sitebndl.zip`; without
  logs and transaction files) into `adopt/proposal/handle-server/`;
  `INSTALL=1` puts it at `./handle-server`;
- sets `HANDLE_SERVER_ENABLED=1` if the old server was running (else `0`), and
  `HANDLE_PORT` / `HANDLE_HTTP_PORT` when `config.dct` uses other ports;
- `make adopt` stops the old handle server with the other old services (its
  systemd unit is stopped **and disabled**, so that it cannot take port 2641 at
  the next boot; `kill <pid>` for one started with `bin/start-handle-server`),
  and `verify` checks that the stack's handle server resolves the sample handles.
- an old server that is set up (`config.dct` with the DSpace plugin, a real
  prefix) but not running when the report is made gets
  `HANDLE_SERVER_ENABLED=1` all the same, with a warning in the report: a server
  that crashed, or that an update stopped by moving `[dspace]` away, is not a
  reason to stop resolving the prefix.

The old configuration is used as it is: same keys, same site record, same
prefix, so nothing has to be re-registered as long as the server keeps its
public address and ports. At start the service only changes `bind_address` in
`config.dct` to `0.0.0.0` (inside the container the host's address does not
exist; the original is kept as `config.dct.orig`), and refuses to start if the
ports in `config.dct` differ from `HANDLE_PORT` / `HANDLE_HTTP_PORT` or if
`config.dct` does not use `org.dspace.handle.HandlePlugin`.

By hand (without `make adopt`): stop the old server, `sudo cp -a
[dspace]/handle-server ./handle-server`, set `HANDLE_SERVER_ENABLED=1` and the
ports, `make up`.

## Changing the address or the ports

The address and the ports are in the site record registered at handle.net, so
changing them means a new registration of the site record:

1. `HANDLE_SERVER_ENABLED=0`, `make up`; move `HANDLE_SERVER_DIR` aside (keep it!);
2. set `HANDLE_PUBLIC_ADDRESS` / `HANDLE_PORT` / `HANDLE_HTTP_PORT`;
3. `HANDLE_SERVER_ENABLED=1`, `make up`: a new configuration and new keys are
   generated;
4. send the new `sitebndl.zip` to handle.net (step 3 of
   [Registering](#registering-at-handlenet)).

(Experienced administrators may instead edit `siteinfo.json` and update the
HS_SITE value of `0.NA/<prefix>` with the old admin key; this stack does not
automate that.)

## Backup and restore

`make backup` writes, next to the database dump,
`backups/handle-server-<date>.tar.gz` — the whole `HANDLE_SERVER_DIR`,
**including the unencrypted private keys**: keep backups private (the file is
mode 600). Restore:

    docker compose stop handle
    sudo mkdir -p handle-server
    sudo tar -C handle-server -xzf backups/handle-server-<date>.tar.gz
    docker compose up -d handle

Stop the service first: a handle server that finds its directory empty (Docker
creates a missing bind-mount directory as an empty one) generates **new keys**
that are not registered at handle.net.

## Logs

`docker compose logs -f handle`: the DSpace plugin and the Handle server log to
the console, and the server's own `error.log` (in `HANDLE_SERVER_DIR`, rotated
monthly into `logs/`) is copied to the console as well.

## Limitations

- One primary server, no mirrors.
- The plugin runs its own DSpace kernel with Hibernate's query cache: a handle
  asked for **before** it existed answers "not found" for up to 10 minutes
  (`default-query-results-region` in `hibernate-ehcache-config.xml`), and so
  does a deleted object. New handles that nobody asked for resolve at once.
- The configurator recreates the `handle` service when a `HANDLE_*` setting
  changes; after changing `handle__P__prefix` (or other DSpace settings it reads)
  restart it yourself: `docker compose up -d --force-recreate handle`.

# Backups and monitoring

The `backup` service makes scheduled backups of the whole repository, uploads
them **encrypted** to a place off the server with [rclone](https://rclone.org),
and checks every few minutes that the site is alive. Results go to
[Healthchecks](https://healthchecks.io) (a missed or failed backup, a site that
is down) and to GlitchTip/Sentry ([Error reporting](error-reporting.md)).
It is off until you turn it on.

`make backup` (a `pg_dump` into `backups/`) stays as it was, for a quick copy
before an upgrade.

## What is backed up

| | daily | full (weekly) |
|---|---|---|
| database (`pg_dump -Fc`) | yes | yes |
| usage statistics (Solr `statistics` core, JSON) | yes | yes |
| configuration: `.env`, `site/`, `proxy/`, PostgreSQL settings, handle server, `docker-compose*.yml` | yes | yes |
| Cronicle and MCP data | yes | yes |
| assetstore (the repository's files) | | yes |

Not backed up, because they are rebuilt: the search and OAI indexes
(`index-discovery -b`, `oai import -c`, done by the restore), sitemaps, the
GeoIP database, Caddy's certificates, the Docker images (the release tags are
fixed). **Usage statistics exist only in Solr**, so they are exported.

Each backup is a directory `backups/auto/<date>-<daily|full>/` with the files,
a `MANIFEST` (date, stack and DSpace version, number of items, bitstreams and
assetstore files) and `SHA256SUMS`. The local copies are readable only by the
owner of `backups/` (mode 600/700) and are **not** encrypted: they contain
`.env` with the stack's passwords. Encryption happens on the way out, in an
rclone `crypt` remote: nothing leaves the server unencrypted, and the place the
backups go to sees only encrypted files and names.

Default schedule (`TZ` of the stack): daily at 02:30, full on Sundays at 03:00,
health check every 5 minutes. Retention: 7 daily and 2 full backups on the
server; on the remote one folder per month (`YYYY-MM/`), kept for 12 months.

## Turning it on

1. In `.env`:

        COMPOSE_PROFILES=backup
        BACKUP_RCLONE_REMOTE=dspace-backup:          # see step 2; empty = local only
        HEALTHCHECKS_PING_KEY=…                      # optional, see Monitoring

2. The rclone remote: `make backup-rclone-config` runs `rclone config` in the
   container and saves `rclone/rclone.conf` (mode 600, git-ignored). Make two
   remotes:
    - the storage, e.g. `dropbox` (type `dropbox`), `sftp` (a Storage Box,
      a NAS of the institution), `s3`/`b2`, …;
    - `dspace-backup`, type **`crypt`**, `remote = dropbox:dspace-backup`
      (the storage remote and a folder), `filename_encryption = standard`,
      a generated password and salt.

   **Keep the crypt password and salt outside the server** (a password
   manager): without them the uploaded backups cannot be decrypted, and they
   are not inside the backups. The service refuses to upload to a remote
   that is not of type `crypt` (`BACKUP_RCLONE_ALLOW_UNENCRYPTED=1` allows it,
   e.g. for a storage that is itself encrypted and in the institution).
3. `docker compose up -d backup` (or `make up`), then `make backup-now`: the
   first full backup, uploaded. `make backup-list` shows the local and the
   uploaded backups; `docker compose logs backup` the schedule and every run.

Personal data: the database holds the user accounts (names, e-mail
addresses, password hashes) and the statistics hold IP addresses. A backup
off the institution's servers is processing on its behalf: agree on the
place with the institution first.

## Settings

| Setting | Default | |
|---|---|---|
| `BACKUP_ENABLED` | `1` | `0`: no backups, only the health check |
| `BACKUP_SCHEDULE_DAILY` | `30 2 * * *` | cron syntax; `off` to turn off |
| `BACKUP_SCHEDULE_FULL` | `0 3 * * 0` | cron syntax; `off` to turn off |
| `BACKUP_CHECK_SCHEDULE` | `*/5 * * * *` | the health check; `off` to turn off |
| `BACKUP_KEEP_DAILY` / `BACKUP_KEEP_FULL` | `7` / `2` | local backups kept |
| `BACKUP_RCLONE_REMOTE` | empty | e.g. `dspace-backup:` or `dspace-backup:repository` |
| `BACKUP_RCLONE_KEEP_MONTHS` | `12` | monthly folders kept on the remote |
| `BACKUP_RCLONE_UPLOAD` | `all` | `full`: upload only the full backups |
| `BACKUP_SOLR_CORES` | `statistics` | Solr cores exported (e.g. `statistics authority`) |
| `BACKUP_MIN_FREE_GB` | `5` | a backup that would leave less free space fails |
| `BACKUP_DISK_MAX_PCT` | `85` | the health check fails above it, the backup warns |
| `BACKUP_TLS_MIN_DAYS` | `14` | the health check fails when the certificate expires sooner |
| `BACKUP_MAX_AGE_HOURS` | `30` | the health check fails when the newest backup is older |
| `HEALTHCHECKS_PING_KEY` | empty | project ping key, checks named by slug (below) |
| `HEALTHCHECKS_URL` | `https://hc-ping.com` | a self-hosted Healthchecks |
| `HEALTHCHECKS_BACKUP_URL` / `HEALTHCHECKS_ALIVE_URL` | empty | full ping URLs instead of the key |
| `BACKUP_SENTRY_DSN` | `SENTRY_DSN_BACKEND`, `SENTRY_DSN` | where problems are reported; `off` = nowhere |

## Monitoring

**Healthchecks.** With `HEALTHCHECKS_PING_KEY` (Healthchecks project →
Settings → Ping key) the service creates two checks on the first ping,
named after the site's host name, e.g. for `repozytorium.example.edu.pl`:

- `repozytorium-example-edu-pl-backup`: every backup pings `/start`, then
  success or `/fail`, with the end of its log. Set its schedule in
  Healthchecks to the daily one (`30 2 * * *`, grace 3 hours): **a backup that
  did not run** raises an alert as well as one that failed.
- `repozytorium-example-edu-pl-alive`: the health check (`make backup-check`
  runs it by hand). It fails when the REST API or the web interface does not
  answer, when the TLS certificate expires within `BACKUP_TLS_MIN_DAYS`, when
  the disk is over `BACKUP_DISK_MAX_PCT` or under `BACKUP_MIN_FREE_GB`, or
  when the newest backup is older than `BACKUP_MAX_AGE_HOURS`. Period 5
  minutes, grace 10: no ping means the server or the service is down.

Alerts (e-mail, ntfy, …) are set up in Healthchecks.

The check runs on the server and reaches the web interface through the proxy
inside the stack, under the public host name: it does not test the
institution's firewall or DNS. For that, check the public address from
outside as well (an HTTP monitor of your choice).

**GlitchTip/Sentry.** A failed backup is reported as an error, low disk space
and a Solr core that does not answer as warnings, each problem as one issue
(fixed fingerprint per host and step).

## Restore

    make restore DIR=backups/auto/<date>-full [WITH_CONFIG=1]
    # = scripts/restore-backup.sh backups/auto/<date>-full [--with-config]

checks the checksums and asks; then (`scripts/import.sh`) replaces the
database, copies the assetstore in (a daily backup leaves the assetstore volume
as it is), rebuilds the search and OAI indexes, loads the usage statistics
back and compares the number of items with the `MANIFEST`. `WITH_CONFIG=1`
also puts `.env`, `site/`, `proxy/` and the rest of the configuration in place
(the current files are kept as `*.before-restore-<date>`). Restore with the
same release as the backup (`stack_version` in `MANIFEST`), then upgrade.

An uploaded backup is downloaded first:

    make backup-list
    make backup-fetch NAME=2026-12/20261220-030000-full

Cronicle and MCP data (`app-data.tar.gz`) are not put back by the script; when
needed, stop `cron` and `mcp` and unpack the archive into their volumes.

### Restore test

Test a restore regularly (at least every quarter) on another machine:

1. `git clone https://github.com/iplweb/dspace-iplweb.git && cd dspace-iplweb && git checkout v<stack_version>`.
2. `make init` (a temporary `.env`), add `BACKUP_RCLONE_REMOTE` to it, copy
   `rclone/rclone.conf` from the password manager (or set up the same crypt
   remote), `make pull`, then `make backup-fetch NAME=…` for the newest full backup.
3. `make restore DIR=backups/auto/<backup> WITH_CONFIG=1`; when it stops after
   the configuration, set `DSPACE_PUBLIC_URL` to the test address (e.g.
   `http://localhost:8088` with `CADDY_SITE_ADDRESS=:80` and `HTTP_PORT=8088`)
   and turn mail off, then continue.
4. Check: the item count matches (the script compares it), a few items open
   with their files, the statistics of an item show views, login with a local
   account works.
5. Write down the date, the backup, how long it took and what was missing.

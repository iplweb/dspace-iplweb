# Operations

## Everyday commands

    make ps                          # status
    make logs                        # follow all logs (docker compose logs -f <service>)
    make dspace ARGS='index-discovery -b'    # DSpace CLI in the backend container
    docker compose restart frontend  # after changing site/ UI files (FRONTEND=plain: restart plain)
    docker compose up -d             # after changing .env

Container logs go to Docker's log driver (`docker compose logs`). DSpace's own
logs go to the console as well (`log4j2-container.xml`); Cronicle's job logs are
in the panel and in the `cronicle_logs` volume.

## Backup

    make backup          # pg_dump -Fc into backups/dspace-<date>.dump
                         # + backups/handle-server-<date>.tar.gz (keys) if HANDLE_SERVER_DIR exists

A complete backup also needs:

- the `assetstore` volume (the repository's files), e.g.
  `docker run --rm -v dspace-iplweb_assetstore:/a:ro -v "$PWD/backups":/b alpine tar -C /a -czf /b/assetstore-$(date +%F).tgz .`
  or a file-level backup of `docker volume inspect … Mountpoint`;
- `.env` and `site/`;
- optionally `solr_data` (search indexes can be rebuilt with
  `index-discovery -b`, but **usage statistics live only in Solr**), and
  `cronicle_data` (task history and changes made in the panel), `mcp_data`
  (MCP grants and the audit log of writes). `sitemaps` needs no backup:
  DSpace makes the sitemaps again nightly, and at start when there are none.

Restore: `docker compose stop backend cron`, then
`docker compose exec -T db pg_restore -U dspace -d dspace --clean --if-exists < backups/….dump`,
restore the assetstore, `docker compose up -d`, `make dspace ARGS='index-discovery -b'`.

## Rolling back configuration

Every `make configure` / `make web-configure` session that changes something
leaves a snapshot of the configuration as it was before (`.env`, `site/`,
PostgreSQL parameters) in `.configure-history/`:

    make config-history                    # list: when, who, with what, what changed
    make config-diff SNAP=<id>             # differences between the snapshot and now
    make config-restore SNAP=<id>          # go back; asks, then asks what to restart

A restore saves the current state first, so it can itself be undone. The web
configurator has the same under *Change history*. Details:
[Configurator → Change history](configurator.md#change-history-make-config-history).
This covers the files only, not the database or the assetstore (see Backup).

## Importing an existing DSpace

    make import DB=dspace.dump ASSETSTORE=user@oldhost:/dspace/assetstore

See `scripts/import.sh`: it replaces the database, copies the assetstore, lets
DSpace migrate the schema and rebuilds the search and OAI indexes. Usage
statistics: export them on the old server with `[dspace]/bin/dspace
solr-export-statistics` and pass the directory with the CSV files as
`scripts/import.sh --statistics DIR`. A handle server: copy its directory
(`[dspace]/handle-server`) to `./handle-server` and set `HANDLE_SERVER_ENABLED=1`
([Handle server](handle-server.md#adopting-an-existing-handle-server)).

A DSpace 7, 8 or 9 on **the same server** (classic installation) is taken over with
`make adopt`, which finds everything by itself, proposes `.env` and `site/`,
migrates the statistics and verifies the result: see
[Taking over an existing DSpace](adopt.md).

## Upgrading between stack versions

1. Read the release notes of the new version (DSpace version, `.env` changes).
2. `make backup` and back up the assetstore.
3. `git fetch && git checkout <new tag>`; compare `.env.example` and
   `site.example/` with your `.env` and `site/` (new settings have defaults;
   `make configure` shows what differs from the defaults).
4. `make pull` (the published images of the new tag; or `make build`), then `make up`.
   The backend migrates the database at start (Flyway). An `.env` without
   `FRONTEND` keeps the Angular frontend; a new installation gets dspace-plain
   ([Web interface](frontend.md)).

A major DSpace upgrade cannot be rolled back by switching the tag back: DSpace
does not migrate the database backwards; roll back by restoring the backup.

After an upgrade that changes Solr configsets, or when the release notes say
so, rebuild the search index: `make dspace ARGS='index-discovery -b'`.
It removes the index and indexes every item, community and collection again,
which takes from minutes to a few hours depending on the repository (most of
the time of [taking over a DSpace](adopt.md) is this step). While it runs,
search and browse show only the objects indexed so far; run it at a quiet
time. On a large repository `make dspace ARGS='index-discovery -f'` instead
re-indexes everything in place, so search keeps working (old entries are
replaced one by one), but stale entries of deleted objects stay until the next
`-b` (or `index-discovery -c`).

Tasks that are new in a release are added to the scheduler (Cronicle) at the
first start of the new cron image, once ([Scheduled tasks](cronicle.md#tasks-added-by-an-upgrade));
changes to the schedule of existing tasks are listed in the release notes.

Release notes that require a reindex:

- the first release with folded diacritics in facet search and browse
  (`discovery.fold-diacritics`, see
  [Upstream differences](upstream-differences.md#diacritics-folded-in-facet-search-and-browse)):
  until the reindex, items indexed before the upgrade are not found by *lodz*
  for *Łódź* and may be sorted out of order in browse lists. The same applies
  after changing `discovery.fold-diacritics`.
- the first release with `hierarchical-ancestors-keyword.patch`
  ([Upstream differences](upstream-differences.md#hierarchical-browse-of-a-node-with-children)):
  until the reindex, choosing a field (*Dziedzina nauk humanistycznych*) in
  the hierarchical browse does not find items indexed before the upgrade.

## Switching the web interface

`FRONTEND=plain` or `FRONTEND=angular` in `.env` (`make configure` or
`make web-configure`), then `make up`: the chosen frontend starts and the
other one's container is removed; the rest of the stack keeps running.
Logged-in users log in again. Details and the limits of each frontend:
[Web interface](frontend.md).

## Resource limits

See [Configuration → Resources](configuration.md#resources) and
[Database](database.md).

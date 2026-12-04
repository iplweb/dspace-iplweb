# Database (PostgreSQL)

The `db` service is the published `postgres:17` image with a small wrapper
entrypoint (`postgres/entrypoint.sh`, bind-mounted) that turns
`POSTGRESQL_CONF_<parameter>=<value>` variables from `.env` into a configuration
file. Without such variables PostgreSQL runs with its defaults, as before.

## Resources

    DB_MEM_LIMIT=4g      # docker mem_limit of the db container
    DB_CPU_LIMIT=2       # docker cpus

Unset = no limit (the whole host). `make db-autotune` tunes PostgreSQL for these
values, so set them first.

## Tuning (`make db-autotune`)

The stock image starts with 128 MB `shared_buffers` and `random_page_cost` 4.0
(spinning disks). `make db-autotune` computes better settings on the host and
stores them in `.env`; the db container only applies them.

1. Set `DB_MEM_LIMIT` / `DB_CPU_LIMIT` in `.env`. Unset = the whole host, which
   the script warns about: Solr, the backend and the UI need RAM too.
2. Stop the database and measure: `docker compose stop db && make db-autotune`
   (`make db-autotune DRY_RUN=1` only shows the diff; `DIR=/path` measures the disk
   elsewhere; `FORCE=1` runs even if the database is up).
3. Apply: `docker compose up -d` (recreates db, and the other services that read
   `.env`).

What it computes:

- memory, WAL and parallelism (pgtune formulas) from 95 % of `DB_MEM_LIMIT` and
  `DB_CPU_LIMIT` (rounded up): `shared_buffers` 25 %, `effective_cache_size` 75 %,
  `work_mem`, `maintenance_work_mem`, `max_connections`, `wal_buffers`,
  `max_parallel_*`;
- disk: `fio` (installed with apt-get/dnf if missing) measures random 8 kB reads
  at queue depth 1 with O_DIRECT for about 5 s on the filesystem holding the
  `pgdata` volume: < 0.5 ms = fast (`random_page_cost` 1.1,
  `effective_io_concurrency` 200), 0.5–2 ms = medium (1.5 / 32), ≥ 2 ms = slow
  (4.0 / 2). Without fio (or with `--no-disk`) the disk settings stay at the
  PostgreSQL defaults.

The result is a block between `# >>> make db-autotune` and `# <<< make db-autotune`
in `.env`; running it again replaces only the block.

## Setting parameters by hand

Add `POSTGRESQL_CONF_<parameter>=<value>` to `.env` **outside** the block, e.g.

    POSTGRESQL_CONF_log_min_duration_statement=1000

It wins over the block, and `make db-autotune` then leaves that parameter out of
the block. To go back to the defaults, delete the block. Precedence, lowest
first: the `postgresql.conf` in the data directory, `POSTGRESQL_CONF_*`,
`ALTER SYSTEM`. Nothing is written into the data directory.

Check: `docker compose exec db psql -U dspace -c 'SHOW shared_buffers'`.

Origin: the scripts are adapted from bpp-deploy (iplweb), without its
BPP-specific parts (shadow database, external database server).

# Database (PostgreSQL)

The `db` service is the published `postgres:17` image with a small wrapper
entrypoint (`postgres/entrypoint.sh`, bind-mounted) that turns
`POSTGRESQL_CONF_<parameter>=<value>` variables into a configuration file.
They come from two optional, git-ignored files that only the db service reads:

| File | Written by | |
|---|---|---|
| `postgres/postgresql.env` | `make db-autotune` | rewritten **whole** on every run |
| `postgres/postgresql.local.env` | you | never touched by the tooling; wins |

Without them PostgreSQL runs with its defaults, except `jit = off`, which the
wrapper sets unless one of the files sets `POSTGRESQL_CONF_jit` (JIT compilation
costs tens of milliseconds and pays off only for long analytical queries, not for
DSpace's short ones). The db service does **not** read
`.env` (it gets only `POSTGRES_PASSWORD` and the resource limits from it), so it
does not see the other secrets and is not recreated when unrelated `.env`
settings change. `POSTGRESQL_CONF_*` lines in `.env` have no effect.

## Resources

    DB_MEM_LIMIT=4g      # docker mem_limit of the db container
    DB_CPU_LIMIT=2       # docker cpus

Unset = no limit (the whole host). `make db-autotune` tunes PostgreSQL for these
values, so set them first.

## Tuning (`make db-autotune`)

The stock image starts with 128 MB `shared_buffers` and `random_page_cost` 4.0
(spinning disks). `make db-autotune` computes better settings on the host and
stores them in `postgres/postgresql.env`; the db container only applies them.

1. Set `DB_MEM_LIMIT` / `DB_CPU_LIMIT` in `.env`. Unset = the whole host, which
   the script warns about: Solr, the backend and the UI need RAM too.
2. Stop the database and measure: `docker compose stop db && make db-autotune`
   (`make db-autotune DRY_RUN=1` only shows the diff; `DIR=/path` measures the disk
   elsewhere; `FORCE=1` runs even if the database is up).
3. Apply: `docker compose up -d db` (recreates only the db container).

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

Don't edit `postgres/postgresql.env`: the next run overwrites it. To go back to
the defaults, delete it and run `docker compose up -d db`.

## Setting parameters by hand

Put `POSTGRESQL_CONF_<parameter>=<value>` lines in `postgres/postgresql.local.env`
(create it), e.g.

    POSTGRESQL_CONF_log_min_duration_statement=1000
    POSTGRESQL_CONF_shared_buffers=2GB

and run `docker compose up -d db`. This file is read after `postgresql.env`, so
it wins, and `make db-autotune` leaves the parameters set there out of
`postgresql.env`. Precedence, lowest first: the `postgresql.conf` in the data
directory, `postgres/postgresql.env`, `postgres/postgresql.local.env`,
`ALTER SYSTEM`. Nothing is written into the data directory.

Upgrading from a version that kept the tuning in `.env`: `make db-autotune`
warns about leftover `POSTGRESQL_CONF_*` lines there. Move your own ones to
`postgres/postgresql.local.env`, delete the old `# >>> make db-autotune` block,
and run `make db-autotune` again (or move the block's lines to
`postgres/postgresql.env`).

Check: `docker compose exec db psql -U dspace -c 'SHOW shared_buffers'`.

Origin: the scripts are adapted from bpp-deploy (iplweb), without its
BPP-specific parts (shadow database, external database server).

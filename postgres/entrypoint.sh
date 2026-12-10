#!/usr/bin/env bash
# Entrypoint wrapper for the stock postgres image (bind-mounted, no custom image).
# Adapted from bpp-deploy (iplweb) dbserver/conf-z-env.sh.
#
# Renders the container's POSTGRESQL_CONF_<name>=<value> variables (from
# postgres/postgresql.env, written by `make db-autotune`, and
# postgres/postgresql.local.env, by hand) into /tmp/postgresql-env.conf:
#
#     include '<PGDATA>/postgresql.conf'
#     <name> = '<value>'
#     ...
#
# and starts the server with -c config_file=/tmp/postgresql-env.conf. Nothing
# is written into PGDATA. Precedence (lowest to highest): PGDATA's
# postgresql.conf < POSTGRESQL_CONF_* < ALTER SYSTEM (postgresql.auto.conf)
# < -c options on the command line.
#
# Built-in default: jit = off (POSTGRESQL_CONF_jit, overridable in either env
# file). DSpace sends short OLTP queries; a wide Hibernate query whose estimated
# cost crosses jit_above_cost (100000, reached on a repository of a few tens of
# thousands of items, e.g. the collection item-mapper count) would spend tens
# of milliseconds compiling code for a query that runs in a few.
#
# When the command is not the server (e.g. `docker compose run db psql`) it
# execs the stock docker-entrypoint.sh with the arguments unchanged.
#
# Name: letters, digits, '_' and '.' only (e.g. auto_explain.log_min_duration),
# otherwise the variable is skipped with a warning - names go into the file
# unquoted. Values are always single-quoted (PostgreSQL accepts every type this
# way: '4GB', '1.1', 'on'); quotes and backslashes are escaped, multi-line
# values are skipped.
set -Eeuo pipefail

CONF=/tmp/postgresql-env.conf
: "${PGDATA:=/var/lib/postgresql/data}"

# Exit 3 = no non-empty POSTGRESQL_CONF_* variables.
render() {
    # awk + ENVIRON: no parsing of `env` output (values may contain '=').
    awk -v pgdata="$PGDATA" '
        function q(s) { gsub(/\\/, "\\\\", s); gsub(/\047/, "\047\047", s); return "\047" s "\047" }
        BEGIN {
            n = 0
            for (k in ENVIRON) {
                if (k !~ /^POSTGRESQL_CONF_/) continue
                v = ENVIRON[k]
                if (v == "") continue
                name = substr(k, 17)
                if (name !~ /^[A-Za-z_][A-Za-z0-9_.]*$/) {
                    printf "postgres-env: skipping %s - invalid parameter name\n", k > "/dev/stderr"
                    continue
                }
                if (index(v, "\n") > 0) {
                    printf "postgres-env: skipping %s - multi-line value\n", k > "/dev/stderr"
                    continue
                }
                lines[++n] = name " = " q(v)
            }
            if (n == 0) exit 3
            # deterministic file: insertion sort (n is small)
            for (i = 2; i <= n; i++) {
                t = lines[i]
                for (j = i - 1; j >= 1 && lines[j] > t; j--) lines[j + 1] = lines[j]
                lines[j + 1] = t
            }
            print "# Generated from POSTGRESQL_CONF_* (postgres/postgresql*.env) by postgres/entrypoint.sh."
            print "include " q(pgdata "/postgresql.conf")
            for (i = 1; i <= n; i++) print lines[i]
        }
    '
}

# Defaults, unless set (even to an empty value) in postgres/postgresql*.env.
: "${POSTGRESQL_CONF_jit=off}"
export POSTGRESQL_CONF_jit

# The server is started as `postgres ...` or with bare options (`-c ...`).
if [ "${1:-}" = "postgres" ] || [ "${1:0:1}" = "-" ]; then
    rc=0
    render > "$CONF.tmp" || rc=$?
    if [ "$rc" -eq 0 ]; then
        chmod 0644 "$CONF.tmp"
        mv "$CONF.tmp" "$CONF"
        echo "postgres-env: $(grep -c "^[A-Za-z_].* = '" "$CONF") parameter(s) from POSTGRESQL_CONF_* -> $CONF" >&2
        set -- "$@" -c "config_file=$CONF"
    elif [ "$rc" -eq 3 ]; then
        rm -f "$CONF.tmp" "$CONF"
    else
        echo "postgres-env: rendering $CONF failed (exit $rc)" >&2
        exit "$rc"
    fi
fi

exec docker-entrypoint.sh "$@"

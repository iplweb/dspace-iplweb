# shellcheck shell=bash
# ============================================================================
# lib-db-tune.sh - PostgreSQL tuning formulas, sourced by scripts/db-autotune.sh
# ============================================================================
# Adapted from bpp-deploy (iplweb): scripts/lib-db-tune.sh and the formulas of
# dbserver/autotune.sh (a shell port of pgtune-style autotune.py). Unsafe mode,
# lock knobs and the in-container cgroup detection were dropped: here the host
# computes everything from explicit RAM / CPU numbers.
#
# Disk classes (measured: random 8 kB read, queue depth 1, O_DIRECT, mean latency):
#
#   class   latency      random_page_cost  effective_io_conc.  maintenance_io_conc.
#   fast    < 0.5 ms     1.1               200                 100   local SSD / NVMe
#   medium  0.5 - 2 ms   1.5               32                  16    slow SSD, network disk (Ceph, SAN, cloud)
#   slow    >= 2 ms      4.0               2                   10    spinning disk (HDD)
#
# PostgreSQL's defaults assume a spinning disk (random_page_cost = 4.0), which
# on SSD discourages the planner from using indexes. The thresholds are coarse
# and conservative: the class changes in steps, so measurement noise (other
# containers, array cache) rarely moves the result into another class.
# ============================================================================

# Prints "key = value" lines for a disk class (fast|medium|slow). Exit 1 = bad class.
dbtune_disk_settings() {
    case "$1" in
        fast)   printf '%s\n' "random_page_cost = 1.1" "effective_io_concurrency = 200" "maintenance_io_concurrency = 100" ;;
        medium) printf '%s\n' "random_page_cost = 1.5" "effective_io_concurrency = 32" "maintenance_io_concurrency = 16" ;;
        slow)   printf '%s\n' "random_page_cost = 4.0" "effective_io_concurrency = 2" "maintenance_io_concurrency = 10" ;;
        *) return 1 ;;
    esac
}

# Mean latency in microseconds (integer) -> disk class.
dbtune_class_from_latency_us() {
    local us="$1"
    case "$us" in ''|*[!0-9]*) return 1 ;; esac
    if [ "$us" -lt 500 ]; then
        echo fast
    elif [ "$us" -lt 2000 ]; then
        echo medium
    else
        echo slow
    fi
}

# Memory / WAL / parallelism settings, pgtune style, sorted "key = value" lines.
#   $1 = RAM available to PostgreSQL in MB, $2 = CPU cores (integer >= 1)
dbtune_memory_cpu_lines() {
    local ram_mb="$1" nproc="$2" max_parallel=1
    # 1 (<4 cpus), 2 (4), 3 (5-6), 4 (>=7) - as in autotune.py
    if [ "$nproc" -ge 7 ]; then max_parallel=4
    elif [ "$nproc" -ge 5 ]; then max_parallel=3
    elif [ "$nproc" -ge 4 ]; then max_parallel=2
    fi
    LC_ALL=C awk -v ramkb="$((ram_mb * 1024))" -v nproc="$nproc" -v max_parallel="$max_parallel" '
        function normsize(x,   iv) {
            iv = int(x)
            if (iv >= 16 * MB) iv = int(iv / MB) * MB   # readable: whole MB
            if (iv % GB == 0) return sprintf("%dGB", iv / GB)
            if (iv % MB == 0) return sprintf("%dMB", iv / MB)
            return sprintf("%dkB", iv)
        }
        BEGIN {
            GB = 1048576; MB = 1024

            printf "shared_buffers = %s\n", normsize(ramkb / 4)
            printf "effective_cache_size = %s\n", normsize(ramkb * 3 / 4)
            mwm = ramkb / 16; if (mwm > 2 * GB) mwm = 2 * GB
            printf "maintenance_work_mem = %s\n", normsize(mwm)

            # 100 connections per 1 GB RAM, capped at 250
            conns = 100 * ramkb / GB; if (conns > 250) conns = 250
            printf "max_connections = %d\n", int(conns)
            printf "work_mem = %s\n", normsize((ramkb * 3 / 4) / (conns * 3) / max_parallel)

            printf "min_wal_size = %s\n", normsize(GB)
            printf "max_wal_size = %s\n", normsize(4 * GB)

            wb = ramkb * 3 / 4 / 100; if (wb > 16 * MB) wb = 16 * MB
            printf "wal_buffers = %s\n", normsize(wb)

            print "checkpoint_completion_target = 0.7"
            print "default_statistics_target = 100"

            # never below the PostgreSQL default (8): other background workers
            # (logical replication launcher, extensions) share this pool
            printf "max_worker_processes = %d\n", (nproc > 8 ? nproc : 8)
            printf "max_parallel_workers_per_gather = %d\n", max_parallel
            printf "max_parallel_workers = %d\n", nproc
            printf "max_parallel_maintenance_workers = %d\n", max_parallel
        }
    ' | LC_ALL=C sort
}

# Merges two "key = value" sets: lines from $2 replace the same keys in $1.
dbtune_merge_lines() {
    awk -v override="$2" '
        BEGIN {
            n = split(override, L, "\n")
            for (i = 1; i <= n; i++) if (L[i] != "") { k = L[i]; sub(/ = .*/, "", k); N[k] = L[i]; order[++m] = k }
        }
        { k = $0; sub(/ = .*/, "", k); if (k in N) next; print }
        END { for (i = 1; i <= m; i++) print N[order[i]] }
    ' <<<"$1" | LC_ALL=C sort
}

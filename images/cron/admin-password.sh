#!/bin/bash
# Cronicle's own "admin" account (docs/cronicle.md#emergency-access), sourced
# by the entrypoint; tests: images/cron/test/admin-password.test.js.
#
# Cronicle's first setup creates the user admin with the password "admin".
# The direct port (CRON_BIND:CRON_PORT) logs in with it, so Cronicle must never
# run with that password where other machines can reach the port:
#   - CRON_ADMIN_PASSWORD set: it becomes admin's password at every start (so
#     an installation set up without it is fixed by setting it);
#   - not set: allowed only while the port is bound to a loopback address
#     (127.x.x.x, ::1, localhost), else the container refuses to start.

# Whether an address is a loopback one (the host only).
cron_bind_is_loopback() {
    local bind="${1:-}"
    bind="${bind#[}"
    bind="${bind%]}"
    [[ "$bind" =~ ^127\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$ || "$bind" == "::1" || "$bind" == "localhost" ]]
}

# Fails (with the reason on stderr) when Cronicle would accept admin/admin, or
# an unknown password, on a port other machines can reach.
cron_check_admin_exposure() {
    if [ -n "${CRON_ADMIN_PASSWORD:-}" ] || cron_bind_is_loopback "${CRON_BIND:-}"; then
        return 0
    fi
    cat >&2 <<EOF
ERROR: CRON_ADMIN_PASSWORD is not set and Cronicle's port is published on
CRON_BIND=${CRON_BIND:-(unset)}, not only on this host. Cronicle's own login
(user admin, password "admin" after the first setup) would be reachable from
other machines. Set CRON_ADMIN_PASSWORD in .env (e.g. openssl rand -hex 12),
or CRON_BIND=127.0.0.1, then: make up. See docs/cronicle.md#emergency-access.
EOF
    return 1
}

# Sets admin's password to CRON_ADMIN_PASSWORD (when set). Run in
# /opt/cronicle after the setup, before the server starts.
cron_apply_admin_password() {
    if [ -z "${CRON_ADMIN_PASSWORD:-}" ]; then
        echo "WARNING: CRON_ADMIN_PASSWORD not set: Cronicle's admin password stays as it is ('admin' after the first setup); the port is bound to ${CRON_BIND:-} only" >&2
        return 0
    fi
    # The server is not running yet in this container (it is started by the
    # exec at the end of the entrypoint), but a server killed earlier leaves
    # its PID file behind (usually "1", now this script): storage-cli would
    # then refuse to run, taking it for a running server.
    rm -f logs/cronicled.pid
    # storage-cli directly, not "bin/control.sh admin": control.sh passes the
    # password unquoted, so one with spaces or * would be set wrongly.
    node bin/storage-cli.js admin admin "$CRON_ADMIN_PASSWORD" >/dev/null
    echo "Cronicle: admin password set from CRON_ADMIN_PASSWORD"
}

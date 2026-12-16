#!/bin/sh
# Writes the crontab from BACKUP_SCHEDULE_* and runs busybox crond in the
# foreground. Any other command (dspace-backup full, rclone config, sh) is run
# as given, with the same environment.
set -eu

if [ "${1:-crond}" != crond ]; then
    exec "$@"
fi

# crond starts jobs with an empty environment: keep this one for them.
umask 077
export -p | grep -v -e ' HOME=' -e ' PWD=' -e ' SHLVL=' > /run/backup.env

daily=${BACKUP_SCHEDULE_DAILY:-30 2 * * *}
full=${BACKUP_SCHEDULE_FULL:-0 3 * * 0}
check=${BACKUP_CHECK_SCHEDULE:-*/5 * * * *}
log=/proc/1/fd/1

mkdir -p /etc/crontabs
{
    if [ "${BACKUP_ENABLED:-1}" != 0 ]; then
        [ "$daily" = off ] || echo "$daily . /run/backup.env; dspace-backup daily >$log 2>&1"
        [ "$full" = off ] || echo "$full . /run/backup.env; dspace-backup full >$log 2>&1"
    fi
    [ "$check" = off ] || echo "$check . /run/backup.env; dspace-check --quiet >$log 2>&1"
} > /etc/crontabs/root

echo "dspace-backup ${DSPACE_IPLWEB_VERSION:-}: schedule (TZ=${TZ:-UTC})"
sed 's/ \. \/run.*; / -> /; s/ >.*//' /etc/crontabs/root
exec crond -f -l 6 -c /etc/crontabs

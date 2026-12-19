#!/bin/sh
# Country, city and coordinates for usage statistics events recorded without them
# (GeoipBackfill.java; docs/configuration.md#usage-statistics-country-and-city-geoip).
# Installed as /usr/local/bin/dspace-geoip-backfill. Run after a migration, or after
# GeoIP was switched on: docker compose exec backend dspace-geoip-backfill [--dry-run]
exec java ${GEOIP_BACKFILL_JAVA_OPTS:--Xmx1g} -cp "/usr/local/lib/dspace-iplweb:/dspace/lib/*" GeoipBackfill "$@"

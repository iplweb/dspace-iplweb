/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.statistics;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import org.apache.solr.client.solrj.SolrQuery;
import org.apache.solr.client.solrj.response.QueryResponse;
import org.apache.solr.client.solrj.response.RangeFacet;

/**
 * Downloads over time (docs/statistics.md#downloads-over-time): one bucket per
 * day, week (ISO, from Monday), month or year of the period, zeros included.
 * Asked in the report's own query as a range facet on the event time, with
 * Solr's TZ set to the report's time zone, so months and DST follow the
 * calendar of the repository.
 */
public final class DownloadsSeries {

    /** At most this many buckets: a day interval over three years is refused. */
    public static final int MAX_BUCKETS = 1100;

    public enum Interval {
        DAY("+1DAY"), WEEK("+7DAYS"), MONTH("+1MONTH"), YEAR("+1YEAR");

        final String gap;

        Interval(String gap) {
            this.gap = gap;
        }

        /** The parameter's value (day, week, month, year), or null when it is none. */
        public static Interval of(String value) {
            if (value == null) {
                return null;
            }
            for (Interval i : values()) {
                if (i.name().toLowerCase(Locale.ROOT).equals(value.trim().toLowerCase(Locale.ROOT))) {
                    return i;
                }
            }
            return null;
        }

        /** The first day of the bucket a day falls into. */
        LocalDate floor(LocalDate day) {
            return switch (this) {
                case DAY -> day;
                case WEEK -> day.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
                case MONTH -> day.withDayOfMonth(1);
                case YEAR -> day.withDayOfYear(1);
            };
        }

        LocalDate next(LocalDate bucketStart) {
            return switch (this) {
                case DAY -> bucketStart.plusDays(1);
                case WEEK -> bucketStart.plusWeeks(1);
                case MONTH -> bucketStart.plusMonths(1);
                case YEAR -> bucketStart.plusYears(1);
            };
        }
    }

    /** One bucket: its first day within the period, and its downloads. */
    public record Bucket(LocalDate start, long downloads) {
    }

    private DownloadsSeries() {
    }

    /**
     * The calendar starts of the buckets covering the period (the first one
     * may begin before the period's start).
     * @throws IllegalArgumentException when there would be more than {@link #MAX_BUCKETS}
     */
    public static List<LocalDate> bucketStarts(LocalDate start, LocalDate end, Interval interval) {
        List<LocalDate> starts = new ArrayList<>();
        for (LocalDate b = interval.floor(start); !b.isAfter(end); b = interval.next(b)) {
            if (starts.size() == MAX_BUCKETS) {
                throw new IllegalArgumentException("too many " + interval.name().toLowerCase(Locale.ROOT)
                    + "s in the period (at most " + MAX_BUCKETS + "): choose a longer interval");
            }
            starts.add(b);
        }
        return starts;
    }

    /** Checks the number of buckets before the query is sent. */
    public static void validate(LocalDate start, LocalDate end, Interval interval) {
        if (interval == Interval.DAY && ChronoUnit.DAYS.between(start, end) + 1 > MAX_BUCKETS) {
            throw new IllegalArgumentException("too many days in the period (at most " + MAX_BUCKETS
                + "): choose a longer interval");
        }
        bucketStarts(start, end, interval);
    }

    /** Adds the range facet of the series to the report's query. */
    public static void addTo(SolrQuery q, LocalDate start, LocalDate end, Interval interval, ZoneId zone) {
        q.setFacet(true);
        q.set("facet.range", "time");
        q.set("f.time.facet.range.start", interval.floor(start).atStartOfDay(zone).toInstant().toString());
        q.set("f.time.facet.range.end", end.plusDays(1).atStartOfDay(zone).toInstant().toString());
        q.set("f.time.facet.range.gap", interval.gap);
        q.set("f.time.facet.mincount", 0);
        q.set("TZ", zone.getId());
    }

    /**
     * The series of the answer: every bucket of the period, with zeros; a
     * bucket's start is the later of its calendar start and the period's start.
     */
    static List<Bucket> fromSolr(QueryResponse response, LocalDate start, LocalDate end, Interval interval,
                                 ZoneId zone) {
        Map<LocalDate, Long> counts = new LinkedHashMap<>();
        if (response.getFacetRanges() != null) {
            for (RangeFacet<?, ?> range : response.getFacetRanges()) {
                if (!"time".equals(range.getName())) {
                    continue;
                }
                for (RangeFacet.Count c : (List<RangeFacet.Count>) range.getCounts()) {
                    LocalDate day = day(c.getValue(), zone);
                    if (day != null && c.getCount() > 0) {
                        counts.merge(interval.floor(day), (long) c.getCount(), Long::sum);
                    }
                }
            }
        }
        return buckets(counts, start, end, interval);
    }

    /** Every bucket of the period from counts keyed by calendar bucket start. */
    public static List<Bucket> buckets(Map<LocalDate, Long> counts, LocalDate start, LocalDate end, Interval interval) {
        List<Bucket> out = new ArrayList<>();
        for (LocalDate b : bucketStarts(start, end, interval)) {
            out.add(new Bucket(b.isBefore(start) ? start : b, counts.getOrDefault(b, 0L)));
        }
        return out;
    }

    /** A range bucket's key (Solr's ISO instant, as a string or a Date) as a day in the zone. */
    public static LocalDate day(Object key, ZoneId zone) {
        if (key instanceof Date d) {
            return d.toInstant().atZone(zone).toLocalDate();
        }
        if (key == null) {
            return null;
        }
        try {
            return Instant.parse(key.toString()).atZone(zone).toLocalDate();
        } catch (java.time.format.DateTimeParseException e) {
            return null; // not an instant: Solr answered something else, the bucket stays 0
        }
    }
}

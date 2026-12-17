/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.statistics;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.apache.solr.client.solrj.SolrQuery;
import org.apache.solr.client.solrj.response.PivotField;
import org.apache.solr.client.solrj.response.QueryResponse;

/**
 * The statistics core query of the file downloads report (docs/statistics.md#file-downloads):
 * downloads of files in ORIGINAL bundles in a period of whole days, counted
 * as DSpace's own TotalDownloads report counts them (StatisticsDataVisits:
 * views only, i.e. events without a statistics_type or with "view"; no bots
 * unless solr-statistics.query.filter.isBot is false), optionally within a
 * community, collection or item (owningComm / owningColl / owningItem, which
 * DSpace stores with every event, ancestors included).
 * <p>
 * One pivot facet owningItem → id gives every downloaded file with its item,
 * also for files and items deleted since.
 */
public final class DownloadsQuery {

    /** The pivot of the query: item, then file. */
    static final String PIVOT = "owningItem,id";

    /** DSpace's type of a file (Constants.BITSTREAM). */
    static final int BITSTREAM = 0;

    public final LocalDate start;
    public final LocalDate end;
    /** "community", "collection" or "item", or null for the whole repository. */
    public final String scopeType;
    public final UUID scopeId;

    public DownloadsQuery(LocalDate start, LocalDate end, String scopeType, UUID scopeId) {
        if (start == null || end == null) {
            throw new IllegalArgumentException("startDate and endDate are required");
        }
        if (start.isAfter(end)) {
            throw new IllegalArgumentException("startDate is after endDate");
        }
        if ((scopeType == null) != (scopeId == null)
            || scopeType != null && !scopeType.equals("community") && !scopeType.equals("collection")
            && !scopeType.equals("item")) {
            throw new IllegalArgumentException("scope must be a community, a collection or an item");
        }
        this.start = start;
        this.end = end;
        this.scopeType = scopeType;
        this.scopeId = scopeId;
    }

    /**
     * A date parameter (YYYY-MM-DD); null or blank gives the fallback.
     * @throws IllegalArgumentException when it is not a date
     */
    public static LocalDate date(String value, LocalDate fallback, String name) {
        if (value == null || value.isBlank()) {
            return fallback;
        }
        try {
            return LocalDate.parse(value.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException(name + " is not a date (YYYY-MM-DD): " + value);
        }
    }

    /**
     * Solr's time range of the period: from the start of the first day to the
     * start of the day after the last, in the given time zone.
     */
    String timeFilter(ZoneId zone) {
        return "time:[" + start.atStartOfDay(zone).toInstant() + " TO "
            + end.plusDays(1).atStartOfDay(zone).toInstant() + "}";
    }

    /** The filter queries, in order. */
    List<String> filters(ZoneId zone, boolean filterBots) {
        List<String> fq = filtersWithoutTime(filterBots);
        fq.add(timeFilter(zone));
        return fq;
    }

    /** The filter queries without the period: every counted download in scope. */
    List<String> filtersWithoutTime(boolean filterBots) {
        List<String> fq = new ArrayList<>();
        fq.add("type:" + BITSTREAM);
        fq.add("bundleName:ORIGINAL");
        // StatisticsDataVisits: views only (search and workflow events have a statistics_type of their own)
        fq.add("-(statistics_type:[* TO *] AND -statistics_type:view)");
        if (filterBots) {
            fq.add("-isBot:true");
        }
        if (scopeType != null) {
            fq.add(switch (scopeType) {
                case "community" -> "owningComm:";
                case "collection" -> "owningColl:";
                default -> "owningItem:";
            } + scopeId);
        }
        return fq;
    }

    /** The query: no documents, the pivot of every item and file with at least one download. */
    public SolrQuery solrQuery(ZoneId zone, boolean filterBots) {
        SolrQuery q = new SolrQuery("*:*");
        q.setRows(0);
        for (String fq : filters(zone, filterBots)) {
            q.addFilterQuery(fq);
        }
        q.setFacet(true);
        q.setFacetMinCount(1);
        q.setFacetLimit(-1);
        q.addFacetPivotField(PIVOT);
        q.set("facet.pivot.mincount", 1);
        return q;
    }

    /** The query of the series as well: the same pivot plus a range facet on the time. */
    public SolrQuery solrQuery(ZoneId zone, boolean filterBots, DownloadsSeries.Interval interval) {
        SolrQuery q = solrQuery(zone, filterBots);
        if (interval != null) {
            DownloadsSeries.addTo(q, start, end, interval, zone);
        }
        return q;
    }

    /** The earliest counted download in scope, whatever the period: one document, its time only. */
    public SolrQuery firstQuery(boolean filterBots) {
        SolrQuery q = new SolrQuery("*:*");
        for (String fq : filtersWithoutTime(filterBots)) {
            q.addFilterQuery(fq);
        }
        q.setRows(1);
        q.setFields("time");
        q.setSort("time", SolrQuery.ORDER.asc);
        return q;
    }

    /** The day of the earliest download of {@link #firstQuery}'s answer in the zone, or null. */
    public static LocalDate first(QueryResponse response, ZoneId zone) {
        if (response.getResults() == null || response.getResults().isEmpty()) {
            return null;
        }
        return DownloadsSeries.day(response.getResults().get(0).getFieldValue("time"), zone);
    }

    /** A downloaded file of the answer: its item (null when the event has none) and its count. */
    public record Count(UUID item, UUID bitstream, long downloads) {
    }

    /** The answer as one count per file, in the order of Solr's pivot. */
    public static List<Count> counts(QueryResponse response) {
        var pivots = response.getFacetPivot();
        return counts(pivots == null ? null : pivots.get(PIVOT));
    }

    static List<Count> counts(List<PivotField> items) {
        Map<UUID, Count> byFile = new LinkedHashMap<>();
        if (items == null) {
            return List.of();
        }
        for (PivotField item : items) {
            UUID itemId = uuid(item.getValue());
            List<PivotField> files = item.getPivot();
            if (files == null) {
                continue;
            }
            for (PivotField file : files) {
                UUID fileId = uuid(file.getValue());
                if (fileId == null || file.getCount() <= 0) {
                    continue;
                }
                // a file has one owning item; should an event name another, the counts add up
                Count before = byFile.get(fileId);
                byFile.put(fileId, new Count(before != null ? before.item() : itemId, fileId,
                    file.getCount() + (before != null ? before.downloads() : 0)));
            }
        }
        return new ArrayList<>(byFile.values());
    }

    static UUID uuid(Object value) {
        if (value == null) {
            return null;
        }
        try {
            return UUID.fromString(value.toString());
        } catch (IllegalArgumentException e) {
            return null; // not an id (an event of an old DSpace with integer ids): not counted
        }
    }
}

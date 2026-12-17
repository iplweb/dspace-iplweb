/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.statistics;

import java.text.Collator;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * The file downloads report (docs/statistics.md#file-downloads): one row per file, the
 * most downloaded first. Its JSON is the body of
 * GET /api/iplweb/statistics/downloads.
 */
public final class DownloadsReport {

    /** The community, collection or item the report is limited to. */
    public record Scope(UUID id, String name, String type) {
    }

    /**
     * One file. Item fields are null when the item is gone; bitstream name and
     * format are null when the file is gone (deleted = true).
     */
    public record Row(UUID itemId, String handle, String title, String url, String collection,
                      UUID bitstreamId, String name, String format, boolean deleted, long downloads) {
    }

    public final LocalDate start;
    public final LocalDate end;
    public final Scope scope;
    public final List<Row> rows;
    /** Downloads over time (with an interval), else null. */
    public final List<DownloadsSeries.Bucket> series;
    /** The day of the earliest counted download in scope, whatever the period; null when there is none. */
    public final LocalDate firstDownload;

    public DownloadsReport(LocalDate start, LocalDate end, Scope scope, List<Row> rows) {
        this(start, end, scope, rows, null, null);
    }

    public DownloadsReport(LocalDate start, LocalDate end, Scope scope, List<Row> rows,
                           List<DownloadsSeries.Bucket> series, LocalDate firstDownload) {
        this.series = series == null ? null : List.copyOf(series);
        this.firstDownload = firstDownload;
        this.start = start;
        this.end = end;
        this.scope = scope;
        List<Row> sorted = new ArrayList<>(rows);
        sorted.sort(ORDER);
        this.rows = List.copyOf(sorted);
    }

    private static final Collator COLLATOR = Collator.getInstance(Locale.forLanguageTag("pl"));
    private static final Comparator<String> TEXT =
        Comparator.nullsLast((a, b) -> COLLATOR.compare(a, b));

    /** Most downloads first, then by item title and file name (Polish collation, missing ones last). */
    static final Comparator<Row> ORDER = Comparator.comparingLong(Row::downloads).reversed()
        .thenComparing(Row::title, TEXT)
        .thenComparing(Row::name, TEXT)
        .thenComparing(r -> r.bitstreamId().toString());

    public long total() {
        return rows.stream().mapToLong(Row::downloads).sum();
    }

    /** The JSON body (field names as the API documents them). */
    public String json() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("startDate", start.toString());
        body.put("endDate", end.toString());
        if (scope == null) {
            body.put("scope", null);
        } else {
            Map<String, Object> s = new LinkedHashMap<>();
            s.put("id", scope.id().toString());
            s.put("name", scope.name());
            s.put("type", scope.type());
            body.put("scope", s);
        }
        body.put("total", total());
        List<Object> list = new ArrayList<>();
        for (Row r : rows) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", r.itemId() == null ? null : r.itemId().toString());
            item.put("handle", r.handle());
            item.put("title", r.title());
            item.put("url", r.url());
            Map<String, Object> file = new LinkedHashMap<>();
            file.put("id", r.bitstreamId().toString());
            file.put("name", r.name());
            file.put("format", r.format());
            file.put("deleted", r.deleted());
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("item", item);
            row.put("collection", r.collection());
            row.put("bitstream", file);
            row.put("downloads", r.downloads());
            list.add(row);
        }
        body.put("rows", list);
        body.put("firstDownload", firstDownload == null ? null : firstDownload.toString());
        if (series != null) {
            List<Object> buckets = new ArrayList<>();
            for (DownloadsSeries.Bucket b : series) {
                Map<String, Object> bucket = new LinkedHashMap<>();
                bucket.put("start", b.start().toString());
                bucket.put("downloads", b.downloads());
                buckets.add(bucket);
            }
            body.put("series", buckets);
        }
        try {
            return new ObjectMapper().writeValueAsString(body);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("downloads report: JSON of plain maps failed", e);
        }
    }
}

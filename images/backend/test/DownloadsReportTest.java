/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 *
 * Unit tests of the file downloads report (docs/statistics.md#file-downloads,
 * overlay/.../pl/iplweb/dspace/statistics): the statistics core query, reading
 * its pivot, the order of the rows, JSON, CSV and XLSX. Run in the image build
 * on the installed DSpace, with the JDK's single-file launcher (no test
 * framework):
 *
 *   java -cp '/dspace/lib/*' DownloadsReportTest.java
 *
 * A failed check stops the build. The REST endpoint itself (authorisation,
 * parameters, the database lookups) is checked on a running stack
 * (docs/statistics.md#file-downloads).
 */

import java.io.ByteArrayInputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.solr.client.solrj.SolrQuery;
import org.apache.solr.client.solrj.response.PivotField;
import pl.iplweb.dspace.statistics.DownloadsExport;
import pl.iplweb.dspace.statistics.DownloadsQuery;
import pl.iplweb.dspace.statistics.DownloadsReport;
import pl.iplweb.dspace.statistics.DownloadsSeries;
import pl.iplweb.dspace.statistics.DownloadsSeries.Interval;

public class DownloadsReportTest {

    private static int checks;

    static final UUID ITEM_A = UUID.fromString("11111111-1111-1111-1111-111111111111");
    static final UUID ITEM_B = UUID.fromString("22222222-2222-2222-2222-222222222222");
    static final UUID FILE_1 = UUID.fromString("aaaaaaaa-0000-0000-0000-000000000001");
    static final UUID FILE_2 = UUID.fromString("aaaaaaaa-0000-0000-0000-000000000002");
    static final UUID FILE_3 = UUID.fromString("aaaaaaaa-0000-0000-0000-000000000003");
    static final UUID COLL = UUID.fromString("cccccccc-0000-0000-0000-000000000000");

    public static void main(String[] args) throws Exception {
        query();
        dates();
        pivot();
        order();
        json();
        csv();
        xlsx();
        series();
        System.out.println("DownloadsReportTest: " + checks + " checks passed");
    }

    static void check(boolean ok, String what) {
        checks++;
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    static void throwsIllegal(Runnable r, String what) {
        try {
            r.run();
        } catch (IllegalArgumentException e) {
            checks++;
            return;
        }
        throw new AssertionError("expected IllegalArgumentException: " + what);
    }

    static void query() {
        var q = new DownloadsQuery(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 12, 31), null, null);
        SolrQuery s = q.solrQuery(ZoneId.of("Europe/Warsaw"), true);
        List<String> fq = Arrays.asList(s.getFilterQueries());
        check(fq.contains("type:0"), "files only");
        check(fq.contains("bundleName:ORIGINAL"), "ORIGINAL bundle only");
        check(fq.contains("-(statistics_type:[* TO *] AND -statistics_type:view)"), "views only, as DSpace");
        check(fq.contains("-isBot:true"), "no bots");
        check(fq.contains("time:[2025-12-31T23:00:00Z TO 2026-12-31T23:00:00Z}"),
            "whole local days, end exclusive: " + fq);
        check(fq.stream().noneMatch(f -> f.startsWith("owning")), "no scope filter for the repository");
        check("owningItem,id".equals(s.get("facet.pivot")), "pivot item -> file");
        check("-1".equals(s.get("facet.limit")) && "0".equals(s.get("rows")), "all files, no documents");

        var summer = new DownloadsQuery(LocalDate.of(2026, 7, 1), LocalDate.of(2026, 7, 1), "collection", COLL);
        List<String> fq2 = Arrays.asList(summer.solrQuery(ZoneId.of("Europe/Warsaw"), false).getFilterQueries());
        check(fq2.contains("time:[2026-06-30T22:00:00Z TO 2026-07-01T22:00:00Z}"), "summer time: " + fq2);
        check(!fq2.contains("-isBot:true"), "bots counted when solr-statistics.query.filter.isBot = false");
        check(fq2.contains("owningColl:" + COLL), "collection scope");
        var comm = new DownloadsQuery(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 2), "community", COLL);
        check(Arrays.asList(comm.solrQuery(ZoneId.of("UTC"), true).getFilterQueries()).contains("owningComm:" + COLL),
            "community scope");

        throwsIllegal(() -> new DownloadsQuery(LocalDate.of(2026, 2, 1), LocalDate.of(2026, 1, 1), null, null),
            "start after end");
        throwsIllegal(() -> new DownloadsQuery(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 1), "bitstream", COLL),
            "scope of another type");
        var item = new DownloadsQuery(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 2), "item", ITEM_A);
        check(Arrays.asList(item.solrQuery(ZoneId.of("UTC"), true).getFilterQueries()).contains("owningItem:" + ITEM_A),
            "item scope");
        SolrQuery first = item.firstQuery(true);
        List<String> ffq = Arrays.asList(first.getFilterQueries());
        check(ffq.contains("owningItem:" + ITEM_A) && ffq.contains("-isBot:true") && ffq.contains("type:0")
            && ffq.stream().noneMatch(f -> f.startsWith("time:")), "first download: same filters, any time: " + ffq);
        check("1".equals(first.get("rows")) && "time asc".equals(first.get("sort")) && "time".equals(first.get("fl")),
            "first download: the earliest event's time only");
        check(item.solrQuery(ZoneId.of("UTC"), true, null).get("facet.range") == null, "no interval: no range facet");
        throwsIllegal(() -> new DownloadsQuery(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 1), "community", null),
            "scope type without id");
        new DownloadsQuery(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 1), null, null);
        checks++; // one day is a period
    }

    static void dates() {
        LocalDate fallback = LocalDate.of(2026, 1, 1);
        check(DownloadsQuery.date(null, fallback, "startDate") == fallback, "missing: fallback");
        check(DownloadsQuery.date(" ", fallback, "startDate") == fallback, "blank: fallback");
        check(DownloadsQuery.date("2025-03-04", fallback, "startDate").equals(LocalDate.of(2025, 3, 4)), "parsed");
        throwsIllegal(() -> DownloadsQuery.date("2025-13-01", fallback, "startDate"), "no month 13");
        throwsIllegal(() -> DownloadsQuery.date("04.03.2025", fallback, "startDate"), "only ISO dates");
    }

    static PivotField pf(String field, Object value, int count, List<PivotField> pivot) {
        return new PivotField(field, value, count, pivot, null, null, null);
    }

    @SuppressWarnings("unchecked")
    static List<DownloadsQuery.Count> counts(List<PivotField> pivot) throws Exception {
        Method m = DownloadsQuery.class.getDeclaredMethod("counts", List.class);
        m.setAccessible(true);
        return (List<DownloadsQuery.Count>) m.invoke(null, pivot);
    }

    static void pivot() throws Exception {
        List<PivotField> answer = List.of(
            pf("owningItem", ITEM_A.toString(), 7, List.of(pf("id", FILE_1.toString(), 5, null),
                pf("id", FILE_2.toString(), 2, null))),
            pf("owningItem", ITEM_B.toString(), 3, List.of(pf("id", FILE_3.toString(), 3, null),
                pf("id", "123", 4, null))),
            pf("owningItem", "not-a-uuid", 1, List.of(pf("id", FILE_1.toString(), 1, null))),
            pf("owningItem", ITEM_B.toString(), 0, null));
        List<DownloadsQuery.Count> c = counts(answer);
        check(c.size() == 3, "three files: " + c);
        check(c.get(0).equals(new DownloadsQuery.Count(ITEM_A, FILE_1, 6)),
            "a file counted under two items adds up, first item kept: " + c.get(0));
        check(c.get(1).equals(new DownloadsQuery.Count(ITEM_A, FILE_2, 2)), "second file");
        check(c.get(2).equals(new DownloadsQuery.Count(ITEM_B, FILE_3, 3)), "a non-UUID file id is skipped");
        check(counts(null).isEmpty(), "no pivot in the answer: no rows");
    }

    static DownloadsReport.Row row(String title, String name, long downloads, UUID file) {
        return new DownloadsReport.Row(ITEM_A, "11111/1", title, title == null ? null : "https://r.example/items/" + ITEM_A,
            "Monografie", file, name, name == null ? null : "Adobe PDF", name == null, downloads);
    }

    static DownloadsReport sample() {
        return new DownloadsReport(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 12, 31), null, List.of(
            row("Zażółć", "b.pdf", 3, FILE_2),
            row("Ala", "a.pdf", 3, FILE_1),
            row("=HYPERLINK(\"http://evil\")", "x;y \"z\".pdf", 10, FILE_3),
            row(null, null, 1, UUID.fromString("aaaaaaaa-0000-0000-0000-000000000004")),
            row("Łódź", "c.pdf", 0, UUID.fromString("aaaaaaaa-0000-0000-0000-000000000005"))));
    }

    static void order() {
        DownloadsReport r = sample();
        List<String> titles = r.rows.stream().map(DownloadsReport.Row::title).toList();
        check(titles.equals(Arrays.asList("=HYPERLINK(\"http://evil\")", "Ala", "Zażółć", null, "Łódź")),
            "most downloads first, then title: " + titles);
        check(r.total() == 17, "total");
        var polish = new DownloadsReport(r.start, r.end, null, List.of(row("Zebra", "z", 1, FILE_1),
            row("Łódź", "l", 1, FILE_2), row("Lato", "a", 1, FILE_3)));
        check(polish.rows.stream().map(DownloadsReport.Row::title).toList().equals(List.of("Lato", "Łódź", "Zebra")),
            "Polish collation: Ł after L, before Z");
    }

    static void json() {
        String j = sample().json();
        check(j.startsWith("{\"startDate\":\"2026-01-01\",\"endDate\":\"2026-12-31\",\"scope\":null,\"total\":17,"
            + "\"rows\":[{\"item\":{\"id\":\"" + ITEM_A + "\",\"handle\":\"11111/1\""), "JSON head: " + j);
        check(j.contains("\"bitstream\":{\"id\":\"" + FILE_3 + "\",\"name\":\"x;y \\\"z\\\".pdf\",\"format\":\"Adobe PDF\","
            + "\"deleted\":false},\"downloads\":10}"), "JSON row");
        check(j.contains("\"name\":null,\"format\":null,\"deleted\":true},\"downloads\":1}"), "deleted file");
        check(j.contains("\"collection\":\"Monografie\""), "collection");
        var scoped = new DownloadsReport(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 1),
            new DownloadsReport.Scope(COLL, "Monografie", "collection"), List.of());
        check(scoped.json().equals("{\"startDate\":\"2026-01-01\",\"endDate\":\"2026-01-01\",\"scope\":{\"id\":\""
            + COLL + "\",\"name\":\"Monografie\",\"type\":\"collection\"},\"total\":0,\"rows\":[],"
            + "\"firstDownload\":null}"), "scope, no rows, no series key: " + scoped.json());
        var timed = new DownloadsReport(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 2), null, List.of(),
            List.of(new DownloadsSeries.Bucket(LocalDate.of(2026, 1, 1), 2), new DownloadsSeries.Bucket(LocalDate.of(2026, 1, 2), 0)),
            LocalDate.of(2025, 5, 6));
        check(timed.json().endsWith("\"rows\":[],\"firstDownload\":\"2025-05-06\",\"series\":[{\"start\":\"2026-01-01\","
            + "\"downloads\":2},{\"start\":\"2026-01-02\",\"downloads\":0}]}"), "series and first download: " + timed.json());
    }

    static void csv() {
        byte[] bytes = DownloadsExport.csv(sample(), "pl");
        check(bytes[0] == (byte) 0xEF && bytes[1] == (byte) 0xBB && bytes[2] == (byte) 0xBF, "UTF-8 BOM");
        String text = new String(bytes, StandardCharsets.UTF_8).substring(1);
        String[] lines = text.split("\r\n", -1);
        check(lines[0].equals("Tytuł pozycji;Adres pozycji;Kolekcja;Plik;Format;Pobrania"), "Polish header");
        check(lines[1].equals("\"'=HYPERLINK(\"\"http://evil\"\")\";https://r.example/items/" + ITEM_A
            + ";Monografie;\"x;y \"\"z\"\".pdf\";Adobe PDF;10"), "formula guarded, quoting: " + lines[1]);
        check(lines[4].equals("(usunięty);;Monografie;(usunięty);;1"), "deleted item and file: " + lines[4]);
        check(lines.length == 7 && lines[6].isEmpty(), "CRLF after every row, no total row");
        String en = new String(DownloadsExport.csv(sample(), "en"), StandardCharsets.UTF_8);
        check(en.startsWith("\uFEFFItem title;Item URL;Collection;File;Format;Downloads\r\n"), "English header");
        check(DownloadsExport.filename(sample(), "pl", "csv").equals("pobrania-2026-01-01_2026-12-31.csv"), "pl name");
        check(DownloadsExport.filename(sample(), "en", "xlsx").equals("downloads-2026-01-01_2026-12-31.xlsx"),
            "en name");
        for (String bad : List.of("+1", "-1", "@SUM(A1)", "\t=1", "\r=1")) {
            check(new String(DownloadsExport.csv(new DownloadsReport(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 1),
                null, List.of(row(bad, "f", 1, FILE_1))), "en"), StandardCharsets.UTF_8).contains("\n\"'" + bad.charAt(0))
                || new String(DownloadsExport.csv(new DownloadsReport(LocalDate.of(2026, 1, 1),
                LocalDate.of(2026, 1, 1), null, List.of(row(bad, "f", 1, FILE_1))), "en"), StandardCharsets.UTF_8)
                .contains("\n'" + bad.charAt(0)), "guarded: " + bad);
        }
    }

    static void xlsx() throws Exception {
        try (var wb = new XSSFWorkbook(new ByteArrayInputStream(DownloadsExport.xlsx(sample(), "pl")))) {
            check(wb.getNumberOfSheets() == 1 && wb.getSheetName(0).equals("Pobrania"), "one sheet");
            Sheet s = wb.getSheetAt(0);
            check(s.getRow(0).getCell(0).getStringCellValue().equals("Tytuł pozycji"), "header");
            check(wb.getFontAt(s.getRow(0).getCell(0).getCellStyle().getFontIndex()).getBold(), "bold header");
            check(s.getPaneInformation() != null && s.getPaneInformation().isFreezePane()
                && s.getPaneInformation().getHorizontalSplitPosition() == 1, "header row frozen");
            check(s.getRow(1).getCell(0).getStringCellValue().equals("=HYPERLINK(\"http://evil\")")
                && s.getRow(1).getCell(0).getCellType() == CellType.STRING, "text stays text, not a formula");
            check(s.getRow(1).getCell(5).getCellType() == CellType.NUMERIC
                && s.getRow(1).getCell(5).getNumericCellValue() == 10, "numeric downloads");
            check(s.getRow(1).getCell(1).getHyperlink() != null
                && s.getRow(1).getCell(1).getHyperlink().getAddress().equals("https://r.example/items/" + ITEM_A),
                "item URL is a link");
            check(s.getRow(4).getCell(1).getHyperlink() == null, "no link without an item");
            check(s.getRow(6).getCell(0).getStringCellValue().equals("Razem")
                && s.getRow(6).getCell(5).getNumericCellValue() == 17, "total row");
            check(s.getLastRowNum() == 6, "header, five rows, total");
            check(wb.getCTWorkbook() != null && s.getWorkbook() == wb
                && ((org.apache.poi.xssf.usermodel.XSSFSheet) s).getCTWorksheet().isSetAutoFilter()
                && ((org.apache.poi.xssf.usermodel.XSSFSheet) s).getCTWorksheet().getAutoFilter().getRef().equals("A1:F6"),
                "autofilter over header and rows, not the total");
        }
        try (var wb = new XSSFWorkbook(new ByteArrayInputStream(DownloadsExport.xlsx(
            new DownloadsReport(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 1), null, List.of()), "en")))) {
            Sheet s = wb.getSheetAt(0);
            check(wb.getSheetName(0).equals("Downloads") && s.getRow(1).getCell(0).getStringCellValue().equals("Total")
                && s.getRow(1).getCell(5).getNumericCellValue() == 0, "empty report: header and a zero total");
        }
    }

    static void series() throws Exception {
        check(Interval.of("Month") == Interval.MONTH && Interval.of(" week ") == Interval.WEEK
            && Interval.of("quarter") == null && Interval.of(null) == null, "interval names");
        // weeks: ISO, from Monday; the first bucket is partial
        List<LocalDate> weeks = DownloadsSeries.bucketStarts(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 12),
            Interval.WEEK);
        check(weeks.equals(List.of(LocalDate.of(2025, 12, 29), LocalDate.of(2026, 1, 5), LocalDate.of(2026, 1, 12))),
            "week starts: " + weeks);
        var filled = DownloadsSeries.buckets(Map.of(LocalDate.of(2026, 1, 5), 4L), LocalDate.of(2026, 1, 1),
            LocalDate.of(2026, 1, 12), Interval.WEEK);
        check(filled.equals(List.of(new DownloadsSeries.Bucket(LocalDate.of(2026, 1, 1), 0),
            new DownloadsSeries.Bucket(LocalDate.of(2026, 1, 5), 4), new DownloadsSeries.Bucket(LocalDate.of(2026, 1, 12), 0))),
            "zeros kept, first start clipped to the period: " + filled);
        check(DownloadsSeries.bucketStarts(LocalDate.of(2025, 11, 15), LocalDate.of(2026, 2, 1), Interval.MONTH)
            .equals(List.of(LocalDate.of(2025, 11, 1), LocalDate.of(2025, 12, 1), LocalDate.of(2026, 1, 1),
                LocalDate.of(2026, 2, 1))), "months");
        check(DownloadsSeries.bucketStarts(LocalDate.of(2019, 6, 1), LocalDate.of(2026, 1, 1), Interval.YEAR).size() == 8,
            "years");
        check(DownloadsSeries.bucketStarts(LocalDate.of(2026, 3, 1), LocalDate.of(2026, 3, 31), Interval.DAY).size() == 31,
            "days");
        throwsIllegal(() -> DownloadsSeries.validate(LocalDate.of(2020, 1, 1), LocalDate.of(2026, 1, 1), Interval.DAY),
            "too many days");
        DownloadsSeries.validate(LocalDate.of(2000, 1, 1), LocalDate.of(2026, 1, 1), Interval.MONTH);
        checks++; // 26 years of months fit
        // Solr's bucket keys are instants: midnight in Warsaw is the previous day in UTC
        ZoneId warsaw = ZoneId.of("Europe/Warsaw");
        check(DownloadsSeries.day("2025-12-31T23:00:00Z", warsaw).equals(LocalDate.of(2026, 1, 1)), "key in the zone");
        check(DownloadsSeries.day(java.util.Date.from(java.time.Instant.parse("2026-06-30T22:00:00Z")), warsaw)
            .equals(LocalDate.of(2026, 7, 1)), "Date key, summer time");
        check(DownloadsSeries.day("before", warsaw) == null, "not an instant");
        var q = new DownloadsQuery(LocalDate.of(2026, 1, 15), LocalDate.of(2026, 3, 31), null, null)
            .solrQuery(warsaw, true, Interval.MONTH);
        check("time".equals(q.get("facet.range")) && "2025-12-31T23:00:00Z".equals(q.get("f.time.facet.range.start"))
            && "2026-03-31T22:00:00Z".equals(q.get("f.time.facet.range.end"))
            && "+1MONTH".equals(q.get("f.time.facet.range.gap")) && "Europe/Warsaw".equals(q.get("TZ"))
            && "owningItem,id".equals(q.get("facet.pivot")), "range facet from the month's start, in the zone: " + q);
        var withSeries = new DownloadsReport(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 31), null, List.of(),
            List.of(new DownloadsSeries.Bucket(LocalDate.of(2026, 1, 1), 3)), null);
        try (var wb = new XSSFWorkbook(new ByteArrayInputStream(DownloadsExport.xlsx(withSeries, "pl")))) {
            check(wb.getNumberOfSheets() == 2 && wb.getSheetName(1).equals("Pobrania w czasie"), "second sheet");
            Sheet t = wb.getSheetAt(1);
            check(t.getRow(0).getCell(0).getStringCellValue().equals("Od")
                && t.getRow(1).getCell(0).getLocalDateTimeCellValue().toLocalDate().equals(LocalDate.of(2026, 1, 1))
                && t.getRow(1).getCell(1).getNumericCellValue() == 3, "bucket rows: date and downloads");
        }
        try (var wb = new XSSFWorkbook(new ByteArrayInputStream(DownloadsExport.xlsx(withSeries, "en")))) {
            check(wb.getSheetName(1).equals("Downloads over time"), "English second sheet");
        }
    }
}
